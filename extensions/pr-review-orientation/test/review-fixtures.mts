import { readdir, readFile, writeFile } from "node:fs/promises";
import type { ApiFilePatch } from "../github-repository.mjs";
import { parseReviewBrief, type ReviewBrief } from "../review-contract.mjs";

/**
 * A recorded pull request: the review brief and the per-file patches GitHub returned, plus (optionally) the raw,
 * unvalidated JSON a model returned for the analysis prompt built from them.
 */
export interface ReviewFixture {
    readonly name: string;
    readonly review: ReviewBrief;
    readonly files: readonly ApiFilePatch[];
    readonly rawAnalysis: unknown;
}

const fixturesDirectory = new URL("./fixtures/", import.meta.url);
const fixtureName = /^[\w.-]+$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

function fixtureUrl(name: string): URL {
    if (!fixtureName.test(name)) throw new Error(`"${name}" is not a valid fixture name.`);
    return new URL(`${name}.json`, fixturesDirectory);
}

export async function listFixtureNames(): Promise<string[]> {
    const entries = await readdir(fixturesDirectory);
    return entries.filter((entry) => entry.endsWith(".json")).map((entry) => entry.slice(0, -5)).sort();
}

export async function loadFixture(name: string): Promise<ReviewFixture> {
    let source: string;
    try {
        source = await readFile(fixtureUrl(name), "utf8");
    } catch {
        const available = (await listFixtureNames()).join(", ") || "none";
        throw new Error(`Fixture "${name}" was not found. Available fixtures: ${available}.`);
    }

    const parsed: unknown = JSON.parse(source);
    if (!isRecord(parsed) || !Array.isArray(parsed.files)) {
        throw new Error(`Fixture "${name}" must contain "review" and "files".`);
    }
    const review = parseReviewBrief(parsed.review);
    if (!review.ok) throw new Error(`Fixture "${name}": ${review.error}`);

    const files = parsed.files.map((file: unknown): ApiFilePatch => {
        if (!isRecord(file) || typeof file.filename !== "string") {
            throw new Error(`Fixture "${name}" has a file entry without a filename.`);
        }
        return { filename: file.filename, patch: typeof file.patch === "string" ? file.patch : undefined };
    });

    return { name, review: review.value, files, rawAnalysis: parsed.rawAnalysis ?? null };
}

export async function saveFixture(fixture: ReviewFixture): Promise<URL> {
    const url = fixtureUrl(fixture.name);
    const { review, files, rawAnalysis } = fixture;
    await writeFile(url, `${JSON.stringify({ review, files, rawAnalysis }, null, 2)}\n`);
    return url;
}
