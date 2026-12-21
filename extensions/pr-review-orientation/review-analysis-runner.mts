import { randomUUID } from "node:crypto";
import type { CopilotSession, ResponseSchema, WorkflowRunResult } from "@microsoft/copilot-sdk/extension";
import { parseEvidenceGroundedAnalysis } from "./review-analysis.mjs";
import type { DiffContext, Result, ReviewAnalysis } from "./review-contract.mjs";

export const analysisAgentTimeoutSeconds = 300;
export const conversationAnalysisTimeoutMs = 120_000;

/** Runs the analysis prompt in an isolated, tool-less workflow agent and returns the run envelope. */
export type WorkflowAnalysisPort = (prompt: string) => Promise<WorkflowRunResult>;

export type ConversationAnalysisPort = Pick<CopilotSession, "on" | "sendAndWait">;

export interface AnalysisPorts {
    readonly workflow: WorkflowAnalysisPort | undefined;
    readonly conversation: ConversationAnalysisPort | undefined;
}

type Outcome = Result<ReviewAnalysis> | { readonly ok: "unavailable"; readonly reason: string };

const failure = (error: string): Result<never> => ({ ok: false, error });

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    return typeof error === "string" ? error : "";
}

function errorCode(error: unknown): string | number | undefined {
    if (!isRecord(error)) return undefined;
    const data = error.data;
    if (isRecord(data) && typeof data.code === "string") return data.code;
    return typeof error.code === "string" || typeof error.code === "number" ? error.code : undefined;
}

/** Keeps a short, single-line excerpt of a runtime error and redacts anything that looks like a credential. */
export function sanitizeErrorDetail(detail: string): string {
    const firstLine = detail.split(/\r?\n/, 1)[0] ?? "";
    const redacted = firstLine
        .replace(/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, "[redacted]")
        .replace(/\b(?:sk|xox[abp])-[A-Za-z0-9-_]{8,}/g, "[redacted]")
        .replace(/\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redacted]")
        .replace(/([?&](?:access_token|token|key|sig|signature)=)[^&\s]+/gi, "$1[redacted]")
        .replace(/\s+/g, " ")
        .trim();
    return redacted.length > 240 ? `${redacted.slice(0, 239)}…` : redacted;
}

function withDetail(summary: string, error: unknown): string {
    const detail = sanitizeErrorDetail(errorMessage(error));
    return detail ? `${summary} (${detail})` : summary;
}

function isWorkflowUnavailable(error: unknown): boolean {
    const code = errorCode(error);
    if (code === "dynamic_workflows_unavailable" || code === -32601) return true;
    return /no workflow registered|workflows? (?:are|is) (?:not supported|unavailable)/i.test(errorMessage(error));
}

function validate(rawAnalysis: unknown, diff: DiffContext): Result<ReviewAnalysis> {
    const result = parseEvidenceGroundedAnalysis(rawAnalysis, diff);
    return result.ok
        ? result
        : failure(`${result.error} The reply did not match the review format, so it was discarded. Retry the analysis.`);
}

export function describeWorkflowRun(run: WorkflowRunResult, diff: DiffContext): Result<ReviewAnalysis> {
    switch (run.status) {
        case "completed":
            if (run.result === null || run.result === undefined) {
                return failure("Copilot's analysis agent did not return a review in the expected format, even after correction attempts. Retry the analysis.");
            }
            return validate(run.result, diff);
        case "error": {
            if (run.failure?.type === "workflow_limit_reached") {
                return failure(`The analysis stopped after reaching its ${run.failure.kind ?? "resource"} limit. Retry the analysis.`);
            }
            const detail = run.error ?? "";
            if (/workflow_agent_timeout/i.test(detail)) {
                return failure(`Copilot did not finish the analysis within ${analysisAgentTimeoutSeconds / 60} minutes. Large pull requests can take longer; retry the analysis.`);
            }
            return failure(withDetail("Copilot's analysis agent failed", detail));
        }
        case "cancelled":
            return failure(withDetail("The analysis was cancelled before it finished", run.reason ?? ""));
        case "halted":
            return failure(withDetail("The analysis stopped because the Copilot runtime went away", run.reason ?? ""));
        case "paused":
            return failure("The analysis was paused before it finished. Retry the analysis.");
        default:
            return failure(`The analysis ended in an unexpected state (${sanitizeErrorDetail(run.status)}). Retry the analysis.`);
    }
}

