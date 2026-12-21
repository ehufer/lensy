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

test("caps patch output without letting one large file crowd out the rest", () => {
    const patches: readonly ApiFilePatch[] = [
        { filename: "src/large.ts", patch: "x".repeat(45_000) },
        { filename: "src/next.ts", patch: "y".repeat(100) },
    ];
    const result = buildDiffContext(makeReview(), undefined, patches);

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.ok(result.value.patch.length <= 40_000);
    assert.equal(result.value.filePatches[0]?.truncated, true);
    assert.deepEqual(result.value.filePatches[1], { path: "src/next.ts", patch: "y".repeat(100) });
    assert.equal(result.value.includedFiles, 2);
    assert.equal(result.value.omittedFiles, 0);
    assert.equal(result.value.truncated, true);
    assert.match(result.value.note ?? "", /capped at 40,000 characters \(1 file shortened\)/);
});

test("splits the budget evenly between large files and cuts on line boundaries", () => {
    const line = `${"z".repeat(99)}\n`;
    const patches: readonly ApiFilePatch[] = [
        { filename: "src/first.ts", patch: line.repeat(400) },
        { filename: "src/second.ts", patch: line.repeat(400) },
    ];
    const result = buildDiffContext(makeReview(), undefined, patches);

    assert.equal(result.ok, true);
    if (!result.ok) return;
    const [first, second] = result.value.filePatches;
    assert.ok(first && second);
    assert.ok(Math.abs(first.patch.length - second.patch.length) <= line.length);
    assert.ok(first.patch.length > 19_000 && second.patch.length > 19_000);
    assert.ok(first.patch.endsWith("z") && second.patch.endsWith("z"));
});

test("skips generated outputs whose sources are in the pull request and spends the budget on sources first", () => {
    const patches: readonly ApiFilePatch[] = [
        { filename: "test/fixtures/recorded.json", patch: "f".repeat(45_000) },
        { filename: "src/view.mjs", patch: "+compiled" },
        { filename: "src/view.mts", patch: "+source" },
        { filename: "package-lock.json", patch: "+lock" },
        { filename: "package.json", patch: "+manifest" },
        { filename: "src/view.mjs.map", patch: "+map" },
    ];
    const result = buildDiffContext(makeReview(), undefined, patches);

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.value.generatedOutputs, [
        { path: "src/view.mjs", sourcePath: "src/view.mts" },
        { path: "package-lock.json", sourcePath: "package.json" },
        { path: "src/view.mjs.map", sourcePath: "src/view.mts" },
    ]);
    assert.deepEqual(result.value.filePatches.map(({ path, truncated }) => [path, truncated ?? false]), [
        ["test/fixtures/recorded.json", true],
        ["src/view.mts", false],
        ["package.json", false],
    ]);
    assert.equal(result.value.totalFiles, 6);
    assert.equal(result.value.includedFiles + result.value.omittedFiles + result.value.generatedOutputs.length, 6);
    assert.doesNotMatch(result.value.patch, /compiled/);
    assert.match(result.value.note ?? "", /Skipped 3 generated files/);
});

test("returns a generated file when it is requested on its own", () => {
    const patches: readonly ApiFilePatch[] = [
        { filename: "src/view.mjs", patch: "+compiled" },
        { filename: "src/view.mts", patch: "+source" },
    ];
    const result = buildDiffContext(makeReview(), "src/view.mjs", patches);

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.value.filePatches, [{ path: "src/view.mjs", patch: "+compiled" }]);
    assert.deepEqual(result.value.generatedOutputs, []);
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
