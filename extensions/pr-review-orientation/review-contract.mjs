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
function isReviewCue(value) {
    if (!isRecord(value))
        return false;
    return isString(value.title) && isString(value.detail);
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
export function parseReviewBrief(value) {
    return isReviewBrief(value)
        ? success(value)
        : failure("Pull request data did not match the expected review brief format.");
}
