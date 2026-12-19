import assert from "node:assert/strict";
import test from "node:test";
import { buildDiffContext, type ApiFilePatch } from "../github-repository.mjs";
import { buildReviewBrief } from "../review-model.mjs";
import type { ReviewBrief } from "../review-contract.mjs";

function makeReview() {
    const result = buildReviewBrief({
        number: 12,
        url: "https://github.com/acme/lensy/pull/12",
        files: [],
    });
    if (!result.ok) throw new Error(result.error);
    const review: ReviewBrief = result.value;
    return review;
}

test("returns only a requested file patch", () => {
    const patches: readonly ApiFilePatch[] = [
        { filename: "src/one.ts", patch: "@@ -1 +1 @@\n-old\n+new" },
        { filename: "src/two.ts", patch: "@@ -1 +1 @@\n-before\n+after" },
    ];
    const result = buildDiffContext(makeReview(), "src/two.ts", patches);

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.selectedFile, "src/two.ts");
    assert.equal(result.value.totalFiles, 1);
    assert.deepEqual(result.value.filePatches, [
        { path: "src/two.ts", patch: "@@ -1 +1 @@\n-before\n+after" },
    ]);
    assert.match(result.value.patch, /src\/two\.ts/);
    assert.doesNotMatch(result.value.patch, /src\/one\.ts/);
});

test("caps patch output and reports files omitted by the cap", () => {
    const patches: readonly ApiFilePatch[] = [
        { filename: "src/large.ts", patch: "x".repeat(45_000) },
        { filename: "src/next.ts", patch: "y".repeat(100) },
    ];
    const result = buildDiffContext(makeReview(), undefined, patches);

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.patch.length, 40_000);
    assert.equal(result.value.filePatches[0]?.patch.length, 40_000 - "diff -- src/large.ts\n".length);
    assert.equal(result.value.truncated, true);
    assert.equal(result.value.omittedFiles, 1);
    assert.match(result.value.note ?? "", /capped at 40,000 characters/);
});

test("reports when GitHub provides no patch for a selected binary file", () => {
    const result = buildDiffContext(
        makeReview(),
        "assets/image.png",
        [{ filename: "assets/image.png", patch: undefined }],
    );

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.patch, "");
    assert.equal(result.value.omittedFiles, 1);
    assert.match(result.value.note ?? "", /did not provide text patches/);
});

test("rejects paths that are not part of the pull request", () => {
    const result = buildDiffContext(makeReview(), "src/missing.ts", []);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.match(result.error, /not a changed file/);
});
