import assert from "node:assert/strict";
import test from "node:test";
import type { SessionEvent, WorkflowRunResult } from "@microsoft/copilot-sdk/extension";
import {
    runReviewAnalysis,
    sanitizeErrorDetail,
    type ConversationAnalysisPort,
} from "../review-analysis-runner.mjs";
import type { DiffContext } from "../review-contract.mjs";

const diff: DiffContext = {
    pullRequestUrl: "https://github.com/octo/repo/pull/1",
    selectedFile: undefined,
    patch: "",
    filePatches: [{ path: "src/a.ts", patch: "@@ -1 +1 @@\n-old\n+new" }],
    includedFiles: 1,
    totalFiles: 1,
    omittedFiles: 0,
    truncated: false,
    note: null,
};
const request = { prompt: "analyze", diff, responseJsonSchema: { type: "object" } };
const validAnalysis = {
    summary: "Renames a value.",
    reviewEffort: "low",
    reviewEffortRationale: "The change is localized and easy to verify.",
    changes: [{
        priority: "low",
        title: "Rename",
        summary: "Replaces old with new.",
        filePaths: ["src/a.ts"],
        implications: [],
        findings: [],
    }],
};

const run = (overrides: Partial<WorkflowRunResult>): WorkflowRunResult => ({ runId: "run-1", status: "completed", ...overrides });

function rpcError(message: string, data: Record<string, unknown>): Error {
    return Object.assign(new Error(message), { code: -32601, data });
}

function conversation(
    behavior: (emit: (event: SessionEvent) => void, clientTurnId: string | undefined) => Promise<unknown>,
): ConversationAnalysisPort & { sent: number } {
    const handlers = new Set<(event: SessionEvent) => void>();
    const port = {
        sent: 0,
        on: (handler: (event: SessionEvent) => void) => {
            handlers.add(handler);
            return () => handlers.delete(handler);
        },
        sendAndWait: async <T,>(options: { readonly clientTurnId?: string }) => {
            port.sent += 1;
            return await behavior((event) => handlers.forEach((handler) => handler(event)), options.clientTurnId) as T;
        },
    };
    return port;
}

test("a completed workflow run is validated and the conversation is never used", async () => {
    const host = conversation(async () => assert.fail("conversation must not be used"));
    const result = await runReviewAnalysis({ workflow: async () => run({ result: validAnalysis }), conversation: host }, request);
    assert.equal(result.ok, true);
    assert.equal(host.sent, 0);
});

test("workflow failures are reported with their cause instead of a generic message", async () => {
    const cases: [WorkflowRunResult, RegExp][] = [
        [run({ result: null }), /agent failed or returned no review/],
        [run({ result: { summary: "x", changes: "nope" } }), /unexpected format.*discarded/],
        [run({
            result: {
                ...validAnalysis,
                changes: [{ ...validAnalysis.changes[0], implications: Array.from({ length: 6 }, (_, index) => `Implication ${index}`) }],
            },
        }), /invalid prioritized change/],
        [run({
            result: {
                ...validAnalysis,
                changes: [{ ...validAnalysis.changes[0], filePaths: Array.from({ length: 51 }, (_, index) => `file-${index}.ts`) }],
            },
        }), /invalid prioritized change/],
        [run({ status: "error", error: "workflow_agent_timeout: agent exceeded 300s" }), /within 5 minutes/],
        [run({ status: "error", failure: { type: "workflow_limit_reached", kind: "subagents" } }), /subagents limit/],
        [run({ status: "error", error: "model overloaded" }), /analysis agent failed \(model overloaded\)/],
        [run({ status: "cancelled", reason: "user cancelled" }), /cancelled.*user cancelled/],
    ];
    for (const [envelope, expected] of cases) {
        const result = await runReviewAnalysis({ workflow: async () => envelope, conversation: undefined }, request);
        assert.equal(result.ok, false);
        if (!result.ok) assert.match(result.error, expected);
    }
});

test("falls back to the host conversation only when workflows are unavailable", async () => {
    const host = conversation(async () => validAnalysis);
    const unavailable = async (): Promise<WorkflowRunResult> => {
        throw rpcError("Dynamic workflows are not available", { code: "dynamic_workflows_unavailable" });
    };
    assert.equal((await runReviewAnalysis({ workflow: unavailable, conversation: host }, request)).ok, true);
    assert.equal(host.sent, 1);

    const broken = async (): Promise<WorkflowRunResult> => { throw new Error("socket closed"); };
    const result = await runReviewAnalysis({ workflow: broken, conversation: host }, request);
    assert.deepEqual(result, { ok: false, error: "Copilot could not start the analysis agent (socket closed)" });
    assert.equal(host.sent, 1);
});

test("a conversation timeout distinguishes a busy conversation from a slow analysis", async () => {
    const timeout = new Error("Timeout after 120000ms waiting for the structured response");
    const busy = conversation(async () => { throw timeout; });
    const queued = await runReviewAnalysis({ workflow: undefined, conversation: busy }, request);
    assert.equal(queued.ok, false);
    if (!queued.ok) assert.match(queued.error, /was busy.*Retry when the conversation is idle/);

    const slow = conversation(async (emit, clientTurnId) => {
        emit({ type: "user.message", data: { clientTurnId } });
        throw timeout;
    });
    const started = await runReviewAnalysis({ workflow: undefined, conversation: slow }, request);
    assert.equal(started.ok, false);
    if (!started.ok) assert.match(started.error, /started the analysis.*did not finish within 120 seconds/);
});

test("conversation replies that fail validation are reported as a format problem", async () => {
    const host = conversation(async () => ({ summary: "", changes: [] }));
    const result = await runReviewAnalysis({ workflow: undefined, conversation: host }, request);
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, /unexpected format/);
});

test("error details are reduced to one line with credentials redacted", () => {
    assert.equal(
        sanitizeErrorDetail("auth failed for ghp_abcdefghijklmnop with Bearer abc.def\nstack trace line"),
        "auth failed for [redacted] with Bearer [redacted]",
    );
    assert.equal(
        sanitizeErrorDetail("request failed: https://example.invalid/analyze?api_key=example-secret-key&api-key=other-secret"),
        "request failed: https://example.invalid/analyze?api_key=[redacted]&api-key=[redacted]",
    );
    assert.equal(sanitizeErrorDetail("x".repeat(500)).length, 240);
});
