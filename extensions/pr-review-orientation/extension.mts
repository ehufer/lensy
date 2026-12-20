import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import {
    CanvasError,
    createCanvas,
    joinSession,
    type CanvasAction,
    type CanvasActionContext,
    type CopilotSession,
} from "@microsoft/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { createGitHubRepository } from "./github-repository.mjs";
import {
    buildReviewAnalysisPrompt,
    createReviewAnalysisResponseSchema,
} from "./review-analysis.mjs";
import {
    parsePullRequestTarget,
    type DiffContext,
    type Result,
    type ReviewAnalysis,
    type ReviewBrief,
} from "./review-contract.mjs";

interface ReviewCanvasInstance {
    readonly workingDirectory: string | undefined;
    readonly pullRequestUrl: string | undefined;
    copilotSession: CopilotSession | undefined;
    review: ReviewBrief | undefined;
    error: string | undefined;
    analysisPromise: Promise<Result<ReviewAnalysis>> | undefined;
    server: Server | undefined;
}

const instances = new Map<string, ReviewCanvasInstance>();
const viewModules = new Map<string, URL>([
    ["/review-api.mjs", new URL("./review-api.mjs", import.meta.url)],
    ["/review-contract.mjs", new URL("./review-contract.mjs", import.meta.url)],
    ["/review-diff.mjs", new URL("./review-diff.mjs", import.meta.url)],
    ["/review-ui.mjs", new URL("./review-ui.mjs", import.meta.url)],
    ["/review-view-model.mjs", new URL("./review-view-model.mjs", import.meta.url)],
    ["/review-view.mjs", new URL("./review-view.mjs", import.meta.url)],
]);

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Interactive PR Review</title>
    <style>
      :root { --status-bar-color: var(--background-color-default, #fff); }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 24px;
        background: var(--background-color-default, #fff);
        color: var(--text-color-default, #1f2328);
        font: var(--text-body-medium, 14px)/var(--leading-body-medium, 20px) var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      }
      main { max-width: 1080px; margin: 0 auto; }
      header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 24px; }
      h1 { margin: 0 0 6px; font-size: var(--text-title-large, 26px); line-height: 1.2; }
      h2 { margin: 0 0 14px; font-size: 16px; line-height: 1.35; }
      p { margin: 0; color: var(--text-color-muted, #656d76); }
      section { margin: 18px 0; padding: 18px; border: 1px solid var(--border-color-default, #d1d9e0); border-radius: 10px; background: var(--background-color-default, #fff); }
      a { color: var(--true-color-blue, #0969da); text-decoration: none; }
      a:hover { text-decoration: underline; }
      button { padding: 7px 12px; border: 1px solid var(--border-color-default, #d1d9e0); border-radius: 7px; color: inherit; background: var(--background-color-default, #fff); font: inherit; cursor: pointer; }
      button:disabled { opacity: .6; cursor: wait; }
      .eyebrow { margin-bottom: 5px; font-size: 12px; color: var(--text-color-muted, #656d76); }
      .meta, .stats, .file-stats { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; }
      .meta { margin-top: 9px; color: var(--text-color-muted, #656d76); }
      .stats { margin-top: 18px; }
      .stat { min-width: 105px; }
      .stat strong { display: block; font-size: 20px; font-variant-numeric: tabular-nums; }
      .stat span, .muted { color: var(--text-color-muted, #656d76); font-size: 12px; }
      .description { white-space: pre-wrap; overflow-wrap: anywhere; }
      .cue-list { display: grid; gap: 10px; padding: 0; margin: 14px 0 0; list-style: none; }
      .cue { padding: 11px 12px; border-left: 3px solid var(--true-color-orange, #bf8700); background: var(--background-color-muted, #f6f8fa); border-radius: 4px; }
      .cue strong { display: block; margin-bottom: 3px; }
      .change-map { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
      .map-group { padding: 12px; border: 1px solid var(--border-color-default, #d1d9e0); border-radius: 8px; }
      .map-group strong { display: block; overflow-wrap: anywhere; }
      .file-list { display: grid; }
      .file { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 9px 0; border-top: 1px solid var(--border-color-default, #d1d9e0); }
      .file:first-child { border-top: 0; }
      .file a { min-width: 0; overflow-wrap: anywhere; font-family: var(--font-mono, monospace); font-size: 12px; }
      .file-stats { flex-shrink: 0; font-size: 12px; font-variant-numeric: tabular-nums; }
      .added { color: var(--true-color-green, #1a7f37); }
      .removed { color: var(--true-color-red, #cf222e); }
      .error, .refresh-error { padding: 14px; border: 1px solid var(--true-color-red-muted, #ffebe9); border-radius: 8px; background: var(--true-color-red-muted, #ffebe9); }
      .empty { color: var(--text-color-muted, #656d76); }
      .review-summary { font-size: 15px; line-height: 1.55; }
      .review-nav { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 14px 0; }
      .change-count { text-align: center; font-variant-numeric: tabular-nums; }
      .priority { display: inline-flex; align-items: center; border-radius: 999px; padding: 3px 9px; font-size: 11px; font-weight: 600; text-transform: uppercase; }
      .priority-high { color: var(--true-color-red, #cf222e); background: var(--true-color-red-muted, #ffebe9); }
      .priority-medium { color: var(--true-color-orange, #9a6700); background: var(--background-color-muted, #fff8c5); }
      .priority-low { color: var(--text-color-muted, #656d76); background: var(--background-color-muted, #f6f8fa); }
      .implications, .findings { display: grid; gap: 10px; }
      .change-path { font-family: var(--font-mono, monospace); font-size: 12px; }
      .review-snippet { min-width: 0; padding: 12px; border: 1px solid var(--border-color-default, #d1d9e0); border-radius: 8px; }
      .snippet-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; overflow-wrap: anywhere; }
      .patch-panel { min-width: 0; }
      .finding { padding: 12px; border: 1px solid var(--border-color-default, #d1d9e0); border-radius: 8px; }
      .finding-heading { display: flex; align-items: center; gap: 9px; margin-bottom: 5px; }
      .finding-evidence { display: block; margin: 10px 0; padding: 10px; overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; border-radius: 6px; background: var(--background-color-muted, #f6f8fa); font-family: var(--font-mono, monospace); font-size: 12px; }
      .patch-context { max-height: 440px; overflow: auto; padding: 8px 0; border-radius: 6px; background: var(--background-color-muted, #f6f8fa); font-family: var(--font-mono, monospace); font-size: 12px; line-height: 1.55; white-space: pre; }
      .patch-line { display: grid; grid-template-columns: 4.5em 4.5em max-content; min-width: max-content; }
      .patch-line-number { padding: 0 10px; color: var(--text-color-muted, #656d76); text-align: right; user-select: none; }
      .patch-code { display: block; min-width: 100%; padding: 0 12px; }
      .patch-line-added { background: var(--true-color-green-muted, #dafbe1); }
      .patch-line-removed { background: var(--true-color-red-muted, #ffebe9); }
      .patch-line-hunk { color: var(--text-color-muted, #656d76); background: var(--background-color-default, #fff); }
      .patch-marker { display: inline-block; width: 1ch; font-weight: 700; }
      .patch-line-added .patch-marker { color: var(--true-color-green, #1a7f37); }
      .patch-line-removed .patch-marker { color: var(--true-color-red, #cf222e); }
      .syntax-comment { color: #6e7781; }
      .syntax-string { color: #0a3069; }
      .syntax-number { color: #0550ae; }
      .syntax-keyword { color: #cf222e; }
      .syntax-type { color: #8250df; }
      .syntax-operator { color: #57606a; }
      @media (prefers-color-scheme: dark) {
        .patch-line-added { background: var(--true-color-green-muted, #0f2d1f); }
        .patch-line-removed { background: var(--true-color-red-muted, #3d1618); }
        .patch-line-hunk { background: var(--background-color-default, #0d1117); }
        .syntax-comment { color: #8b949e; }
        .syntax-string { color: #a5d6ff; }
        .syntax-number { color: #79c0ff; }
        .syntax-keyword { color: #ff7b72; }
        .syntax-type { color: #d2a8ff; }
        .syntax-operator { color: #c9d1d9; }
      }
      .review-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 14px; }
      .analysis-note { margin-top: 10px; font-size: 12px; }
      details { margin-top: 12px; }
      details > summary { cursor: pointer; color: var(--text-color-muted, #656d76); }
      @media (max-width: 560px) { body { padding: 16px; } header { align-items: flex-start; } .file { align-items: flex-start; flex-direction: column; gap: 4px; } .review-nav, .snippet-heading { align-items: stretch; } .snippet-heading { flex-direction: column; } }
    </style>
  </head>
  <body>
    <div id="app" aria-live="polite"></div>
    <script type="module" src="/review-ui.mjs"></script>
  </body>
</html>`;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function inputRecord(input: unknown): Record<string, unknown> {
    return isRecord(input) ? input : {};
}

function readOptionalUrl(input: unknown): Result<string | undefined> {
    if (input !== undefined && !isRecord(input)) {
        return { ok: false, error: "Pull request input must be an object." };
    }
    const value = inputRecord(input).pullRequestUrl;
    if (value === undefined) return { ok: true, value: undefined };
    const target = parsePullRequestTarget(value);
    return target.ok ? { ok: true, value: target.value.url } : target;
}

function readOptionalFilePath(input: unknown): Result<string | undefined> {
    if (input !== undefined && !isRecord(input)) {
        return { ok: false, error: "File context input must be an object." };
    }
    const value = inputRecord(input).filePath;
    if (value === undefined) return { ok: true, value: undefined };
    return typeof value === "string" && value.length > 0
        ? { ok: true, value }
        : { ok: false, error: "Provide a non-empty changed file path." };
}

function throwCanvasError(result: Result<unknown>, code: string): never {
    if (result.ok) throw new Error("Expected a failed result.");
    throw new CanvasError(code, result.error);
}

function sendJson(response: import("node:http").ServerResponse, statusCode: number, value: unknown): void {
    response.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    });
    response.end(JSON.stringify(value));
}

async function refreshInstance(instance: ReviewCanvasInstance): Promise<Result<ReviewBrief>> {
    const result = await createGitHubRepository(instance.workingDirectory).loadReview(instance.pullRequestUrl);
    if (result.ok) {
        instance.review = result.value;
        instance.error = undefined;
    } else {
        instance.error = result.error;
    }
    return result;
}

async function analyzeInstance(instance: ReviewCanvasInstance): Promise<Result<ReviewAnalysis>> {
    if (instance.analysisPromise) return instance.analysisPromise;
    const review = instance.review;
    const copilotSession = instance.copilotSession;
    if (!review) {
        return { ok: false, error: instance.error ?? "Pull request data is not available." };
    }
    if (!copilotSession) {
        return { ok: false, error: "The active Copilot session is not available for review analysis." };
    }

    const analysisPromise = (async (): Promise<Result<ReviewAnalysis>> => {
        const diffResult = await createGitHubRepository(instance.workingDirectory).loadDiff(review, undefined);
        if (!diffResult.ok) return diffResult;
        if (diffResult.value.filePatches.length === 0) {
            return {
                ok: false,
                error: diffResult.value.note ?? "GitHub did not provide text patches to analyze.",
            };
        }

        try {
            const analysis = await copilotSession.sendAndWait(
                {
                    prompt: buildReviewAnalysisPrompt(review, diffResult.value),
                    displayPrompt: "Analyze pull request patches for the review canvas",
                    maxToolTurns: 1,
                },
                createReviewAnalysisResponseSchema(diffResult.value),
                120_000,
            );
            if (!analysis) {
                return { ok: false, error: "Copilot did not return review analysis." };
            }
            if (instance.review !== review) {
                return { ok: false, error: "Pull request data changed during analysis. Analyze the refreshed patch again." };
            }
            return { ok: true, value: analysis };
        } catch {
            return {
                ok: false,
                error: "Copilot could not complete the review analysis. Refresh the pull request and try again.",
            };
        }
    })();

    instance.analysisPromise = analysisPromise;
    try {
        return await analysisPromise;
    } finally {
        if (instance.analysisPromise === analysisPromise) instance.analysisPromise = undefined;
    }
}

async function startServer(instance: ReviewCanvasInstance): Promise<{ readonly server: Server; readonly url: string }> {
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
        if (request.method === "GET" && requestUrl.pathname === "/") {
            response.writeHead(200, {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
                "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
                "Referrer-Policy": "no-referrer",
                "X-Content-Type-Options": "nosniff",
            });
            response.end(html);
            return;
        }

        const moduleUrl = viewModules.get(requestUrl.pathname);
        if (request.method === "GET" && moduleUrl) {
            try {
                const source = await readFile(moduleUrl, "utf8");
                response.writeHead(200, {
                    "Content-Type": "text/javascript; charset=utf-8",
                    "Cache-Control": "no-store",
                    "X-Content-Type-Options": "nosniff",
                });
                response.end(source);
            } catch (error) {
                const detail = error instanceof Error ? error.message : "Unknown filesystem error.";
                sendJson(response, 500, { error: `A compiled canvas module could not be loaded: ${detail}` });
            }
            return;
        }

        if (request.method === "GET" && requestUrl.pathname === "/api/review") {
            if (instance.review) {
                sendJson(response, 200, { review: instance.review });
            } else {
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
                sendJson(response, 200, { diff: result.value satisfies DiffContext });
            } else {
                sendJson(response, 404, { error: result.error });
            }
            return;
        }

        if (request.method === "POST" && requestUrl.pathname === "/api/analyze") {
            const result = await analyzeInstance(instance);
            if (result.ok) {
                sendJson(response, 200, { analysis: result.value });
            } else {
                sendJson(response, 503, { error: result.error });
            }
            return;
        }

        if (request.method === "POST" && requestUrl.pathname === "/api/refresh") {
            const result = await refreshInstance(instance);
            if (result.ok) {
                sendJson(response, 200, { review: result.value });
            } else {
                sendJson(response, 503, { error: result.error });
            }
            return;
        }

        sendJson(response, 404, { error: "Not found." });
    });

    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") {
        throw new Error("Canvas server did not bind to a TCP port.");
    }
    return { server, url: `http://127.0.0.1:${address.port}/` };
}

function getInstance(instanceId: string): ReviewCanvasInstance {
    const instance = instances.get(instanceId);
    if (!instance) {
        throw new CanvasError("review_not_open", "Open the PR Review Orientation canvas before requesting file or diff context.");
    }
    return instance;
}

function getReview(instance: ReviewCanvasInstance): ReviewBrief {
    if (!instance.review) {
        throw new CanvasError("review_unavailable", instance.error ?? "Pull request data is not available.");
    }
    return instance.review;
}

const actionHandlers: Record<string, CanvasAction["handler"]> = {
    get_review_brief: async (context: CanvasActionContext) => {
        const inputUrl = readOptionalUrl(context.input);
        if (!inputUrl.ok) return throwCanvasError(inputUrl, "invalid_pull_request_url");

        const instance = instances.get(context.instanceId);
        if (inputUrl.value === undefined && instance?.review) return instance.review;

        const result = await createGitHubRepository(context.workingDirectory)
            .loadReview(inputUrl.value ?? instance?.pullRequestUrl);
        if (!result.ok) return throwCanvasError(result, "review_unavailable");
        return result.value;
    },
    get_file_context: async (context: CanvasActionContext) => {
        const filePath = readOptionalFilePath(context.input);
        if (!filePath.ok) return throwCanvasError(filePath, "invalid_file_path");
        if (filePath.value === undefined) throw new CanvasError("invalid_file_path", "Provide a changed file path.");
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
    get_diff_context: async (context: CanvasActionContext) => {
        const filePath = readOptionalFilePath(context.input);
        if (!filePath.ok) return throwCanvasError(filePath, "invalid_file_path");
        const instance = getInstance(context.instanceId);
        const result = await createGitHubRepository(instance.workingDirectory)
            .loadDiff(getReview(instance), filePath.value);
        if (!result.ok) return throwCanvasError(result, "diff_unavailable");
        return result.value;
    },
};

const [declaration] = manifest.canvases;
if (!declaration) throw new Error("PR Review canvas declaration is missing from extension.json.");

await joinSession({
    canvases: {
        definitions: [
            createCanvas({
                ...declaration,
                actions: declaration.actions?.map((action) => {
                    const handler = actionHandlers[action.name];
                    if (!handler) throw new Error(`No handler for action "${action.name}" is registered.`);
                    return { ...action, handler };
                }),
                open: async (context) => {
                    let instance = instances.get(context.instanceId);
                    if (!instance) {
                        const pullRequestUrl = readOptionalUrl(context.input);
                        if (!pullRequestUrl.ok) throw new CanvasError("invalid_pull_request_url", pullRequestUrl.error);
                        instance = {
                            workingDirectory: context.workingDirectory,
                            pullRequestUrl: pullRequestUrl.value,
                            copilotSession: context.session,
                            review: undefined,
                            error: undefined,
                            analysisPromise: undefined,
                            server: undefined,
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
                    if (!instance) return;
                    instances.delete(context.instanceId);
                    if (instance.server) {
                        await new Promise<void>((resolve) => instance.server?.close(() => resolve()));
                    }
                },
            }),
        ],
    },
});
