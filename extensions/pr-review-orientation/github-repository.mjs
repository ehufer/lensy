import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { buildReviewBrief, } from "./review-model.mjs";
import { parsePullRequestTarget, } from "./review-contract.mjs";
const execFileAsync = promisify(execFile);
const viewFields = [
    "title",
    "number",
    "url",
    "state",
    "isDraft",
    "author",
    "baseRefName",
    "headRefName",
    "headRefOid",
    "body",
    "additions",
    "deletions",
    "changedFiles",
    "files",
].join(",");
const maxPatchCharacters = 40_000;
const success = (value) => ({ ok: true, value });
const failure = (error) => ({ ok: false, error });
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
function commandError(error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        return "GitHub CLI (gh) was not found. Install and authenticate gh, then refresh.";
    }
    const stderr = isRecord(error) && typeof error.stderr === "string" ? error.stderr.trim() : "";
    const message = error instanceof Error ? error.message : "Unknown command failure.";
    return `GitHub CLI request failed: ${(stderr || message).slice(0, 1200)}`;
}
async function runGh(args, workingDirectory, maxBuffer, timeout) {
    try {
        const { stdout } = await execFileAsync("gh", [...args], {
            cwd: workingDirectory,
            encoding: "utf8",
            maxBuffer,
            timeout,
        });
        return success(stdout);
    }
    catch (error) {
        return failure(commandError(error));
    }
}
function parseJson(output, context) {
    try {
        const parsed = JSON.parse(output);
        return success(parsed);
    }
    catch {
        return failure(`GitHub CLI returned invalid JSON while ${context}.`);
    }
}
function selectTarget(url) {
    if (url === undefined)
        return success(undefined);
    const target = parsePullRequestTarget(url);
    return target.ok ? success(target.value) : target;
}
function parseApiPatches(value) {
    if (!Array.isArray(value))
        return failure("GitHub API returned pull request files in an unexpected format.");
    const pages = value.every(Array.isArray) ? value.flat() : value;
    const patches = [];
    for (const rawFile of pages) {
        if (!isRecord(rawFile) || typeof rawFile.filename !== "string") {
            return failure("GitHub API returned a file entry without a filename.");
        }
        patches.push({
            filename: rawFile.filename,
            patch: typeof rawFile.patch === "string" ? rawFile.patch : undefined,
        });
    }
    return success(patches);
}
export function buildDiffContext(review, filePath, files) {
    const selected = filePath === undefined ? files : files.filter((file) => file.filename === filePath);
    if (filePath !== undefined && selected.length === 0) {
        return failure(`"${filePath}" is not a changed file in this pull request.`);
    }
    let remaining = maxPatchCharacters;
    let truncated = false;
    const chunks = [];
    const filePatches = [];
    let includedFiles = 0;
    let omittedFiles = 0;
    for (const file of selected) {
        if (file.patch === undefined) {
            omittedFiles += 1;
            continue;
        }
        const header = `diff -- ${file.filename}\n`;
        const section = `${header}${file.patch}\n`;
        if (remaining === 0) {
            truncated = true;
            break;
        }
        if (section.length > remaining) {
            const availablePatchCharacters = Math.max(0, remaining - header.length);
            if (availablePatchCharacters > 0) {
                const patch = file.patch.slice(0, availablePatchCharacters);
                chunks.push(`${header}${patch}`);
                filePatches.push({ path: file.filename, patch });
                includedFiles += 1;
            }
            truncated = true;
            break;
        }
        chunks.push(section);
        filePatches.push({ path: file.filename, patch: file.patch });
        includedFiles += 1;
        remaining -= section.length;
    }
    const omittedTotal = omittedFiles + (truncated ? selected.length - includedFiles - omittedFiles : 0);
    const note = truncated
        ? `Patch output was capped at ${maxPatchCharacters.toLocaleString("en-US")} characters.`
        : omittedTotal > 0
            ? "GitHub did not provide text patches for every selected file; binary or oversized files may be omitted."
            : chunks.length === 0
                ? "GitHub did not provide text patches for the selected file set."
                : null;
    return success({
        pullRequestUrl: review.url,
        selectedFile: filePath,
        patch: chunks.join(""),
        filePatches,
        includedFiles,
        totalFiles: selected.length,
        omittedFiles: omittedTotal,
        truncated,
        note,
    });
}
export function createGitHubRepository(workingDirectory) {
    async function loadReview(pullRequestUrl) {
        const target = selectTarget(pullRequestUrl);
        if (!target.ok)
            return target;
        const args = ["pr", "view"];
        if (target.value)
            args.push(target.value.url);
        args.push("--json", viewFields);
        const output = await runGh(args, workingDirectory, 4 * 1024 * 1024, 15_000);
        if (!output.ok)
            return output;
        const parsed = parseJson(output.value, "loading pull request details");
        if (!parsed.ok)
            return parsed;
        return buildReviewBrief(parsed.value);
    }
    async function loadFilePatches(review) {
        const target = parsePullRequestTarget(review.url);
        if (!target.ok)
            return target;
        const endpoint = `repos/${target.value.owner}/${target.value.repository}/pulls/${target.value.number}/files?per_page=100`;
        const output = await runGh(["api", "--hostname", target.value.host, "--paginate", "--slurp", endpoint], workingDirectory, 16 * 1024 * 1024, 30_000);
        if (!output.ok)
            return output;
        const parsed = parseJson(output.value, "loading pull request patches");
        if (!parsed.ok)
            return parsed;
        return parseApiPatches(parsed.value);
    }
    async function loadDiff(review, filePath) {
        const patches = await loadFilePatches(review);
        if (!patches.ok)
            return patches;
        return buildDiffContext(review, filePath, patches.value);
    }
    return { loadReview, loadFilePatches, loadDiff };
}
