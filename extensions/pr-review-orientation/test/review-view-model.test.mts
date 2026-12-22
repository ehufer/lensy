import assert from "node:assert/strict";
import test from "node:test";
import { buildReviewBrief } from "../review-model.mjs";
import type { DiffContext, Result, ReviewAnalysis, ReviewBrief } from "../review-contract.mjs";
import { parseUnifiedDiff } from "../review-diff.mjs";
import {
    createReviewViewModel,
    reduceReviewViewState,
    type ReviewApi,
    type ReviewViewState,
} from "../review-view-model.mjs";

function makeReview(title: string): ReviewBrief {
    const result = buildReviewBrief({
        title,
        number: 4,
        url: "https://github.com/acme/lensy/pull/4",
        state: "OPEN",
        files: [],
    });
    if (!result.ok) throw new Error(result.error);
    return result.value;
}

function makeAnalysis(): ReviewAnalysis {
    return {
        summary: "The patch changes request authorization and persistence.",
        reviewEffort: "high",
        reviewEffortRationale: "Authorization and persisted state both change.",
        changes: [
            {
                id: "high-change",
                priority: "high",
                title: "Enforce authorization before loading records",
                summary: "The request path now checks the caller before retrieving stored data.",
                filePaths: ["src/routes.ts"],
                implications: ["Unauthorized callers should no longer reach record data."],
                findings: [],
            },
            {
                id: "medium-change",
                priority: "medium",
                title: "Persist updated session state",
                summary: "Session state now survives process restarts.",
                filePaths: ["src/session.ts"],
                implications: ["Existing session files may need to remain compatible."],
                findings: [],
            },
            {
                id: "low-change",
                priority: "low",
                title: "Update response labels",
                summary: "Response text now uses a more descriptive label.",
                filePaths: ["src/labels.ts"],
                implications: [],
                findings: [],
            },
        ],
        coverage: {
            includedFiles: 3,
            totalFiles: 3,
            omittedFiles: 0,
            truncated: false,
            note: null,
        },
        verificationNote: null,
    };
}

test("keeps the existing model visible when refresh fails", () => {
    const review = makeReview("Current title");
    const ready = reduceReviewViewState({ kind: "loading" }, { type: "load-success", review });
    const refreshing = reduceReviewViewState(ready, { type: "refresh-start" });
    const failed = reduceReviewViewState(refreshing, {
        type: "refresh-error",
        message: "Network unavailable.",
    });

    assert.equal(failed.kind, "ready");
    if (failed.kind !== "ready") return;
    assert.equal(failed.review.title, "Current title");
    assert.equal(failed.refreshError, "Network unavailable.");
});

test("ignores an older response after a newer view-model request", async () => {
    let resolveLoad: ((result: Result<ReviewBrief>) => void) | undefined;
    let resolveRefresh: ((result: Result<ReviewBrief>) => void) | undefined;
    const api: ReviewApi = {
        load: () => new Promise((resolve) => { resolveLoad = resolve; }),
        refresh: () => new Promise((resolve) => { resolveRefresh = resolve; }),
        analyze: async () => ({ ok: false, error: "Not used in this test." }),
        loadDiff: async () => ({ ok: false, error: "Not used in this test." }),
    };
    const viewModel = createReviewViewModel(api);
    const loadTask = viewModel.load();
    const refreshTask = viewModel.refresh();

    const latest = makeReview("Fresh response");
    resolveRefresh?.({ ok: true, value: latest });
    await refreshTask;
    resolveLoad?.({ ok: true, value: makeReview("Stale response") });
    await loadTask;

    const state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.review.title, "Fresh response");
});

test("moves through the prioritized queue in both directions and keeps its order", async () => {
    const review = makeReview("Prioritized review");
    const orderedAnalysis = makeAnalysis();
    const api: ReviewApi = {
        load: async () => ({ ok: true, value: review }),
        refresh: async () => ({ ok: true, value: review }),
        analyze: async () => ({ ok: true, value: orderedAnalysis }),
        loadDiff: async (): Promise<Result<DiffContext>> => ({ ok: false, error: "No patch requested." }),
    };
    const viewModel = createReviewViewModel(api);
    await viewModel.load();

    let state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.currentChangeId, "high-change");
    assert.deepEqual(state.analysis?.changes.map(({ id }) => id), [
        "high-change",
        "medium-change",
        "low-change",
    ]);

    viewModel.nextReviewStep();
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.currentChangeId, "medium-change");

    viewModel.previousReviewStep();
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.currentChangeId, "high-change");

    viewModel.previousReviewStep();
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.currentChangeId, "high-change");
});

