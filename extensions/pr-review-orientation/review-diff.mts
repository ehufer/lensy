import { hasLanguage, highlightSource } from "./syntax-highlighter.mjs";

export type DiffLineKind = "meta" | "hunk" | "context" | "added" | "removed";
export type DiffLineSide = "LEFT" | "RIGHT";

export interface UnifiedDiffLine {
    readonly kind: DiffLineKind;
    readonly oldLineNumber: number | null;
    readonly newLineNumber: number | null;
    readonly marker: string;
    readonly text: string;
}

export interface DiffLineTarget {
    readonly diffLineIndex: number;
    readonly hunkIndex: number;
    readonly kind: "context" | "added" | "removed";
    readonly side: DiffLineSide;
    readonly line: number;
    readonly oldLineNumber: number | null;
    readonly newLineNumber: number | null;
}

export interface DiffLineSelection {
    readonly filePath: string;
    readonly hunkIndex: number;
    readonly anchor: DiffLineTarget;
    readonly start: DiffLineTarget;
    readonly end: DiffLineTarget;
}

export type SyntaxTokenKind =
    | "plain"
    | "comment"
    | "string"
    | "number"
    | "keyword"
    | "type"
    | "function"
    | "tag"
    | "attr"
    | "operator";

export interface SyntaxToken {
    readonly kind: SyntaxTokenKind;
    readonly text: string;
}

const extensionLanguages: ReadonlyMap<string, string> = new Map([
    [".bash", "bash"],
    [".c", "c"],
    [".cc", "cpp"],
    [".cfg", "ini"],
    [".cjs", "javascript"],
    [".conf", "ini"],
    [".cpp", "cpp"],
    [".cs", "csharp"],
    [".csproj", "xml"],
    [".css", "css"],
    [".cts", "typescript"],
    [".cxx", "cpp"],
    [".diff", "diff"],
    [".dockerfile", "dockerfile"],
    [".fsproj", "xml"],
    [".gemspec", "ruby"],
    [".go", "go"],
    [".gql", "graphql"],
    [".graphql", "graphql"],
    [".h", "c"],
    [".hh", "cpp"],
    [".hpp", "cpp"],
    [".htm", "xml"],
    [".html", "xml"],
    [".hxx", "cpp"],
    [".ini", "ini"],
    [".java", "java"],
    [".js", "javascript"],
    [".json", "json"],
    [".jsonc", "json"],
    [".jsonl", "json"],
    [".jsx", "javascript"],
    [".kt", "kotlin"],
    [".kts", "kotlin"],
    [".markdown", "markdown"],
    [".md", "markdown"],
    [".mdx", "markdown"],
    [".mjs", "javascript"],
    [".mk", "makefile"],
    [".mts", "typescript"],
    [".patch", "diff"],
    [".php", "php"],
    [".plist", "xml"],
    [".properties", "ini"],
    [".props", "xml"],
    [".proto", "protobuf"],
    [".ps1", "powershell"],
    [".psd1", "powershell"],
    [".psm1", "powershell"],
    [".py", "python"],
    [".pyi", "python"],
    [".pyw", "python"],
    [".rb", "ruby"],
    [".rs", "rust"],
    [".sass", "scss"],
    [".sc", "scala"],
    [".scala", "scala"],
    [".scss", "scss"],
    [".sh", "bash"],
    [".sql", "sql"],
    [".svg", "xml"],
    [".swift", "swift"],
    [".targets", "xml"],
    [".toml", "ini"],
    [".ts", "typescript"],
    [".tsx", "typescript"],
    [".vbproj", "xml"],
    [".xaml", "xml"],
    [".xhtml", "xml"],
    [".xml", "xml"],
    [".yaml", "yaml"],
    [".yml", "yaml"],
    [".zsh", "bash"],
]);

