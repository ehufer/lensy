import { createHash } from "node:crypto";
import {
    parsePullRequestTarget,
    type Result,
    type ReviewBrief,
    type ReviewFile,
    type ReviewPrompt,
} from "./review-contract.mjs";

const success = <T,>(value: T): Result<T> => ({ ok: true, value });
const failure = <T = never,>(error: string): Result<T> => ({ ok: false, error });

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

const isNonNegativeInteger = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isString = (value: unknown): value is string => typeof value === "string";

function parseCount(value: unknown, fallback: number): number {
    return isNonNegativeInteger(value) ? value : fallback;
}

function heuristicReviewPrompts(files: readonly ReviewFile[], additions: number, deletions: number): readonly ReviewPrompt[] {
    const paths = files.map(({ path }) => path.toLowerCase());
    const cues: ReviewPrompt[] = [];

    if (paths.some((path) => /(^|\/)(auth|authorization|authentication|permissions?|access-control|rbac)(\/|\.|$)/i.test(path))) {
        cues.push({
            title: "Access control or authentication paths changed",
            detail: "Inspect authorization boundaries, denied-access cases, and any changes to identity assumptions.",
        });
    }
    if (paths.some((path) => /(^|\/)(migrations?|schema)(\/|$)|(^|\/)[^/]*(migration|schema)[^/]*\.(sql|prisma)$/i.test(path))) {
        cues.push({
            title: "Database schema or migration paths changed",
            detail: "Check compatibility with existing data, rollout order, and rollback behavior.",
        });
    }
    if (paths.some((path) => /(^|\/)\.github\/workflows\/|(^|\/)(ci|deploy|deployment|infrastructure|infra)(\/|$)|(^|\/)dockerfile(\.|$)|(^|\/)docker-compose[^/]*$/i.test(path))) {
        cues.push({
            title: "CI, deployment, or infrastructure paths changed",
            detail: "Review the effect on build, release, deployment, and environment assumptions.",
        });
    }
    if (paths.some((path) => /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|go\.mod|go\.sum|cargo\.toml|cargo\.lock|pyproject\.toml|requirements[^/]*\.txt|poetry\.lock|pom\.xml|build\.gradle(?:\.kts)?|composer\.(json|lock))$/i.test(path))) {
        cues.push({
            title: "Dependency manifests or lockfiles changed",
            detail: "Check dependency additions and version changes for compatibility and expected source.",
        });
    }
    if (files.length > 0 && !paths.some((path) => /(^|\/)(__tests__|tests?|spec)(\/|$)|\.(test|spec)\.[^/]+$/i.test(path))) {
        cues.push({
            title: "No test/spec paths appear in the changed files",
            detail: "Check whether focused coverage is appropriate for the behavior being changed.",
        });
    }
    if (files.length >= 30 || additions + deletions >= 1000) {
        cues.push({
            title: "Large change set",
            detail: "Consider reviewing by subsystem and confirming the full scope against the pull request description.",
        });
    }

    return cues;
}

export function buildReviewBrief(input: unknown): Result<ReviewBrief> {
    if (!isRecord(input) || !Array.isArray(input.files)) {
        return failure("GitHub CLI returned pull request data in an unexpected format.");
    }

    const target = parsePullRequestTarget(input.url);
    if (!target.ok) return target;

    if (!isNonNegativeInteger(input.number) || input.number === 0) {
        return failure("GitHub CLI returned an invalid pull request number.");
    }

    const files: ReviewFile[] = [];
    for (const rawFile of input.files) {
        if (!isRecord(rawFile) || !isString(rawFile.path) || rawFile.path.length === 0) {
            return failure("GitHub CLI returned a changed file without a path.");
        }
        const path = rawFile.path;
        const anchor = createHashHex(path);
        files.push({
            path,
            changeType: isString(rawFile.changeType) ? rawFile.changeType : "CHANGED",
            additions: parseCount(rawFile.additions, 0),
            deletions: parseCount(rawFile.deletions, 0),
            diffUrl: `${target.value.url}/files#diff-${anchor}`,
        });
    }

    files.sort((left, right) => left.path.localeCompare(right.path));
    const changeGroups = new Map<string, { files: number; additions: number; deletions: number }>();
    for (const file of files) {
        const directory = file.path.includes("/") ? file.path.split("/")[0] ?? "Root" : "Root";
        const group = changeGroups.get(directory) ?? { files: 0, additions: 0, deletions: 0 };
        group.files += 1;
        group.additions += file.additions;
        group.deletions += file.deletions;
        changeGroups.set(directory, group);
    }

    const additions = parseCount(input.additions, 0);
    const deletions = parseCount(input.deletions, 0);
    const author = isRecord(input.author)
        ? input.author.login ?? input.author.name
        : input.author;
    const number = input.number;
    const title = isString(input.title) && input.title.trim().length > 0
        ? input.title.trim()
        : `Pull request #${number}`;
    const state = isString(input.state) ? input.state : "UNKNOWN";
    const changedFiles = parseCount(input.changedFiles, files.length);
    const model: ReviewBrief = {
        title,
        number,
        url: target.value.url,
        stateLabel: input.isDraft === true ? `${state} · Draft` : state,
        author: isString(author) && author.length > 0 ? author : "Unknown author",
        baseRefName: isString(input.baseRefName) ? input.baseRefName : "unknown",
        headRefName: isString(input.headRefName) ? input.headRefName : "unknown",
        ...(isString(input.headRefOid) ? { headRefOid: input.headRefOid } : {}),
        description: isString(input.body) ? input.body.trim() : "",
        additions,
        deletions,
        changedFiles: changedFiles || files.length,
        files,
        changeMap: [...changeGroups].map(([name, group]) => ({ name, ...group })).sort((left, right) =>
            (right.additions + right.deletions) - (left.additions + left.deletions)
            || left.name.localeCompare(right.name)),
        heuristicReviewPrompts: heuristicReviewPrompts(files, additions, deletions),
    };

    return success(model);
}

function createHashHex(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}