test("automatically analyzes after loading and refreshing the pull request", async () => {
    const review = makeReview("Automatic analysis");
    const analysis = makeAnalysis();
    let analysisCount = 0;
    const api: ReviewApi = {
        load: async () => ({ ok: true, value: review }),
        refresh: async () => ({ ok: true, value: review }),
        analyze: async () => {
            analysisCount += 1;
            return { ok: true, value: analysis };
        },
        loadDiff: async () => ({ ok: false, error: "Not used in this test." }),
    };
    const viewModel = createReviewViewModel(api);

    await viewModel.load();
    assert.equal(analysisCount, 1);
    await viewModel.refresh();
    assert.equal(analysisCount, 2);

    const state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.analysis, analysis);
});

test("preserves the current change when analysis is refreshed", async () => {
    const review = makeReview("Preserve review position");
    const analysis = makeAnalysis();
    const api: ReviewApi = {
        load: async () => ({ ok: true, value: review }),
        refresh: async () => ({ ok: true, value: review }),
        analyze: async () => ({ ok: true, value: analysis }),
        loadDiff: async () => ({ ok: false, error: "Not used in this test." }),
    };
    const viewModel = createReviewViewModel(api);
    await viewModel.load();
    await viewModel.analyze();
    viewModel.nextReviewStep();
    await viewModel.analyze();

    const state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.currentChangeId, "medium-change");
});

test("loads one file patch at a time and navigates snippets automatically", async () => {
    const review = makeReview("Patch drill-down");
    const analysis = makeAnalysis();
    const firstChange = analysis.changes[0];
    if (!firstChange) throw new Error("Expected a prioritized change.");
    const analysisWithSnippets: ReviewAnalysis = {
        ...analysis,
        changes: [
            { ...firstChange, filePaths: ["src/routes.mjs", "src/routes.mts", "src/auth.ts"] },
            ...analysis.changes.slice(1),
        ],
    };
    const loadedPaths: string[] = [];
    const api: ReviewApi = {
        load: async () => ({ ok: true, value: review }),
        refresh: async () => ({ ok: true, value: review }),
        analyze: async () => ({ ok: true, value: analysisWithSnippets }),
        loadDiff: async (filePath): Promise<Result<DiffContext>> => {
            loadedPaths.push(filePath);
            return {
                ok: true,
                value: {
                    pullRequestUrl: review.url,
                    selectedFile: filePath,
                    patch: `diff -- ${filePath}\n+changed line`,
                    filePatches: [{ path: filePath, patch: "+changed line" }],
                    includedFiles: 1,
                    totalFiles: 1,
                    omittedFiles: 0,
                    truncated: false,
                    note: null,
                },
            };
        },
    };
    const viewModel = createReviewViewModel(api);
    await viewModel.load();
    await new Promise<void>((resolve) => setImmediate(resolve));

    let state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.currentSnippetIndex, 0);
    assert.deepEqual(loadedPaths, ["src/routes.mts"]);
    assert.equal(state.diffContexts["src/routes.mts"]?.selectedFile, "src/routes.mts");

    viewModel.nextReviewStep();
    await new Promise<void>((resolve) => setImmediate(resolve));
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.currentSnippetIndex, 1);
    assert.deepEqual(loadedPaths, ["src/routes.mts", "src/auth.ts"]);

    viewModel.nextReviewStep();
    await new Promise<void>((resolve) => setImmediate(resolve));
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.currentChangeId, "medium-change");
    assert.equal(state.currentSnippetIndex, 0);
    assert.deepEqual(loadedPaths, ["src/routes.mts", "src/auth.ts", "src/session.ts"]);

    viewModel.previousReviewStep();
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.currentChangeId, "high-change");
    assert.equal(state.currentSnippetIndex, 1);
});

test("retains inline comment drafts across navigation and refresh", async () => {
    const review = makeReview("Inline comment draft retention");
    const analysis = makeAnalysis();
    const lines = parseUnifiedDiff([
        "@@ -10,2 +10,3 @@",
        " const a = 1;",
        "- return a;",
        "+ const b = a + 1;",
        "+ return b;",
    ].join("\n"));

    const api: ReviewApi = {
        load: async () => ({ ok: true, value: review }),
        refresh: async () => ({ ok: true, value: review }),
        analyze: async () => ({ ok: true, value: analysis }),
        loadDiff: async () => ({ ok: false, error: "Not used in this test." }),
    };
    const viewModel = createReviewViewModel(api);
    await viewModel.load();

    viewModel.selectCommentLine("src/routes.ts", lines, 3);
    viewModel.setCommentDraft("src/routes.ts", "Check authorization before computing b.");
    viewModel.extendCommentSelection("src/routes.ts", lines, 4);

    let state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.commentSelections["src/routes.ts"]?.start.line, 11);
    assert.equal(state.commentSelections["src/routes.ts"]?.end.line, 12);
    assert.equal(state.commentDrafts["src/routes.ts"], "Check authorization before computing b.");

    // Closing the selection retains the non-empty draft for that file, and navigating away/back keeps state.
    viewModel.clearCommentSelection("src/routes.ts");
    viewModel.nextReviewStep();
    viewModel.previousReviewStep();
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.commentSelections["src/routes.ts"], undefined);
    assert.equal(state.commentDrafts["src/routes.ts"], "Check authorization before computing b.");

    // Clearing the draft removes it; refreshing resets selections but keeps text.
    viewModel.selectCommentLine("src/routes.ts", lines, 2);
    viewModel.setCommentDraft("src/routes.ts", "");
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.commentDrafts["src/routes.ts"], undefined);

    viewModel.setCommentDraft("src/routes.ts", "Keep on refresh");
    await viewModel.refresh();
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.deepEqual(state.commentSelections, {});
    assert.deepEqual(state.commentDrafts, { "src/routes.ts": "Keep on refresh" });
});

