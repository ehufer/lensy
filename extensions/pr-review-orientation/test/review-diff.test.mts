import assert from "node:assert/strict";
import test from "node:test";
import { highlightCode, parseUnifiedDiff } from "../review-diff.mjs";

test("parses unified patch line numbers while retaining hunk and source text", () => {
    const lines = parseUnifiedDiff([
        "diff --git a/src/example.ts b/src/example.ts",
        "@@ -7,2 +7,3 @@ function run() {",
        " const before = 1;",
        "- return before;",
        "+ return before + 1;",
        "+ // added",
        "\\ No newline at end of file",
    ].join("\n"));

    assert.deepEqual(lines.map(({ kind, oldLineNumber, newLineNumber }) => [
        kind,
        oldLineNumber,
        newLineNumber,
    ]), [
        ["meta", null, null],
        ["hunk", null, null],
        ["context", 7, 7],
        ["removed", 8, null],
        ["added", null, 8],
        ["added", null, 9],
        ["meta", null, null],
    ]);
    assert.equal(`${lines[4]?.marker ?? ""}${lines[4]?.text ?? ""}`, "+ return before + 1;");
    assert.equal(lines[6]?.text, "\\ No newline at end of file");
});

test("does not render a phantom line for a patch's trailing newline", () => {
    const lines = parseUnifiedDiff("@@ -0,0 +1 @@\n+added\n");
    assert.equal(lines.length, 2);
    assert.equal(lines[1]?.text, "added");
});

test("highlights common syntax without altering source text", () => {
    const source = 'const answer: Result = "safe"; // <script>';
    const tokens = highlightCode(source, "src/example.ts");

    assert.equal(tokens.map(({ text }) => text).join(""), source);
    assert.ok(tokens.some(({ kind, text }) => kind === "keyword" && text === "const"));
    assert.ok(tokens.some(({ kind, text }) => kind === "type" && text === "Result"));
    assert.ok(tokens.some(({ kind, text }) => kind === "string" && text === '"safe"'));
    assert.ok(tokens.some(({ kind, text }) => kind === "comment" && text.startsWith("//")));
});

test("recognizes hash comments only for languages that use them", () => {
    const python = highlightCode('value = 1 # comment', "example.py");
    const javascript = highlightCode('#field = "value"', "example.js");

    assert.ok(python.some(({ kind, text }) => kind === "comment" && text === "# comment"));
    assert.ok(javascript.some(({ kind, text }) => kind === "string" && text === '"value"'));
});
