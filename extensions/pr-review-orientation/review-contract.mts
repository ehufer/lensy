export type Result<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string };

export interface PullRequestTarget {
    readonly url: string;
    readonly host: string;
    readonly owner: string;
    readonly repository: string;
    readonly number: number;
}

export interface ReviewFile {
    readonly path: string;
    readonly changeType: string;
    readonly additions: number;
    readonly deletions: number;
    readonly diffUrl: string;
}

export interface ChangeGroup {
    readonly name: string;
    readonly files: number;
    readonly additions: number;
    readonly deletions: number;
}

export interface ReviewPrompt {
    readonly title: string;
    readonly detail: string;
}

export type ReviewPriority = "high" | "medium" | "low";
export type FindingSeverity = "high" | "medium" | "low" | "info";
export type ReviewEffort = "low" | "moderate" | "high";

export interface ReviewFinding {
    readonly severity: FindingSeverity;
    readonly title: string;
    readonly explanation: string;
    readonly filePath: string;
    readonly evidence: string;
}

export interface ReviewLineImplication {
    readonly text: string;
    readonly filePath?: string;
    readonly evidence?: string;
}

export type ReviewImplication = string | ReviewLineImplication;

export interface ReviewChange {
    readonly id: string;
    readonly priority: ReviewPriority;
    readonly title: string;
    readonly summary: string;
    readonly filePaths: readonly string[];
    readonly implications: readonly ReviewImplication[];
    readonly findings: readonly ReviewFinding[];
}

export interface ReviewAnalysisCoverage {
    readonly includedFiles: number;
    readonly totalFiles: number;
    readonly omittedFiles: number;
    readonly truncated: boolean;
    readonly note: string | null;
}

export interface ReviewAnalysis {
    readonly summary: string;
    readonly reviewEffort: ReviewEffort;
    readonly reviewEffortRationale: string;
    readonly changes: readonly ReviewChange[];
    readonly coverage: ReviewAnalysisCoverage;
    readonly verificationNote: string | null;
}

export interface ReviewBrief {
    readonly title: string;
    readonly number: number;
    readonly url: string;
    readonly stateLabel: string;
    readonly author: string;
    readonly baseRefName: string;
    readonly headRefName: string;
    readonly headRefOid?: string;
    readonly description: string;
    readonly additions: number;
    readonly deletions: number;
    readonly changedFiles: number;
    readonly files: readonly ReviewFile[];
    readonly changeMap: readonly ChangeGroup[];
    readonly heuristicReviewPrompts: readonly ReviewPrompt[];
}

export interface DiffFilePatch {
    readonly path: string;
    readonly patch: string;
}

export interface DiffContext {
    readonly pullRequestUrl: string;
    readonly selectedFile: string | undefined;
    readonly patch: string;
    readonly filePatches: readonly DiffFilePatch[];
    readonly includedFiles: number;
    readonly totalFiles: number;
    readonly omittedFiles: number;
    readonly truncated: boolean;
    readonly note: string | null;
    readonly patchId?: string;
}

const success = <T,>(value: T): Result<T> => ({ ok: true, value });
const failure = <T = never,>(error: string): Result<T> => ({ ok: false, error });

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const isNonNegativeInteger = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isString = (value: unknown): value is string => typeof value === "string";

export function parsePullRequestTarget(value: unknown): Result<PullRequestTarget> {
    if (typeof value !== "string" || value.length > 2048) {
        return failure("Provide a valid HTTPS pull request URL.");
    }

    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return failure("Provide a valid HTTPS pull request URL.");
    }

    const segments = url.pathname.split("/").filter(Boolean);
    const [owner, repository, pullSegment, numberSegment] = segments;
    if (
        url.protocol !== "https:"
        || url.username
        || url.password
        || url.search
        || url.hash
        || segments.length !== 4
        || !owner
        || !repository
        || !/^[\w.-]+$/.test(owner)
        || !/^[\w.-]+$/.test(repository)
        || pullSegment !== "pull"
        || !numberSegment
        || !/^\d+$/.test(numberSegment)
        || !Number.isSafeInteger(Number(numberSegment))
    ) {
        return failure("Use a canonical HTTPS pull request URL (https://host/owner/repo/pull/number).");
    }

    return success({
        url: `${url.origin}/${segments.join("/")}`,
        host: url.hostname,
        owner,
        repository,
        number: Number(numberSegment),
    });
}

function isReviewFile(value: unknown): value is ReviewFile {
    if (!isRecord(value)) return false;
    return isString(value.path)
        && isString(value.changeType)
        && isNonNegativeInteger(value.additions)
        && isNonNegativeInteger(value.deletions)
        && isString(value.diffUrl);
}

