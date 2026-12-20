export type DiffLineKind = "meta" | "hunk" | "context" | "added" | "removed";

export interface UnifiedDiffLine {
    readonly kind: DiffLineKind;
    readonly oldLineNumber: number | null;
    readonly newLineNumber: number | null;
    readonly marker: string;
    readonly text: string;
}

export interface SyntaxToken {
    readonly kind: "plain" | "comment" | "string" | "number" | "keyword" | "type" | "operator";
    readonly text: string;
}

const keywords = new Set([
    "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
    "default", "do", "else", "export", "extends", "false", "finally", "for", "from",
    "function", "if", "implements", "import", "in", "instanceof", "interface", "let",
    "new", "null", "of", "private", "protected", "public", "return", "static", "super",
    "switch", "this", "throw", "true", "try", "type", "typeof", "undefined", "var",
    "void", "while", "with", "yield",
]);

const tokens = /\/\/.*|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|[A-Za-z_$][\w$]*|[=!<>:+\-*/%&|^~?.]+/g;
const tokensWithHashComments = /\/\/.*|\/\*.*?\*\/|#.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|[A-Za-z_$][\w$]*|[=!<>:+\-*/%&|^~?.]+/g;
const identifier = /^[A-Za-z_$][\w$]*$/;
const number = /^\d/;
const operator = /^[=!<>:+\-*/%&|^~?.]+$/;
const commentExtensions = new Set([".c", ".cc", ".cpp", ".cs", ".css", ".go", ".h", ".hpp", ".java", ".js", ".jsx", ".mjs", ".mts", ".php", ".rs", ".swift", ".ts", ".tsx"]);
const hashCommentExtensions = new Set([".py", ".rb", ".sh", ".yml", ".yaml", ".toml"]);

function extensionOf(path: string): string {
    const name = path.split("/").at(-1) ?? path;
    const dot = name.lastIndexOf(".");
    return dot < 0 ? "" : name.slice(dot).toLowerCase();
}

export function parseUnifiedDiff(patch: string): UnifiedDiffLine[] {
    let oldLine = 0;
    let newLine = 0;
    let inHunk = false;
    const parsed: UnifiedDiffLine[] = [];
    const rawLines = patch.split("\n");
    if (patch.endsWith("\n")) rawLines.pop();

    for (const rawLine of rawLines) {
        const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(rawLine);
        if (hunk) {
            oldLine = Number(hunk[1]);
            newLine = Number(hunk[2]);
            inHunk = true;
            parsed.push({ kind: "hunk", oldLineNumber: null, newLineNumber: null, marker: "", text: rawLine });
            continue;
        }

        if (inHunk && rawLine.startsWith("+")) {
            parsed.push({ kind: "added", oldLineNumber: null, newLineNumber: newLine, marker: "+", text: rawLine.slice(1) });
            newLine += 1;
            continue;
        }
        if (inHunk && rawLine.startsWith("-")) {
            parsed.push({ kind: "removed", oldLineNumber: oldLine, newLineNumber: null, marker: "-", text: rawLine.slice(1) });
            oldLine += 1;
            continue;
        }
        if (inHunk && rawLine.startsWith(" ")) {
            parsed.push({ kind: "context", oldLineNumber: oldLine, newLineNumber: newLine, marker: " ", text: rawLine.slice(1) });
            oldLine += 1;
            newLine += 1;
            continue;
        }

        parsed.push({
            kind: "meta",
            oldLineNumber: null,
            newLineNumber: null,
            marker: "",
            text: rawLine,
        });
    }

    return parsed;
}

export function highlightCode(source: string, path: string): SyntaxToken[] {
    const extension = extensionOf(path);
    const supportsSlashComments = commentExtensions.has(extension);
    const supportsHashComments = hashCommentExtensions.has(extension);
    const pattern = supportsHashComments ? tokensWithHashComments : tokens;
    const result: SyntaxToken[] = [];
    let cursor = 0;

    for (const match of source.matchAll(pattern)) {
        const text = match[0];
        const index = match.index;
        if (index > cursor) result.push({ kind: "plain", text: source.slice(cursor, index) });

        let kind: SyntaxToken["kind"] = "plain";
        if (text.startsWith("#")) {
            if (supportsHashComments) kind = "comment";
        } else if (text.startsWith("//") || text.startsWith("/*")) {
            if (supportsSlashComments) kind = "comment";
        } else if (text.startsWith('"') || text.startsWith("'") || text.startsWith("`")) {
            kind = "string";
        } else if (number.test(text)) {
            kind = "number";
        } else if (identifier.test(text)) {
            if (keywords.has(text)) kind = "keyword";
            else if (/^[A-Z]/.test(text)) kind = "type";
        } else if (operator.test(text)) {
            kind = "operator";
        }
        result.push({ kind, text });
        cursor = index + text.length;
    }

    if (cursor < source.length) result.push({ kind: "plain", text: source.slice(cursor) });

    return result;
}