const filenameLanguages: ReadonlyMap<string, string> = new Map([
    [".bash_profile", "bash"],
    [".bashrc", "bash"],
    [".env", "ini"],
    [".profile", "bash"],
    [".zshrc", "bash"],
    ["dockerfile", "dockerfile"],
    ["gemfile", "ruby"],
    ["gnumakefile", "makefile"],
    ["makefile", "makefile"],
    ["podfile", "ruby"],
    ["rakefile", "ruby"],
    ["vagrantfile", "ruby"],
]);

function languageForPath(path: string): string | null {
    const name = (path.split("/").at(-1) ?? path).toLowerCase();
    const byFilename = filenameLanguages.get(name);
    if (byFilename) return byFilename;
    if (name.startsWith("dockerfile.")) return "dockerfile";
    if (name.startsWith(".env.")) return "ini";
    const dot = name.lastIndexOf(".");
    if (dot < 0) return null;
    const language = extensionLanguages.get(name.slice(dot));
    return language && hasLanguage(language) ? language : null;
}

function mapScopeToKind(scope: string | null): SyntaxTokenKind {
    if (!scope) return "plain";
    const classes = scope.split(/\s+/);
    if (classes.includes("hljs-title")) {
        if (classes.includes("class_") || classes.includes("inherited__")) return "type";
        return "function";
    }
    for (const tokenClass of classes) {
        switch (tokenClass) {
            case "hljs-comment":
            case "hljs-doctag":
            case "hljs-quote":
                return "comment";
            case "hljs-string":
            case "hljs-regexp":
            case "hljs-template-tag":
            case "hljs-addition":
            case "hljs-meta-string":
                return "string";
            case "hljs-number":
            case "hljs-literal":
            case "hljs-symbol":
            case "hljs-bullet":
                return "number";
            case "hljs-keyword":
            case "hljs-selector-tag":
            case "hljs-deletion":
            case "hljs-meta":
                return "keyword";
            case "hljs-type":
            case "hljs-built_in":
                return "type";
            case "hljs-section":
                return "function";
            case "hljs-name":
                return "tag";
            case "hljs-attr":
            case "hljs-attribute":
            case "hljs-property":
            case "hljs-variable":
            case "hljs-selector-attr":
            case "hljs-selector-class":
            case "hljs-selector-id":
            case "hljs-selector-pseudo":
                return "attr";
            case "hljs-operator":
                return "operator";
        }
    }
    return "plain";
}

function mergeAdjacentTokens(tokens: readonly SyntaxToken[]): SyntaxToken[] {
    const merged: SyntaxToken[] = [];
    for (const token of tokens) {
        if (token.text.length === 0) continue;
        const previous = merged.at(-1);
        if (previous && previous.kind === token.kind) {
            merged[merged.length - 1] = { kind: previous.kind, text: previous.text + token.text };
        } else {
            merged.push(token);
        }
    }
    return merged;
}

