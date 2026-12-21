const success = (value) => ({ ok: true, value });
const failure = (error) => ({ ok: false, error });
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isNonNegativeInteger = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isString = (value) => typeof value === "string";
export function parsePullRequestTarget(value) {
    if (typeof value !== "string" || value.length > 2048) {
        return failure("Provide a valid HTTPS pull request URL.");
    }
    let url;
    try {
        url = new URL(value);
    }
    catch {
        return failure("Provide a valid HTTPS pull request URL.");
    }
    const segments = url.pathname.split("/").filter(Boolean);
    const [owner, repository, pullSegment, numberSegment] = segments;
    if (url.protocol !== "https:"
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
        || !Number.isSafeInteger(Number(numberSegment))) {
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
function isReviewFile(value) {
    if (!isRecord(value))
        return false;
    return isString(value.path)
        && isString(value.changeType)
        && isNonNegativeInteger(value.additions)
        && isNonNegativeInteger(value.deletions)
        && isString(value.diffUrl);
}
function isChangeGroup(value) {
    if (!isRecord(value))
        return false;
    return isString(value.name)
        && isNonNegativeInteger(value.files)
        && isNonNegativeInteger(value.additions)
        && isNonNegativeInteger(value.deletions);
}
function isReviewPrompt(value) {
    if (!isRecord(value))
        return false;
    return isString(value.title) && isString(value.detail);
}
function isOneOf(value, values) {
    return typeof value === "string" && values.some((candidate) => candidate === value);
}
function isStringArray(value) {
    return Array.isArray(value) && value.every(isString);
}
function isReviewFinding(value) {
    if (!isRecord(value))
        return false;
    return isOneOf(value.severity, ["high", "medium", "low", "info"])
        && isString(value.title)
        && isString(value.explanation)
        && isString(value.filePath)
        && isString(value.evidence);
}
function isReviewImplication(value) {
    if (isString(value))
        return true;
    if (!isRecord(value) || !isString(value.text))
        return false;
    return (value.filePath === undefined || isString(value.filePath))
        && (value.evidence === undefined || isString(value.evidence));
}
function isReviewChange(value) {
    if (!isRecord(value))
        return false;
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
export function isReviewAnalysis(value) {
    if (!isRecord(value) || !isRecord(value.coverage))
        return false;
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
function isDiffFilePatch(value) {
    if (!isRecord(value))
        return false;
    return isString(value.path) && isString(value.patch);
}
export function isDiffContext(value) {
    if (!isRecord(value))
        return false;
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
export function isReviewBrief(value) {
    if (!isRecord(value))
        return false;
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
export function parseReviewBrief(value) {
    return isReviewBrief(value)
        ? success(value)
        : failure("Pull request data did not match the expected review brief format.");
}
export function parseReviewAnalysis(value) {
    return isReviewAnalysis(value)
        ? success(value)
        : failure("Copilot returned review analysis in an unexpected format.");
}
export function parseDiffContext(value) {
    return isDiffContext(value)
        ? success(value)
        : failure("The review service returned patch context in an unexpected format.");
}
