import assert from "node:assert/strict";
import test from "node:test";
import {
    clampDiffLineSelectionToHunk,
    createDiffLineSelection,
    diffLineTargetAt,
    extendDiffLineSelection,
    findEvidenceAnchorRange,
    formatDiffSelectionLabel,
    highlightCode,
    highlightDiffLines,
    isDiffLineSelected,
    isStageableSelection,
    parseUnifiedDiff,
} from "../review-diff.mjs";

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

test("maps commentable diff lines to exact side, line number, and hunk identity", () => {
    const lines = parseUnifiedDiff([
        "diff --git a/src/example.ts b/src/example.ts",
        "@@ -7,2 +7,3 @@ function run() {",
        " const before = 1;",
        "- return before;",
        "+ return before + 1;",
        "+ // added",
        "\\ No newline at end of file",
        "@@ -20,1 +21,2 @@ function done() {",
        " return true;",
        "+ // end",
    ].join("\n"));

    assert.equal(diffLineTargetAt(lines, 0), null);
    assert.equal(diffLineTargetAt(lines, 1), null);
    assert.equal(diffLineTargetAt(lines, 6), null);
    assert.equal(diffLineTargetAt(lines, 7), null);

    assert.deepEqual(diffLineTargetAt(lines, 2), {
        diffLineIndex: 2,
        hunkIndex: 0,
        kind: "context",
        side: "RIGHT",
        line: 7,
        oldLineNumber: 7,
        newLineNumber: 7,
    });
    assert.deepEqual(diffLineTargetAt(lines, 3), {
        diffLineIndex: 3,
        hunkIndex: 0,
        kind: "removed",
        side: "LEFT",
        line: 8,
        oldLineNumber: 8,
        newLineNumber: null,
    });
    assert.deepEqual(diffLineTargetAt(lines, 5), {
        diffLineIndex: 5,
        hunkIndex: 0,
        kind: "added",
        side: "RIGHT",
        line: 9,
        oldLineNumber: null,
        newLineNumber: 9,
    });
    assert.deepEqual(diffLineTargetAt(lines, 9), {
        diffLineIndex: 9,
        hunkIndex: 1,
        kind: "added",
        side: "RIGHT",
        line: 22,
        oldLineNumber: null,
        newLineNumber: 22,
    });
});

test("supports contiguous single-hunk range selection, reverse extension, and hunk clamping", () => {
    const lines = parseUnifiedDiff([
        "@@ -7,2 +7,3 @@",
        " const before = 1;",
        "- return before;",
        "+ return before + 1;",
        "+ // added",
        "\\ No newline at end of file",
        "@@ -20,1 +21,2 @@",
        " return true;",
        "+ // end",
    ].join("\n"));

    const initial = createDiffLineSelection("src/example.ts", lines, 2);
    assert.ok(initial);
    assert.equal(formatDiffSelectionLabel(initial), "Old line 8");

    const forward = extendDiffLineSelection(initial, lines, 4);
    assert.equal(forward.start.side, "LEFT");
    assert.equal(forward.start.line, 8);
    assert.equal(forward.end.side, "RIGHT");
    assert.equal(forward.end.line, 9);
    assert.equal(formatDiffSelectionLabel(forward), "Old line 8 – line 9");

    const reversed = extendDiffLineSelection(forward, lines, 1);
    assert.equal(reversed.start.diffLineIndex, 1);
    assert.equal(reversed.end.diffLineIndex, 2);
    assert.equal(reversed.anchor.diffLineIndex, 2);
    assert.equal(isDiffLineSelected(reversed, 1, lines[1]!), true);
    assert.equal(isDiffLineSelected(reversed, 4, lines[4]!), false);

    const clampedAcrossHunk = clampDiffLineSelectionToHunk(initial, lines, 8);
    assert.equal(clampedAcrossHunk.hunkIndex, 0);
    assert.equal(clampedAcrossHunk.start.diffLineIndex, 2);
    assert.equal(clampedAcrossHunk.end.diffLineIndex, 4);

    const movedToSecondHunk = extendDiffLineSelection(initial, lines, 8);
    assert.equal(movedToSecondHunk.hunkIndex, 1);
    assert.equal(movedToSecondHunk.start.diffLineIndex, 8);
    assert.equal(movedToSecondHunk.end.diffLineIndex, 8);
    assert.equal(formatDiffSelectionLabel(movedToSecondHunk), "Line 22");
});

test("isStageableSelection allows same-side ranges and rejects mixed-side ranges", () => {
    const lines = parseUnifiedDiff([
        "@@ -7,3 +7,3 @@",
        " const before = 1;",
        "- return before;",
        "+ return before + 1;",
        "+ // added",
    ].join("\n"));

    const leftSingle = createDiffLineSelection("src/example.ts", lines, 2)!;
    const rightSingle = createDiffLineSelection("src/example.ts", lines, 3)!;
    const rightRange = extendDiffLineSelection(rightSingle, lines, 4);
    const mixedEndpoints = extendDiffLineSelection(leftSingle, lines, 3);
    const rightSpanningDeleted = extendDiffLineSelection(createDiffLineSelection("src/example.ts", lines, 1)!, lines, 3);

    assert.equal(isStageableSelection(leftSingle, lines), true);
    assert.equal(isStageableSelection(rightSingle, lines), true);
    assert.equal(isStageableSelection(rightRange, lines), true);
    assert.equal(isStageableSelection(mixedEndpoints, lines), false);
    assert.equal(isStageableSelection(rightSpanningDeleted, lines), false);
});

test("findEvidenceAnchorRange formats old and new ranges separately for mixed removal/addition evidence", () => {
    const lines = parseUnifiedDiff([
        "@@ -1,3 +1,2 @@",
        "-a",
        "-b",
        "-c",
        "+x",
        "+y",
    ].join("\n"));

    const mixedSingle = findEvidenceAnchorRange(lines, "-c\n+x");
    assert.deepEqual(mixedSingle, { startIndex: 3, endIndex: 4, label: "Old line 3, line 1" });

    const mixedMulti = findEvidenceAnchorRange(lines, "-b\n-c\n+x\n+y");
    assert.deepEqual(mixedMulti, { startIndex: 2, endIndex: 5, label: "Old lines 2–3, lines 1–2" });

    const removedOnly = findEvidenceAnchorRange(lines, "-a\n-b");
    assert.deepEqual(removedOnly, { startIndex: 1, endIndex: 2, label: "Old lines 1–2" });

    const addedOnly = findEvidenceAnchorRange(lines, "+x");
    assert.deepEqual(addedOnly, { startIndex: 4, endIndex: 4, label: "Line 1" });
});