function splitTokensByNewline(tokens: readonly SyntaxToken[]): SyntaxToken[][] {
    const lines: SyntaxToken[][] = [[]];
    for (const token of tokens) {
        if (!token.text.includes("\n")) {
            lines[lines.length - 1]!.push(token);
            continue;
        }
        const parts = token.text.split("\n");
        for (let i = 0; i < parts.length; i += 1) {
            if (i > 0) lines.push([]);
            const part = parts[i]!;
            if (part.length > 0) {
                lines[lines.length - 1]!.push({ kind: token.kind, text: part });
            }
        }
    }
    return lines.map(mergeAdjacentTokens);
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

function rawDiffLineText(line: UnifiedDiffLine): string {
    return line.kind === "added" || line.kind === "removed" || line.kind === "context"
        ? `${line.marker}${line.text}`
        : line.text;
}

export interface EvidenceAnchorRange {
    readonly startIndex: number;
    readonly endIndex: number;
    readonly label: string;
}

function formatAnchorLineLabel(
    lines: readonly UnifiedDiffLine[],
    startIndex: number,
    endIndex: number,
): string {
    let firstOld: number | null = null;
    let lastOld: number | null = null;
    let firstNew: number | null = null;
    let lastNew: number | null = null;
    for (let i = startIndex; i <= endIndex; i += 1) {
        const line = lines[i];
        if (!line) continue;
        if (line.newLineNumber !== null) {
            if (firstNew === null) firstNew = line.newLineNumber;
            lastNew = line.newLineNumber;
        } else if (line.oldLineNumber !== null) {
            if (firstOld === null) firstOld = line.oldLineNumber;
            lastOld = line.oldLineNumber;
        }
    }
    if (firstOld !== null && firstNew !== null) {
        const oldPart = firstOld === lastOld ? `Old line ${firstOld}` : `Old lines ${firstOld}–${lastOld}`;
        const newPart = firstNew === lastNew ? `line ${firstNew}` : `lines ${firstNew}–${lastNew}`;
        return `${oldPart}, ${newPart}`;
    }
    if (firstNew !== null && lastNew !== null) {
        return firstNew === lastNew ? `Line ${firstNew}` : `Lines ${firstNew}–${lastNew}`;
    }
    if (firstOld !== null && lastOld !== null) {
        return firstOld === lastOld ? `Old line ${firstOld}` : `Old lines ${firstOld}–${lastOld}`;
    }
    return "";
}

/** Finds the line range where an exact contiguous patch excerpt appears in parsed lines. */
export function findEvidenceAnchorRange(
    lines: readonly UnifiedDiffLine[],
    evidence: string,
): EvidenceAnchorRange | null {
    const rawEvidenceLines = evidence.split("\n");
    if (evidence.endsWith("\n")) rawEvidenceLines.pop();
    if (rawEvidenceLines.length === 0) return null;

    const limit = lines.length - rawEvidenceLines.length;
    for (let start = 0; start <= limit; start += 1) {
        let matched = true;
        for (let offset = 0; offset < rawEvidenceLines.length; offset += 1) {
            if (rawDiffLineText(lines[start + offset]!) !== rawEvidenceLines[offset]) {
                matched = false;
                break;
            }
        }
        if (matched) {
            const endIndex = start + rawEvidenceLines.length - 1;
            return {
                startIndex: start,
                endIndex,
                label: formatAnchorLineLabel(lines, start, endIndex),
            };
        }
    }
    return null;
}

/** Finds the ending diffLineIndex where an exact contiguous patch excerpt appears in parsed lines. */
export function findEvidenceAnchorLineIndex(
    lines: readonly UnifiedDiffLine[],
    evidence: string,
): number | null {
    return findEvidenceAnchorRange(lines, evidence)?.endIndex ?? null;
}

export function highlightCode(source: string, path: string): SyntaxToken[] {
    if (source.length === 0) return [];
    const language = languageForPath(path);
    if (!language) return [{ kind: "plain", text: source }];
    const rawTokens = highlightSource(source, language);
    return mergeAdjacentTokens(rawTokens.map(({ scope, text }) => ({ kind: mapScopeToKind(scope), text })));
}

export function highlightDiffLines(lines: readonly UnifiedDiffLine[], path: string): SyntaxToken[][] {
    const result: SyntaxToken[][] = lines.map((line) => (
        line.text.length > 0 ? [{ kind: "plain", text: line.text }] : []
    ));
    const language = languageForPath(path);
    if (!language) return result;

    let hunkStart = 0;
    while (hunkStart < lines.length) {
        const line = lines[hunkStart]!;
        if (line.kind === "hunk" || line.kind === "meta") {
            hunkStart += 1;
            continue;
        }

        let hunkEnd = hunkStart;
        const oldIndices: number[] = [];
        const newIndices: number[] = [];
        while (hunkEnd < lines.length) {
            const current = lines[hunkEnd]!;
            if (current.kind === "meta" && current.text.startsWith("\\")) {
                hunkEnd += 1;
                continue;
            }
            if (current.kind === "hunk" || current.kind === "meta") break;
            if (current.kind === "context" || current.kind === "removed") oldIndices.push(hunkEnd);
            if (current.kind === "context" || current.kind === "added") newIndices.push(hunkEnd);
            hunkEnd += 1;
        }

        if (oldIndices.length > 0) {
            const oldSource = oldIndices.map((index) => lines[index]!.text).join("\n");
            const oldTokenLines = splitTokensByNewline(highlightCode(oldSource, path));
            for (let i = 0; i < oldIndices.length; i += 1) {
                const index = oldIndices[i]!;
                if (lines[index]!.kind === "removed") {
                    result[index] = oldTokenLines[i] ?? result[index]!;
                }
            }
        }

        if (newIndices.length > 0) {
            const newSource = newIndices.map((index) => lines[index]!.text).join("\n");
            const newTokenLines = splitTokensByNewline(highlightCode(newSource, path));
            for (let i = 0; i < newIndices.length; i += 1) {
                const index = newIndices[i]!;
                result[index] = newTokenLines[i] ?? result[index]!;
            }
        }

        hunkStart = hunkEnd;
    }

    return result;
}

interface HunkTargetBounds {
    first: DiffLineTarget;
    last: DiffLineTarget;
    targets: DiffLineTarget[];
}

interface DiffLineIndex {
    targets: Array<DiffLineTarget | null>;
    hunkBounds: Map<number, HunkTargetBounds>;
}

const diffLineIndexCache = new WeakMap<readonly UnifiedDiffLine[], DiffLineIndex>();

function getDiffLineIndex(lines: readonly UnifiedDiffLine[]): DiffLineIndex {
    const cached = diffLineIndexCache.get(lines);
    if (cached) return cached;

    const targets: Array<DiffLineTarget | null> = new Array(lines.length).fill(null);
    const hunkBounds = new Map<number, HunkTargetBounds>();
    let currentHunk = -1;

    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]!;
        if (line.kind === "hunk") {
            currentHunk += 1;
            continue;
        }
        const hunkIndex = currentHunk < 0 ? 0 : currentHunk;
        let target: DiffLineTarget | null = null;
        if (line.kind === "removed" && line.oldLineNumber !== null) {
            target = {
                diffLineIndex: i,
                hunkIndex,
                kind: "removed",
                side: "LEFT",
                line: line.oldLineNumber,
                oldLineNumber: line.oldLineNumber,
                newLineNumber: null,
            };
        } else if ((line.kind === "added" || line.kind === "context") && line.newLineNumber !== null) {
            target = {
                diffLineIndex: i,
                hunkIndex,
                kind: line.kind,
                side: "RIGHT",
                line: line.newLineNumber,
                oldLineNumber: line.oldLineNumber,
                newLineNumber: line.newLineNumber,
            };
        }
        if (!target) continue;
        targets[i] = target;
        const bounds = hunkBounds.get(hunkIndex);
        if (bounds) {
            bounds.last = target;
            bounds.targets.push(target);
        } else {
            hunkBounds.set(hunkIndex, { first: target, last: target, targets: [target] });
        }
    }

    const index: DiffLineIndex = { targets, hunkBounds };
    diffLineIndexCache.set(lines, index);
    return index;
}

