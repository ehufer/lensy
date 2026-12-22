import assert from "node:assert/strict";
import test from "node:test";
import { createReviewApi } from "../review-api.mjs";
import type { ReviewAnalysis } from "../review-contract.mjs";

const analysis: ReviewAnalysis = {
    summary: "One consequential behavior change.",
    reviewEffort: "moderate",
    reviewEffortRationale: "Check the changed authorization path and its callers.",
    changes: [],
    coverage: {
        includedFiles: 1,
        totalFiles: 1,
        omittedFiles: 0,
        truncated: false,
        note: null,
    },
    verificationNote: null,
};

test("requests on-demand analysis and validates the returned analysis", async () => {
    const calls: string[] = [];
    const api = createReviewApi(async (input) => {
        calls.push(input);
        return new Response(JSON.stringify({ analysis }), { status: 200 });
    });

    const result = await api.analyze();
    assert.deepEqual(calls, ["/api/analyze"]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.summary, analysis.summary);
});

test("encodes a selected file path when requesting inline patch context", async () => {
    const calls: string[] = [];
    const api = createReviewApi(async (input) => {
        calls.push(input);
        return new Response(JSON.stringify({
            diff: {
                pullRequestUrl: "https://github.com/acme/lensy/pull/42",
                selectedFile: "src/space file.ts",
                patch: "diff -- src/space file.ts\n+export {}",
                filePatches: [{ path: "src/space file.ts", patch: "+export {}" }],
                includedFiles: 1,
                totalFiles: 1,
                omittedFiles: 0,
                truncated: false,
                note: null,
            },
        }), { status: 200 });
    });

    const result = await api.loadDiff("src/space file.ts");
    assert.deepEqual(calls, ["/api/diff?filePath=src%2Fspace+file.ts"]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.filePatches[0]?.path, "src/space file.ts");
});

test("surfaces API errors instead of treating them as empty findings", async () => {
    const api = createReviewApi(async () =>
        new Response(JSON.stringify({ error: "GitHub did not provide text patches." }), { status: 503 }));

    const result = await api.analyze();
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error, "GitHub did not provide text patches.");
});

test("stages inline comments via POST /api/stage-comment and surfaces failures", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const api = createReviewApi(async (input, init) => {
        calls.push({ url: input, init });
        return new Response(JSON.stringify({ staged: true }), { status: 200 });
    });

    const okResult = await api.stageComment?.("src/app.ts", "Check this", 3, 4, "patch-abc");
    assert.deepEqual(okResult, { ok: true, value: undefined });
    assert.equal(calls[0]?.url, "/api/stage-comment");
    assert.equal(calls[0]?.init?.method, "POST");
    assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), {
        filePath: "src/app.ts",
        body: "Check this",
        startIndex: 3,
        endIndex: 4,
        patchId: "patch-abc",
    });

    const failingApi = createReviewApi(async () => {
        throw new Error("connection reset");
    });
    const failed = await failingApi.stageComment?.("src/app.ts", "Check this", 3, 4);
    assert.equal(failed?.ok, false);
    if (failed && !failed.ok) {
        assert.match(failed.error, /Check the pending review on GitHub/i);
    }
});

