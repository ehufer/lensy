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

export interface ReviewCue {
    readonly title: string;
    readonly detail: string;
}

export interface ReviewBrief {
    readonly title: string;
    readonly number: number;
    readonly url: string;
    readonly stateLabel: string;
    readonly author: string;
    readonly baseRefName: string;
    readonly headRefName: string;
    readonly description: string;
    readonly additions: number;
    readonly deletions: number;
    readonly changedFiles: number;
    readonly files: readonly ReviewFile[];
    readonly changeMap: readonly ChangeGroup[];
    readonly reviewCues: readonly ReviewCue[];
}

export interface DiffContext {
    readonly pullRequestUrl: string;
    readonly selectedFile: string | undefined;
    readonly patch: string;
    readonly includedFiles: number;
    readonly totalFiles: number;
    readonly omittedFiles: number;
    readonly truncated: boolean;
    readonly note: string | null;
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

function isReviewCue(value: unknown): value is ReviewCue {
    if (!isRecord(value)) return false;
    return isString(value.title) && isString(value.detail);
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
        && isString(value.description)
        && isNonNegativeInteger(value.additions)
        && isNonNegativeInteger(value.deletions)
        && isNonNegativeInteger(value.changedFiles)
        && Array.isArray(value.files)
        && value.files.every(isReviewFile)
        && Array.isArray(value.changeMap)
        && value.changeMap.every(isChangeGroup)
        && Array.isArray(value.reviewCues)
        && value.reviewCues.every(isReviewCue);
}

export function parseReviewBrief(value: unknown): Result<ReviewBrief> {
    return isReviewBrief(value)
        ? success(value)
        : failure("Pull request data did not match the expected review brief format.");
}