export function diffLineTargetAt(
    lines: readonly UnifiedDiffLine[],
    diffLineIndex: number,
): DiffLineTarget | null {
    return getDiffLineIndex(lines).targets[diffLineIndex] ?? null;
}

function selectionBetween(
    filePath: string,
    anchor: DiffLineTarget,
    target: DiffLineTarget,
): DiffLineSelection {
    const [start, end] = anchor.diffLineIndex <= target.diffLineIndex
        ? [anchor, target]
        : [target, anchor];
    return {
        filePath,
        hunkIndex: anchor.hunkIndex,
        anchor,
        start,
        end,
    };
}

export function createDiffLineSelection(
    filePath: string,
    lines: readonly UnifiedDiffLine[],
    diffLineIndex: number,
): DiffLineSelection | null {
    const target = diffLineTargetAt(lines, diffLineIndex);
    return target ? selectionBetween(filePath, target, target) : null;
}

export function extendDiffLineSelection(
    current: DiffLineSelection,
    lines: readonly UnifiedDiffLine[],
    targetIndex: number,
): DiffLineSelection {
    const target = diffLineTargetAt(lines, targetIndex);
    if (!target) return current;
    if (target.hunkIndex !== current.hunkIndex) {
        return selectionBetween(current.filePath, target, target);
    }
    return selectionBetween(current.filePath, current.anchor, target);
}