test("stages inline comments, retains drafts, and clears status when edited", async () => {
    const review = makeReview("Stage inline comment");
    const analysis = makeAnalysis();
    const patch = [
        "@@ -10,2 +10,3 @@",
        " const a = 1;",
        "-const old = 2;",
        "+const b = 2;",
        "+const c = 3;",
    ].join("\n");
    const lines = parseUnifiedDiff(patch);
    const stagedCalls: { filePath: string; body: string; startIndex: number; endIndex: number }[] = [];
    const api: ReviewApi = {
        load: async () => ({ ok: true, value: review }),
        refresh: async () => ({ ok: true, value: review }),
        analyze: async () => ({ ok: true, value: analysis }),
        loadDiff: async (filePath) => ({
            ok: true,
            value: {
                pullRequestUrl: review.url,
                selectedFile: filePath,
                patch,
                filePatches: [{ path: filePath, patch }],
                includedFiles: 1,
                totalFiles: 1,
                omittedFiles: 0,
                truncated: false,
                note: null,
            },
        }),
        stageComment: async (filePath, body, startIndex, endIndex) => {
            stagedCalls.push({ filePath, body, startIndex, endIndex });
            return { ok: true, value: undefined };
        },
    };
    const viewModel = createReviewViewModel(api);
    await viewModel.load();
    await new Promise<void>((resolve) => setImmediate(resolve));

    // Rejects mixed-side range without calling the API.
    viewModel.selectCommentLine("src/routes.ts", lines, 2);
    viewModel.extendCommentSelection("src/routes.ts", lines, 3);
    viewModel.setCommentDraft("src/routes.ts", "Mixed sides");
    await viewModel.stageComment("src/routes.ts");
    assert.equal(stagedCalls.length, 0);
    let state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.commentStatus?.kind, "error");

    // Stages a same-side RIGHT range into stagedComments and clears the active composer + draft.
    viewModel.selectCommentLine("src/routes.ts", lines, 3);
    viewModel.extendCommentSelection("src/routes.ts", lines, 4);
    viewModel.setCommentDraft("src/routes.ts", "Check both lines");
    await viewModel.stageComment("src/routes.ts");
    assert.deepEqual(stagedCalls, [{ filePath: "src/routes.ts", body: "Check both lines", startIndex: 3, endIndex: 4 }]);
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.commentStatus, null);
    assert.equal(state.commentSelections["src/routes.ts"], undefined);
    assert.equal(state.commentDrafts["src/routes.ts"], undefined);
    assert.equal(state.stagedComments.length, 1);
    assert.equal(state.stagedComments[0]?.body, "Check both lines");

    // Staging a second comment keeps both staged comments visible.
    viewModel.selectCommentLine("src/routes.ts", lines, 2);
    viewModel.setCommentDraft("src/routes.ts", "Why remove old?");
    await viewModel.stageComment("src/routes.ts");
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.stagedComments.length, 2);
    assert.equal(state.stagedComments[0]?.body, "Check both lines");
    assert.equal(state.stagedComments[1]?.body, "Why remove old?");

        // Cancelling discards the draft and selection so the next box opens clean.
    viewModel.selectCommentLine("src/routes.ts", lines, 1);
    viewModel.setCommentDraft("src/routes.ts", "Abandon this");
    viewModel.cancelComment("src/routes.ts");
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.commentSelections["src/routes.ts"], undefined);
    assert.equal(state.commentDrafts["src/routes.ts"], undefined);

    // Refresh clears local Pending cards so submitted/discarded GitHub reviews are not shown as still pending.
    await viewModel.refresh();
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.stagedComments.length, 0);
});

