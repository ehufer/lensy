import assert from "node:assert/strict";
import test from "node:test";
import { createReviewApi } from "../review-api.mjs";
import { createPreviewService, type PreviewState } from "./preview-service.mjs";
import type { ReviewFixture } from "./review-fixtures.mjs";
import { buildReviewBrief } from "../review-model.mjs";

function makeFixture(rawAnalysis: unknown): ReviewFixture {
    const review = buildReviewBrief({
        number: 42,
        url: "https://github.com/acme/lensy/pull/42",
        files: [{ path: "src/auth.go", additions: 1, deletions: 1 }],
    });
    if (!review.ok) throw new Error(review.error);
    return {
        name: "example",
        review: review.value,
        files: [{ filename: "src/auth.go", patch: "@@ -1 +1 @@\n-return true\n+return false" }],
        rawAnalysis,
    };
}

const rawAnalysis = {
    summary: "The access decision changes.",
    reviewEffort: "high",
    reviewEffortRationale: "The authorization outcome changes, so verify allowed and denied cases.",
    changes: [{
        priority: "high",
        title: "Deny by default",
        summary: "The check now returns false.",
        filePaths: ["src/auth.go"],
        implications: [],
        findings: [
            { severity: "high", title: "Real", explanation: "Reversed.", filePath: "src/auth.go", evidence: "+return false" },
            { severity: "high", title: "Invented", explanation: "Absent.", filePath: "src/auth.go", evidence: "+return nil" },
        ],
    }],
};

function apiFor(fixture: ReviewFixture, state?: PreviewState) {
    const service = createPreviewService(fixture, state);
    return createReviewApi(async (input, init) => {
        const result = await service(init?.method ?? "GET", new URL(input, "http://preview"));
        return Response.json(result?.body ?? { error: "Not found." }, { status: result?.status ?? 404 });
    });
}

test("serves a fixture through the page's API client, validating the recorded analysis", async () => {
    const api = apiFor(makeFixture(rawAnalysis));

    const review = await api.load();
    assert.equal(review.ok && review.value.number, 42);

    const diff = await api.loadDiff("src/auth.go");
    assert.equal(diff.ok && diff.value.filePatches[0]?.patch, "@@ -1 +1 @@\n-return true\n+return false");

    const analysis = await api.analyze();
    assert.equal(analysis.ok, true);
    if (!analysis.ok) return;
    assert.deepEqual(analysis.value.changes[0]?.findings.map(({ title }) => title), ["Real"]);
    assert.match(analysis.value.verificationNote ?? "", /Omitted 1 finding/);
});

test("reproduces failure states and reports a fixture without a recorded analysis", async () => {
    const failedLoad = await apiFor(makeFixture(rawAnalysis), "load-error").load();
    assert.equal(failedLoad.ok, false);

    const failedDiff = await apiFor(makeFixture(rawAnalysis), "diff-error").loadDiff("src/auth.go");
    assert.equal(failedDiff.ok, false);

    const failedAnalysis = await apiFor(makeFixture(rawAnalysis), "analysis-error").analyze();
    assert.equal(failedAnalysis.ok, false);

    const unrecorded = await apiFor(makeFixture(null)).analyze();
    assert.equal(unrecorded.ok, false);
    if (!unrecorded.ok) assert.match(unrecorded.error, /no recorded analysis/);
});