async function runInWorkflow(port: WorkflowAnalysisPort, prompt: string, diff: DiffContext): Promise<Outcome> {
    let run: WorkflowRunResult;
    try {
        run = await port(prompt);
    } catch (error) {
        if (isWorkflowUnavailable(error)) {
            return { ok: "unavailable", reason: sanitizeErrorDetail(errorMessage(error)) };
        }
        if (errorCode(error) === "workflow_session_disposed") {
            return failure("The conversation that opened this canvas has ended. Reopen the canvas to analyze the pull request.");
        }
        return failure(withDetail("Copilot could not start the analysis agent", error));
    }
    return describeWorkflowRun(run, diff);
}

export function describeConversationError(error: unknown, started: boolean, timeoutMs: number): string {
    const message = errorMessage(error);
    if (/timeout|timed out/i.test(message)) {
        const limit = `${Math.round(timeoutMs / 1000)} seconds`;
        return started
            ? `Copilot started the analysis in this conversation but did not finish within ${limit}. Retry the analysis.`
            : `The conversation that opened this canvas was busy, so the analysis waited in its queue for ${limit} without starting. `
                + "It runs once that conversation is idle, but its result can no longer reach this canvas. Retry when the conversation is idle.";
    }
    if (error instanceof SyntaxError) {
        return "Copilot replied, but the reply was not valid JSON. Retry the analysis.";
    }
    if (/disconnect/i.test(message)) {
        return "The canvas lost its connection to the Copilot conversation. Reopen the canvas and try again.";
    }
    if (/abort/i.test(message)) {
        return "The analysis was stopped before it finished, for example because the conversation's turn was cancelled. Retry the analysis.";
    }
    if (/without a structured assistant response|non-assistant response/i.test(message)) {
        return "Copilot finished without returning a review. Retry the analysis.";
    }
    return withDetail("Copilot could not complete the review analysis", error);
}

async function runInConversation(
    session: ConversationAnalysisPort,
    prompt: string,
    diff: DiffContext,
    responseJsonSchema: Record<string, unknown>,
    timeoutMs: number,
): Promise<Result<ReviewAnalysis>> {
    const clientTurnId = `pr-review-analysis-${randomUUID()}`;
    let started = false;
    const unsubscribe = session.on((event) => {
        if (event.type === "user.message" && isRecord(event.data) && event.data.clientTurnId === clientTurnId) {
            started = true;
        }
    });
    // Accept any JSON here and validate below so a mismatch is reported precisely instead of as a thrown parse error.
    const passthroughSchema: ResponseSchema<unknown> = {
        toJSONSchema: () => responseJsonSchema,
        parse: (value) => value,
    };
    try {
        const rawAnalysis = await session.sendAndWait(
            {
                prompt,
                displayPrompt: "Analyze pull request patches for the review canvas",
                maxToolTurns: 1,
                clientTurnId,
            },
            passthroughSchema,
            timeoutMs,
        );
        if (rawAnalysis === null || rawAnalysis === undefined) {
            return failure("Copilot finished without returning a review. Retry the analysis.");
        }
        return validate(rawAnalysis, diff);
    } catch (error) {
        return failure(describeConversationError(error, started, timeoutMs));
    } finally {
        unsubscribe();
    }
}

/**
 * Prefers an isolated workflow agent so the analysis neither waits for nor appears in the host conversation's turn.
 * Falls back to the host conversation only when the runtime does not offer workflows.
 */
export async function runReviewAnalysis(
    ports: AnalysisPorts,
    request: { readonly prompt: string; readonly diff: DiffContext; readonly responseJsonSchema: Record<string, unknown> },
    options: { readonly conversationTimeoutMs?: number } = {},
): Promise<Result<ReviewAnalysis>> {
    let unavailableReason: string | undefined;
    if (ports.workflow) {
        const outcome = await runInWorkflow(ports.workflow, request.prompt, request.diff);
        if (outcome.ok !== "unavailable") return outcome;
        unavailableReason = outcome.reason;
    }
    if (!ports.conversation) {
        return failure(unavailableReason
            ? `Copilot background analysis is unavailable (${unavailableReason}) and no conversation is attached to this canvas.`
            : "The active Copilot session is not available for review analysis.");
    }
    return runInConversation(
        ports.conversation,
        request.prompt,
        request.diff,
        request.responseJsonSchema,
        options.conversationTimeoutMs ?? conversationAnalysisTimeoutMs,
    );
}
