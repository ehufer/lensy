import assert from "node:assert/strict";
import test from "node:test";
import { highlightCode, highlightDiffLines, parseUnifiedDiff } from "../review-diff.mjs";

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

test("highlights multiple languages and falls back to plain text for unknown extensions", () => {
    const go = highlightCode('func greet() { return "hi" }', "cmd/main.go");
    assert.ok(go.some(({ kind, text }) => kind === "keyword" && text === "func"));
    assert.ok(go.some(({ kind, text }) => kind === "function" && text === "greet"));
    assert.ok(go.some(({ kind, text }) => kind === "string" && text === '"hi"'));

    const html = highlightCode('<div class="card">ok</div>', "index.html");
    assert.ok(html.some(({ kind, text }) => kind === "tag" && text === "div"));
    assert.ok(html.some(({ kind, text }) => kind === "attr" && text === "class"));
    assert.ok(html.some(({ kind, text }) => kind === "string" && text === '"card"'));

    const dockerfile = highlightCode("FROM node:22-alpine", "docker/Dockerfile");
    assert.ok(dockerfile.some(({ kind, text }) => kind === "keyword" && text === "FROM"));

    const unknown = highlightCode("plain text 123", "notes.unknownext");
    assert.deepEqual(unknown, [{ kind: "plain", text: "plain text 123" }]);
});

test("highlights C# and Scala syntax accurately", () => {
    const csharp = highlightCode(
        'public async Task<decimal> ComputeTotalAsync(int count) => count * 1.5m; // tax',
        "src/Billing/InvoiceCalculator.cs",
    );
    assert.equal(
        csharp.map(({ text }) => text).join(""),
        'public async Task<decimal> ComputeTotalAsync(int count) => count * 1.5m; // tax',
    );
    assert.ok(csharp.some(({ kind, text }) => kind === "keyword" && text === "public"));
    assert.ok(csharp.some(({ kind, text }) => kind === "keyword" && text === "async"));
    assert.ok(csharp.some(({ kind, text }) => kind === "type" && text === "decimal"));
    assert.ok(csharp.some(({ kind, text }) => kind === "function" && text === "ComputeTotalAsync"));
    assert.ok(csharp.some(({ kind, text }) => kind === "number" && text === "1.5m"));
    assert.ok(csharp.some(({ kind, text }) => kind === "comment" && text === "// tax"));

    const scala = highlightCode(
        'def summarize(entries: List[LedgerEntry]): BigDecimal = entries.map(_.amount).sum // total',
        "src/main/scala/billing/LedgerService.scala",
    );
    assert.equal(
        scala.map(({ text }) => text).join(""),
        'def summarize(entries: List[LedgerEntry]): BigDecimal = entries.map(_.amount).sum // total',
    );
    assert.ok(scala.some(({ kind, text }) => kind === "keyword" && text === "def"));
    assert.ok(scala.some(({ kind, text }) => kind === "function" && text === "summarize"));
    assert.ok(scala.some(({ kind, text }) => kind === "type" && text === "List"));
    assert.ok(scala.some(({ kind, text }) => kind === "type" && text === "LedgerEntry"));
    assert.ok(scala.some(({ kind, text }) => kind === "type" && text === "BigDecimal"));
    assert.ok(scala.some(({ kind, text }) => kind === "comment" && text === "// total"));
});

test("preserves multi-line syntax state across diff hunks without altering text", () => {
    const lines = parseUnifiedDiff([
        "@@ -1,4 +1,4 @@",
        " /* multi-line",
        "-   old comment */",
        "+   new comment */",
        " const x = 1;",
    ].join("\n"));

    const highlighted = highlightDiffLines(lines, "src/example.ts");
    assert.equal(highlighted.length, lines.length);
    for (let i = 0; i < lines.length; i += 1) {
        assert.equal(highlighted[i]!.map(({ text }) => text).join(""), lines[i]!.text);
    }
    assert.ok(highlighted[2]!.some(({ kind, text }) => kind === "comment" && text.includes("old comment */")));
    assert.ok(highlighted[3]!.some(({ kind, text }) => kind === "comment" && text.includes("new comment */")));
    assert.ok(highlighted[4]!.some(({ kind, text }) => kind === "keyword" && text === "const"));
});

test("ignores inherited Object.prototype names when resolving language from path", () => {
    for (const path of ["constructor", "__proto__", "toString", "dir/valueOf"]) {
        assert.deepEqual(highlightCode("const x = 1;", path), [{ kind: "plain", text: "const x = 1;" }]);
    }
});

test("preserves multi-line highlighting across no-newline-at-EOF markers within a hunk", () => {
    const lines = parseUnifiedDiff([
        "@@ -1,2 +1,2 @@",
        " /* multi-line",
        "-   old comment */",
        "\\ No newline at end of file",
        "+   new comment */",
    ].join("\n"));

    const highlighted = highlightDiffLines(lines, "src/example.ts");
    assert.ok(highlighted[2]!.some(({ kind, text }) => kind === "comment" && text.includes("old comment */")));
    assert.deepEqual(highlighted[3], [{ kind: "plain", text: "\\ No newline at end of file" }]);
    assert.ok(highlighted[4]!.some(({ kind, text }) => kind === "comment" && text.includes("new comment */")));
});