function isChangeGroup(value: unknown): value is ChangeGroup {
    if (!isRecord(value)) return false;
    return isString(value.name)
        && isNonNegativeInteger(value.files)
        && isNonNegativeInteger(value.additions)
        && isNonNegativeInteger(value.deletions);
}

function isReviewPrompt(value: unknown): value is ReviewPrompt {
    if (!isRecord(value)) return false;
    return isString(value.title) && isString(value.detail);
}

function isOneOf<T extends string>(value: unknown, values: readonly T[]): value is T {
    return typeof value === "string" && values.some((candidate) => candidate === value);
}

function isStringArray(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.every(isString);
}

function isReviewFinding(value: unknown): value is ReviewFinding {
    if (!isRecord(value)) return false;
    return isOneOf(value.severity, ["high", "medium", "low", "info"])
        && isString(value.title)
        && isString(value.explanation)
        && isString(value.filePath)
        && isString(value.evidence);
}

function isReviewImplication(value: unknown): value is ReviewImplication {
    if (isString(value)) return true;
    if (!isRecord(value) || !isString(value.text)) return false;
    return (value.filePath === undefined || isString(value.filePath))
        && (value.evidence === undefined || isString(value.evidence));
}

function isReviewChange(value: unknown): value is ReviewChange {
    if (!isRecord(value)) return false;
    return isString(value.id)
        && isOneOf(value.priority, ["high", "medium", "low"])
        && isString(value.title)
        && isString(value.summary)
        && isStringArray(value.filePaths)
        && Array.isArray(value.implications)
        && value.implications.every(isReviewImplication)
        && Array.isArray(value.findings)
        && value.findings.every(isReviewFinding);
}

export function isReviewAnalysis(value: unknown): value is ReviewAnalysis {
    if (!isRecord(value) || !isRecord(value.coverage)) return false;
    const coverage = value.coverage;
    return isString(value.summary)
        && Array.isArray(value.changes)
        && value.changes.every(isReviewChange)
        && isNonNegativeInteger(coverage.includedFiles)
        && isNonNegativeInteger(coverage.totalFiles)
        && isNonNegativeInteger(coverage.omittedFiles)
        && typeof coverage.truncated === "boolean"
        && (coverage.note === null || isString(coverage.note))
        && (value.verificationNote === null || isString(value.verificationNote));
}

function isDiffFilePatch(value: unknown): value is DiffFilePatch {
    if (!isRecord(value)) return false;
    return isString(value.path) && isString(value.patch);
}

export function isDiffContext(value: unknown): value is DiffContext {
    if (!isRecord(value)) return false;
    return isString(value.pullRequestUrl)
        && (value.selectedFile === undefined || isString(value.selectedFile))
        && isString(value.patch)
        && Array.isArray(value.filePatches)
        && value.filePatches.every(isDiffFilePatch)
        && isNonNegativeInteger(value.includedFiles)
        && isNonNegativeInteger(value.totalFiles)
        && isNonNegativeInteger(value.omittedFiles)
        && typeof value.truncated === "boolean"
        && (value.note === null || isString(value.note))
        && (value.patchId === undefined || (isString(value.patchId) && value.patchId.length > 0));
}

export function isReviewBrief(value: unknown): value is ReviewBrief {
    if (!isRecord(value)) return false;
    return isString(value.title)
        && isNonNegativeInteger(value.number)
        && isString(value.url)
        && isString(value.stateLabel)
        && isString(value.author)
        && isString(value.baseRefName)
        && isString(value.headRefName)
        && (value.headRefOid === undefined || isString(value.headRefOid))
        && isString(value.description)
        && isNonNegativeInteger(value.additions)
        && isNonNegativeInteger(value.deletions)
        && isNonNegativeInteger(value.changedFiles)
        && Array.isArray(value.files)
        && value.files.every(isReviewFile)
        && Array.isArray(value.changeMap)
        && value.changeMap.every(isChangeGroup)
        && Array.isArray(value.heuristicReviewPrompts)
        && value.heuristicReviewPrompts.every(isReviewPrompt);
}

export function parseReviewBrief(value: unknown): Result<ReviewBrief> {
    return isReviewBrief(value)
        ? success(value)
        : failure("Pull request data did not match the expected review brief format.");
}

export function parseReviewAnalysis(value: unknown): Result<ReviewAnalysis> {
    return isReviewAnalysis(value)
        ? success(value)
        : failure("Copilot returned review analysis in an unexpected format.");
}

export function parseDiffContext(value: unknown): Result<DiffContext> {
    return isDiffContext(value)
        ? success(value)
        : failure("The review service returned patch context in an unexpected format.");
}
