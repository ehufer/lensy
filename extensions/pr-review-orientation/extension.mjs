import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { CanvasError, createCanvas, defineWorkflow, joinSession, } from "@microsoft/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { createGitHubRepository } from "./github-repository.mjs";
import { stageReviewComment } from "./github-review.mjs";
import { createDiffLineSelection, extendDiffLineSelection, isStageableSelection, parseUnifiedDiff } from "./review-diff.mjs";
import { buildReviewAnalysisPrompt, reviewAnalysisResponseJsonSchema, reviewerAgentInstructions, } from "./review-analysis.mjs";
import { analysisAgentTimeoutSeconds, runReviewAnalysis } from "./review-analysis-runner.mjs";
import { parsePullRequestTarget, } from "./review-contract.mjs";
import { serveReviewPage } from "./review-page.mjs";
const instances = new Map();
// Prompts stay in memory so the patch is not copied into the journaled workflow arguments.
const pendingAnalysisPrompts = new Map();
const reviewAnalysisWorkflow = defineWorkflow({
    meta: {
        name: "pr-review-orientation-analysis",
        description: "Analyze pull request patches for the Interactive PR Review canvas with one tool-less reviewer agent.",
        phases: [{ title: "Analyze patch" }],
        argsSchema: {
            type: "object",
            required: ["requestId"],
            properties: { requestId: { type: "string" } },
        },
        limits: { maxTotalSubagents: 1 },
    },
    agents: {
        reviewer: {
            name: "pr-review-orientation-reviewer",
            displayName: "PR review analyst",
            description: "Reviews supplied pull request patches without tools.",
            prompt: reviewerAgentInstructions,
            tools: [],
            infer: false,
        },
    },
    run: async (context) => {
        const prompt = pendingAnalysisPrompts.get(context.args.requestId);
        if (prompt === undefined)
            return null;
        const reviewer = context.agents.reviewer;
        if (!reviewer)
            throw new Error("The tool-less reviewer agent is not registered for this workflow.");
        const analysis = await context.agent(prompt, {
            label: "Analyze patch",
            agent: reviewer,
            schema: reviewAnalysisResponseJsonSchema,
            timeoutSeconds: analysisAgentTimeoutSeconds,
        });
        return (analysis ?? null);
    },
});
let extensionSession;
function workflowAnalysisPort() {
    const workflowApi = extensionSession?.workflow;
    if (!workflowApi)
        return undefined;
    return async (prompt) => {
        const requestId = randomUUID();
        pendingAnalysisPrompts.set(requestId, prompt);
        try {
            return await workflowApi.run(reviewAnalysisWorkflow, {
                args: { requestId },
                notifyOnComplete: false,
                logPhaseNames: false,
            });
        }
        finally {
            pendingAnalysisPrompts.delete(requestId);
        }
    };
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function inputRecord(input) {
    return isRecord(input) ? input : {};
}
function readOptionalUrl(input) {
    if (input !== undefined && !isRecord(input)) {
        return { ok: false, error: "Pull request input must be an object." };
    }
    const value = inputRecord(input).pullRequestUrl;
    if (value === undefined)
        return { ok: true, value: undefined };
    const target = parsePullRequestTarget(value);
    return target.ok ? { ok: true, value: target.value.url } : target;
}
function readOptionalFilePath(input) {
    if (input !== undefined && !isRecord(input)) {
        return { ok: false, error: "File context input must be an object." };
    }
    const value = inputRecord(input).filePath;
    if (value === undefined)
        return { ok: true, value: undefined };
    return typeof value === "string" && value.length > 0
        ? { ok: true, value }
        : { ok: false, error: "Provide a non-empty changed file path." };
}
function throwCanvasError(result, code) {
    if (result.ok)
        throw new Error("Expected a failed result.");
    throw new CanvasError(code, result.error);
}
function sendJson(response, statusCode, value) {
    response.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    });
    response.end(JSON.stringify(value));
}
async function refreshInstance(instance) {
    const result = await createGitHubRepository(instance.workingDirectory).loadReview(instance.pullRequestUrl);
    if (result.ok) {
        instance.review = result.value;
        instance.error = undefined;
        instance.patches.clear();
    }
    else {
        instance.error = result.error;
    }
    return result;
}
async function analyzeInstance(instance) {
    if (instance.analysisPromise)
        return instance.analysisPromise;
    const review = instance.review;
    const copilotSession = instance.copilotSession;
    if (!review) {
        return { ok: false, error: instance.error ?? "Pull request data is not available." };
    }
    const analysisPromise = (async () => {
        const diffResult = await createGitHubRepository(instance.workingDirectory).loadDiff(review, undefined);
        if (!diffResult.ok)
            return diffResult;
        if (diffResult.value.filePatches.length === 0) {
            return {
                ok: false,
                error: diffResult.value.note ?? "GitHub did not provide text patches to analyze.",
            };
        }
        const analysis = await runReviewAnalysis({ workflow: workflowAnalysisPort(), conversation: copilotSession }, {
            prompt: buildReviewAnalysisPrompt(review, diffResult.value),
            diff: diffResult.value,
            responseJsonSchema: reviewAnalysisResponseJsonSchema,
        });
        if (analysis.ok && instance.review !== review) {
            return { ok: false, error: "Pull request data changed during analysis. Analyze the refreshed patch again." };
        }
        return analysis;
    })();
    instance.analysisPromise = analysisPromise;
    try {
        return await analysisPromise;
    }
    finally {
        if (instance.analysisPromise === analysisPromise)
            instance.analysisPromise = undefined;
    }
}
async function startServer(instance) {
    const server = createServer(async (request, response) => {
        const address = server.address();
        if (!address || typeof address === "string") {
            sendJson(response, 503, { error: "Canvas server address is unavailable." });
            return;
        }
        const expectedHost = `127.0.0.1:${address.port}`;
        if (request.headers.host !== expectedHost) {
            sendJson(response, 403, { error: "Unexpected host." });
            return;
        }
        const origin = request.headers.origin;
        if (origin && origin !== `http://${expectedHost}`) {
            sendJson(response, 403, { error: "Unexpected origin." });
            return;
        }
        const requestUrl = new URL(request.url ?? "/", `http://${expectedHost}`);
        if (await serveReviewPage(request.method, requestUrl.pathname, response, instance.mutationToken))
            return;
        if (request.method === "GET" && requestUrl.pathname === "/api/review") {
            if (instance.review) {
                sendJson(response, 200, { review: instance.review });
            }
            else {
                sendJson(response, 503, { error: instance.error ?? "Pull request data is not available." });
            }
            return;
        }
        if (request.method === "GET" && requestUrl.pathname === "/api/diff") {
            const filePath = requestUrl.searchParams.get("filePath");
            if (!filePath) {
                sendJson(response, 400, { error: "Provide a changed file path." });
                return;
            }
            const review = instance.review;
            if (!review) {
                sendJson(response, 503, { error: instance.error ?? "Pull request data is not available." });
                return;
            }
            const result = await createGitHubRepository(instance.workingDirectory).loadDiff(review, filePath);
            if (result.ok) {
                const diffWithId = { ...result.value, patchId: randomUUID() };
                if (instance.review === review) {
                    instance.patches.set(filePath, diffWithId);
                }
                sendJson(response, 200, { diff: diffWithId });
            }
            else {
                sendJson(response, 404, { error: result.error });
            }
            return;
        }
        if (request.method === "POST" && requestUrl.pathname === "/api/analyze") {
            const result = await analyzeInstance(instance);
            if (result.ok) {
                sendJson(response, 200, { analysis: result.value });
            }
            else {
                sendJson(response, 503, { error: result.error });
            }
            return;
        }
        if (request.method === "POST" && requestUrl.pathname === "/api/refresh") {
            if (instance.staging || instance.refreshing) {
                sendJson(response, 409, { error: "Wait for the current review operation to finish." });
                return;
            }
            instance.refreshing = true;
            try {
                const result = await refreshInstance(instance);
                if (result.ok) {
                    sendJson(response, 200, { review: result.value });
                }
                else {
                    sendJson(response, 503, { error: result.error });
                }
            }
            finally {
                instance.refreshing = false;
            }
            return;
        }
        if (request.method === "POST" && requestUrl.pathname === "/api/stage-comment") {
            const contentType = request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
            if (origin !== `http://${expectedHost}`
                || request.headers["x-review-token"] !== instance.mutationToken
                || contentType !== "application/json") {
                sendJson(response, 403, { error: "Unauthorized review request." });
                return;
            }
            if (instance.staging || instance.refreshing) {
                sendJson(response, 409, { error: "Wait for the current review operation to finish." });
                return;
            }
            instance.staging = true;
            try {
                const chunks = [];
                let totalBytes = 0;
                for await (const chunk of request) {
                    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
                    totalBytes += buffer.length;
                    if (totalBytes > 32_000) {
                        sendJson(response, 413, { error: "Comment is too large." });
                        return;
                    }
                    chunks.push(buffer);
                }
                const raw = Buffer.concat(chunks).toString("utf8");
                let input;
                try {
                    input = JSON.parse(raw);
                }
                catch {
                    sendJson(response, 400, { error: "Invalid comment request." });
                    return;
                }
                if (!isRecord(input) || typeof input.filePath !== "string"
                    || typeof input.body !== "string" || !input.body.trim()
                    || typeof input.patchId !== "string" || !input.patchId
                    || !Number.isSafeInteger(input.startIndex) || !Number.isSafeInteger(input.endIndex)
                    || typeof input.startIndex !== "number" || typeof input.endIndex !== "number") {
                    sendJson(response, 400, { error: "Provide a comment and valid selected lines." });
                    return;
                }
                const review = instance.review;
                const diff = instance.patches.get(input.filePath);
                const patch = diff?.filePatches.find((file) => file.path === input.filePath)?.patch;
                if (!review || !diff || !patch || !review.files.some((file) => file.path === input.filePath)) {
                    sendJson(response, 409, { error: "Reload the file patch before staging." });
                    return;
                }
                if (diff.truncated) {
                    sendJson(response, 400, { error: "This file patch is truncated. Comment directly on GitHub instead." });
                    return;
                }
                if (!diff.patchId || diff.patchId !== input.patchId) {
                    sendJson(response, 409, { error: "The file patch changed. Reload the file patch before staging." });
                    return;
                }
                const lines = parseUnifiedDiff(patch);
                const start = createDiffLineSelection(input.filePath, lines, input.startIndex);
                const selection = start && extendDiffLineSelection(start, lines, input.endIndex);
                if (!selection || selection.start.diffLineIndex !== input.startIndex
                    || selection.end.diffLineIndex !== input.endIndex || !isStageableSelection(selection, lines)) {
                    sendJson(response, 400, { error: "Select a same-side range within one diff hunk." });
                    return;
                }
                const { start: first, end: last } = selection;
                const result = await stageReviewComment(review, {
                    path: input.filePath, body: input.body, line: last.line, side: last.side,
                    ...(first.diffLineIndex === last.diffLineIndex ? {} : { startLine: first.line }),
                }, instance.workingDirectory);
                sendJson(response, result.ok ? 200 : 502, result.ok ? { staged: true } : { error: result.error });
            }
            catch {
                sendJson(response, 500, { error: "Could not stage the comment. Check GitHub before retrying." });
            }
            finally {
                instance.staging = false;
            }
            return;
        }
        sendJson(response, 404, { error: "Not found." });
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") {
        throw new Error("Canvas server did not bind to a TCP port.");
    }
    return { server, url: `http://127.0.0.1:${address.port}/` };
}
function getInstance(instanceId) {
    const instance = instances.get(instanceId);
    if (!instance) {
        throw new CanvasError("review_not_open", "Open the PR Review Orientation canvas before requesting file or diff context.");
    }
    return instance;
}
function getReview(instance) {
    if (!instance.review) {
        throw new CanvasError("review_unavailable", instance.error ?? "Pull request data is not available.");
    }
    return instance.review;
}
const actionHandlers = {
    get_review_brief: async (context) => {
        const inputUrl = readOptionalUrl(context.input);
        if (!inputUrl.ok)
            return throwCanvasError(inputUrl, "invalid_pull_request_url");
        const instance = instances.get(context.instanceId);
        if (inputUrl.value === undefined && instance?.review)
            return instance.review;
        const result = await createGitHubRepository(context.workingDirectory)
            .loadReview(inputUrl.value ?? instance?.pullRequestUrl);
        if (!result.ok)
            return throwCanvasError(result, "review_unavailable");
        return result.value;
    },
    get_file_context: async (context) => {
        const filePath = readOptionalFilePath(context.input);
        if (!filePath.ok)
            return throwCanvasError(filePath, "invalid_file_path");
        if (filePath.value === undefined)
            throw new CanvasError("invalid_file_path", "Provide a changed file path.");
        const instance = getInstance(context.instanceId);
        const review = getReview(instance);
        const file = review.files.find((changedFile) => changedFile.path === filePath.value);
        if (!file) {
            throw new CanvasError("file_not_found", `"${filePath.value}" is not a changed file in this pull request.`);
        }
        return {
            pullRequestUrl: review.url,
            file,
            heuristicReviewPrompts: review.heuristicReviewPrompts,
            navigationUrl: file.diffUrl,
        };
    },
    get_diff_context: async (context) => {
        const filePath = readOptionalFilePath(context.input);
        if (!filePath.ok)
            return throwCanvasError(filePath, "invalid_file_path");
        const instance = getInstance(context.instanceId);
        const result = await createGitHubRepository(instance.workingDirectory)
            .loadDiff(getReview(instance), filePath.value);
        if (!result.ok)
            return throwCanvasError(result, "diff_unavailable");
        return result.value;
    },
};
const [declaration] = manifest.canvases;
if (!declaration)
    throw new Error("PR Review canvas declaration is missing from extension.json.");
extensionSession = await joinSession({
    workflows: [reviewAnalysisWorkflow],
    canvases: {
        definitions: [
            createCanvas({
                ...declaration,
                actions: declaration.actions?.map((action) => {
                    const handler = actionHandlers[action.name];
                    if (!handler)
                        throw new Error(`No handler for action "${action.name}" is registered.`);
                    return { ...action, handler };
                }),
                open: async (context) => {
                    let instance = instances.get(context.instanceId);
                    if (!instance) {
                        const pullRequestUrl = readOptionalUrl(context.input);
                        if (!pullRequestUrl.ok)
                            throw new CanvasError("invalid_pull_request_url", pullRequestUrl.error);
                        instance = {
                            workingDirectory: context.workingDirectory,
                            pullRequestUrl: pullRequestUrl.value,
                            copilotSession: context.session,
                            review: undefined,
                            error: undefined,
                            analysisPromise: undefined,
                            server: undefined,
                            mutationToken: randomUUID(),
                            patches: new Map(),
                            staging: false,
                            refreshing: false,
                        };
                        const started = await startServer(instance);
                        instance.server = started.server;
                        instances.set(context.instanceId, instance);
                        await refreshInstance(instance);
                        return { title: declaration.displayName, url: started.url };
                    }
                    instance.copilotSession = context.session;
                    await refreshInstance(instance);
                    const address = instance.server?.address();
                    if (!address || typeof address === "string") {
                        throw new CanvasError("canvas_server_unavailable", "The PR Review canvas server is unavailable.");
                    }
                    return { title: declaration.displayName, url: `http://127.0.0.1:${address.port}/` };
                },
                onClose: async (context) => {
                    const instance = instances.get(context.instanceId);
                    if (!instance)
                        return;
                    instances.delete(context.instanceId);
                    if (instance.server) {
                        await new Promise((resolve) => instance.server?.close(() => resolve()));
                    }
                },
            }),
        ],
    },
});