export function clampDiffLineSelectionToHunk(
    current: DiffLineSelection,
    lines: readonly UnifiedDiffLine[],
    hoverIndex: number,
): DiffLineSelection {
    const index = getDiffLineIndex(lines);
    const direct = index.targets[hoverIndex] ?? null;
    if (direct && direct.hunkIndex === current.hunkIndex) {
        return selectionBetween(current.filePath, current.anchor, direct);
    }

    const bounds = index.hunkBounds.get(current.hunkIndex);
    if (!bounds) return current;
    if (hoverIndex <= bounds.first.diffLineIndex) {
        return selectionBetween(current.filePath, current.anchor, bounds.first);
    }
    if (hoverIndex >= bounds.last.diffLineIndex) {
        return selectionBetween(current.filePath, current.anchor, bounds.last);
    }

    let low = 0;
    let high = bounds.targets.length - 1;
    while (low < high) {
        const mid = (low + high) >> 1;
        if (bounds.targets[mid]!.diffLineIndex < hoverIndex) {
            low = mid + 1;
        } else {
            high = mid;
        }
    }
    const right = bounds.targets[low]!;
    const left = bounds.targets[low - 1];
    const closest = left && Math.abs(left.diffLineIndex - hoverIndex) <= Math.abs(right.diffLineIndex - hoverIndex)
        ? left
        : right;
    return selectionBetween(current.filePath, current.anchor, closest);
}

export function isDiffLineSelected(
    selection: DiffLineSelection | null | undefined,
    diffLineIndex: number,
    line: UnifiedDiffLine,
): boolean {
    if (!selection) return false;
    if (line.kind !== "added" && line.kind !== "removed" && line.kind !== "context") return false;
    return diffLineIndex >= selection.start.diffLineIndex && diffLineIndex <= selection.end.diffLineIndex;
}

export function isStageableSelection(selection: DiffLineSelection, lines: readonly UnifiedDiffLine[]): boolean {
    const { start, end } = selection;
    if (start.side !== end.side || start.hunkIndex !== end.hunkIndex || start.line > end.line) return false;
    for (let index = start.diffLineIndex; index <= end.diffLineIndex; index += 1) {
        const target = diffLineTargetAt(lines, index);
        if (target && (target.hunkIndex !== start.hunkIndex || target.side !== start.side)) return false;
    }
    return true;
}

export function formatDiffSelectionLabel(selection: DiffLineSelection): string {
    const { start, end } = selection;
    if (start.diffLineIndex === end.diffLineIndex) {
        return start.side === "LEFT" ? `Old line ${start.line}` : `Line ${start.line}`;
    }
    if (start.side === "LEFT" && end.side === "LEFT") {
        return `Old lines ${start.line}–${end.line}`;
    }
    if (start.side === "RIGHT" && end.side === "RIGHT") {
        return `Lines ${start.line}–${end.line}`;
    }
    const startLabel = start.side === "LEFT" ? `Old line ${start.line}` : `Line ${start.line}`;
    const endLabel = end.side === "LEFT" ? `old line ${end.line}` : `line ${end.line}`;
    return `${startLabel} – ${endLabel}`;
}