test("preserves edits made while a staging request is in flight and forwards patchId", async () => {
    const review = makeReview("In-flight edit preservation");
    const analysis = makeAnalysis();
    const patch = [
        "@@ -10,2 +10,3 @@",
        " const a = 1;",
        "-const old = 2;",
        "+const b = 2;",
        "+const c = 3;",
    ].join("\n");
    const lines = parseUnifiedDiff(patch);
    let resolveStage: ((result: { ok: true; value: undefined }) => void) | undefined;
    let receivedPatchId: string | undefined;
    const api: ReviewApi = {
        load: async () => ({ ok: true, value: review }),
        refresh: async () => ({ ok: true, value: review }),
        analyze: async () => ({ ok: true, value: analysis }),
        loadDiff: async (filePath) => ({
            ok: true,
            value: {
                pullRequestUrl: review.url,
                selectedFile: filePath,
                patch,
                filePatches: [{ path: filePath, patch }],
                includedFiles: 1,
                totalFiles: 1,
                omittedFiles: 0,
                truncated: false,
                note: null,
                patchId: "patch-token-1",
            },
        }),
        stageComment: (_filePath, _body, _startIndex, _endIndex, patchId) => {
            receivedPatchId = patchId;
            return new Promise((resolve) => {
                resolveStage = resolve;
            });
        },
    };
    const viewModel = createReviewViewModel(api);
    await viewModel.load();
    await new Promise<void>((resolve) => setImmediate(resolve));

    viewModel.selectCommentLine("src/routes.ts", lines, 3);
    viewModel.setCommentDraft("src/routes.ts", "Original comment");
    const pendingStage = viewModel.stageComment("src/routes.ts");

    // While the request is in flight, the reviewer edits the draft (or starts another comment).
    viewModel.setCommentDraft("src/routes.ts", "Follow-up edit not yet sent");
    resolveStage?.({ ok: true, value: undefined });
    await pendingStage;

    const state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(receivedPatchId, "patch-token-1");
    assert.equal(state.stagedComments.length, 1);
    assert.equal(state.stagedComments[0]?.body, "Original comment");
    assert.equal(state.commentDrafts["src/routes.ts"], "Follow-up edit not yet sent");
    assert.equal(state.commentSelections["src/routes.ts"]?.start.diffLineIndex, 3);
});

test("blocks Cancel while staging is in flight and clamps cross-hunk Shift+click to preserve draft", async () => {
    const review = makeReview("Cancel guard and hunk clamp");
    const analysis = makeAnalysis();
    const multiHunkPatch = [
        "@@ -1,2 +1,3 @@",
        " const a = 1;",
        "+const b = 2;",
        "@@ -20,2 +21,3 @@",
        " const x = 10;",
        "+const y = 20;",
    ].join("\n");
    const lines = parseUnifiedDiff(multiHunkPatch);
    let resolveStage: ((result: { ok: true; value: undefined }) => void) | undefined;
    const api: ReviewApi = {
        load: async () => ({ ok: true, value: review }),
        refresh: async () => ({ ok: true, value: review }),
        analyze: async () => ({ ok: true, value: analysis }),
        loadDiff: async (filePath) => ({
            ok: true,
            value: {
                pullRequestUrl: review.url,
                selectedFile: filePath,
                patch: multiHunkPatch,
                filePatches: [{ path: filePath, patch: multiHunkPatch }],
                includedFiles: 1,
                totalFiles: 1,
                omittedFiles: 0,
                truncated: false,
                note: null,
                patchId: "patch-hunks",
            },
        }),
        stageComment: () => new Promise((resolve) => { resolveStage = resolve; }),
    };
    const viewModel = createReviewViewModel(api);
    await viewModel.load();
    await new Promise<void>((resolve) => setImmediate(resolve));

    // Shift+clicking into hunk 2 clamps to hunk 1 and keeps the draft.
    viewModel.selectCommentLine("src/routes.ts", lines, 1);
    viewModel.setCommentDraft("src/routes.ts", "Keep my draft across hunk clamp");
    viewModel.extendCommentSelection("src/routes.ts", lines, 5);
    let state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.commentSelections["src/routes.ts"]?.hunkIndex, 0);
    assert.equal(state.commentSelections["src/routes.ts"]?.end.diffLineIndex, 2);
    assert.equal(state.commentDrafts["src/routes.ts"], "Keep my draft across hunk clamp");

    // Cancel is ignored while staging is in flight.
    const pending = viewModel.stageComment("src/routes.ts");
    viewModel.cancelComment("src/routes.ts");
    state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.commentDrafts["src/routes.ts"], "Keep my draft across hunk clamp");
    assert.ok(state.commentSelections["src/routes.ts"]);

    resolveStage?.({ ok: true, value: undefined });
    await pending;
});

