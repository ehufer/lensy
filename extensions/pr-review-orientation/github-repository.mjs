import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { classifyChangedFiles } from "./changed-files.mjs";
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
    "body",
    "additions",
    "deletions",
    "changedFiles",
    "files",
].join(",");
const maxPatchCharacters = 40_000;
// Below this, a file's share is too small to show the reviewer anything useful.
const minSectionCharacters = 1_000;
// A shortened patch smaller than this is a sliver that tells the model nothing; leave the file out instead.
const minShortenedPatchCharacters = 200;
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
function plural(count, noun) {
    return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
/**
 * Splits `budget` so every candidate gets an equal share and smaller sections give what they do not need to the
 * larger ones. One large file therefore cannot crowd out the rest of the pull request.
 */
function fairShares(candidates, budget) {
    const shares = new Map();
    const bySize = [...candidates].sort((left, right) => sectionLength(left) - sectionLength(right));
    let remaining = budget;
    bySize.forEach((candidate, index) => {
        const share = Math.min(sectionLength(candidate), Math.floor(remaining / (bySize.length - index)));
        shares.set(candidate, share);
        remaining -= share;
    });
    return shares;
}
const sectionLength = (candidate) => candidate.header.length + candidate.patch.length + 1;
/** Shortens a patch to `limit` characters, ending on a whole line when one fits. */
function shortenPatch(patch, limit) {
    const slice = patch.slice(0, limit);
    const lastNewline = slice.lastIndexOf("\n");
    return lastNewline > 0 ? slice.slice(0, lastNewline) : slice;
}
export function buildDiffContext(review, filePath, files) {
    const selected = filePath === undefined ? files : files.filter((file) => file.filename === filePath);
    if (filePath !== undefined && selected.length === 0) {
        return failure(`"${filePath}" is not a changed file in this pull request.`);
    }
    // A single requested file is always returned as-is; the whole-PR set skips generated outputs and spends the
    // budget on source files before supporting files.
    const classifications = filePath === undefined
        ? classifyChangedFiles(selected.map(({ filename }) => filename))
        : selected.map(({ filename }) => ({ path: filename, role: "source" }));
    const generatedOutputs = [];
    const candidates = [];
    let missingPatches = 0;
    selected.forEach((file, order) => {
        const classification = classifications[order];
        if (classification?.role === "generated-output" && classification.sourcePath) {
            generatedOutputs.push({ path: file.filename, sourcePath: classification.sourcePath });
            return;
        }
        if (file.patch === undefined) {
            missingPatches += 1;
            return;
        }
        candidates.push({
            order,
            filename: file.filename,
            patch: file.patch,
            header: `diff -- ${file.filename}\n`,
            tier: classification?.role === "supporting" ? 1 : 0,
        });
    });
    const prioritized = [...candidates].sort((left, right) => left.tier - right.tier || left.order - right.order);
    const admitted = prioritized.slice(0, Math.floor(maxPatchCharacters / minSectionCharacters));
    let droppedFiles = prioritized.length - admitted.length;
    let shortenedFiles = 0;
    let remaining = maxPatchCharacters;
    const sections = [];
    for (const tier of [0, 1]) {
        const tierCandidates = admitted.filter((candidate) => candidate.tier === tier);
        const shares = fairShares(tierCandidates, remaining);
        for (const candidate of tierCandidates) {
            const share = shares.get(candidate) ?? 0;
            if (share >= sectionLength(candidate)) {
                sections.push({
                    order: candidate.order,
                    text: `${candidate.header}${candidate.patch}\n`,
                    filePatch: { path: candidate.filename, patch: candidate.patch },
                });
                remaining -= sectionLength(candidate);
                continue;
            }
            const patch = shortenPatch(candidate.patch, share - candidate.header.length - 1);
            if (patch.length < Math.min(minShortenedPatchCharacters, candidate.patch.length)) {
                droppedFiles += 1;
                continue;
            }
            sections.push({
                order: candidate.order,
                text: `${candidate.header}${patch}\n`,
                filePatch: { path: candidate.filename, patch, truncated: true },
            });
            shortenedFiles += 1;
            remaining -= candidate.header.length + patch.length + 1;
        }
    }
    sections.sort((left, right) => left.order - right.order);
    const truncated = shortenedFiles > 0 || droppedFiles > 0;
    const notes = [];
    if (generatedOutputs.length > 0) {
        notes.push(`Skipped ${plural(generatedOutputs.length, "generated file")} built from sources in this pull request; the sources were analyzed instead.`);
    }
    if (truncated) {
        const detail = [
            shortenedFiles > 0 ? `${plural(shortenedFiles, "file")} shortened` : "",
            droppedFiles > 0 ? `${plural(droppedFiles, "file")} left out` : "",
        ].filter(Boolean).join(", ");
        notes.push(`Patch output was capped at ${maxPatchCharacters.toLocaleString("en-US")} characters (${detail}).`);
    }
    if (missingPatches > 0) {
        notes.push(sections.length === 0 && !truncated
            ? "GitHub did not provide text patches for the selected file set."
            : "GitHub did not provide text patches for every selected file; binary or oversized files may be omitted.");
    }
    if (sections.length === 0 && notes.length === 0) {
        notes.push("GitHub did not provide text patches for the selected file set.");
    }
    return success({
        pullRequestUrl: review.url,
        selectedFile: filePath,
        patch: sections.map(({ text }) => text).join(""),
        filePatches: sections.map(({ filePatch }) => filePatch),
        includedFiles: sections.length,
        totalFiles: selected.length,
        omittedFiles: missingPatches + droppedFiles,
        generatedOutputs,
        truncated,
        note: notes.length > 0 ? notes.join(" ") : null,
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
