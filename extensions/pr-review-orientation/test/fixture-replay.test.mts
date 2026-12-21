import assert from "node:assert/strict";
import test from "node:test";
import { buildDiffContext } from "../github-repository.mjs";
import { parseEvidenceGroundedAnalysis } from "../review-analysis.mjs";
import { highlightCode, highlightDiffLines, parseUnifiedDiff } from "../review-diff.mjs";
import { listFixtureNames, loadFixture } from "./review-fixtures.mjs";

for (const name of await listFixtureNames()) {
    const fixture = await loadFixture(name);

    test(`${name}: parsed patches agree with GitHub's line counts`, () => {
        for (const file of fixture.files) {
            if (file.patch === undefined) continue;
            const lines = parseUnifiedDiff(file.patch);
            const expected = fixture.review.files.find(({ path }) => path === file.filename);
            assert.ok(expected, `${file.filename} is missing from the review brief`);
            assert.equal(lines.filter(({ kind }) => kind === "added").length, expected.additions, file.filename);
            assert.equal(lines.filter(({ kind }) => kind === "removed").length, expected.deletions, file.filename);
        }
    });

    test(`${name}: highlighting preserves every patch line`, () => {
        for (const file of fixture.files) {
            const lines = parseUnifiedDiff(file.patch ?? "");
            const diffTokens = highlightDiffLines(lines, file.filename);
            assert.equal(diffTokens.length, lines.length, file.filename);
            for (let i = 0; i < lines.length; i += 1) {
                const line = lines[i]!;
                const text = highlightCode(line.text, file.filename).map((token) => token.text).join("");
                assert.equal(text, line.text, file.filename);
                const hunkText = diffTokens[i]!.map((token) => token.text).join("");
                assert.equal(hunkText, line.text, file.filename);
            }
        }
    });

    test(`${name}: the recorded analysis passes evidence validation intact`, (context) => {
        if (fixture.rawAnalysis === null) return context.skip("no recorded analysis");
        const diff = buildDiffContext(fixture.review, undefined, fixture.files);
        assert.equal(diff.ok, true);
        if (!diff.ok) return;

        const analysis = parseEvidenceGroundedAnalysis(fixture.rawAnalysis, diff.value);
        assert.equal(analysis.ok, true);
        if (!analysis.ok) return;
        assert.equal(analysis.value.verificationNote, null);
        assert.ok(analysis.value.changes.length > 0);
    });
}
