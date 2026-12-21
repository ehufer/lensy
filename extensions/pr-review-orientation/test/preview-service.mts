import { buildDiffContext } from "../github-repository.mjs";
import { parseEvidenceGroundedAnalysis } from "../review-analysis.mjs";
import type { ReviewFixture } from "./review-fixtures.mjs";

export const previewStates = ["ready", "analyzing", "analysis-error", "diff-error", "load-error", "stage-error"] as const;
export type PreviewState = typeof previewStates[number];

export interface PreviewResponse {
    readonly status: number;
    readonly body: unknown;
}

export type PreviewService = (method: string, url: URL) => Promise<PreviewResponse | undefined>;

/**
 * Answers the canvas page's API requests from a fixture instead of GitHub and Copilot. The recorded model response
 * goes through the same evidence validation as a live one, so the page shows what a reviewer would actually see.
 */
export function createPreviewService(fixture: ReviewFixture, state: PreviewState = "ready"): PreviewService {
    const { review, files, rawAnalysis } = fixture;

    return async (method, url) => {
        const route = `${method} ${url.pathname}`;

        if (route === "GET /api/review" || route === "POST /api/refresh") {
            return state === "load-error"
                ? { status: 503, body: { error: "Preview: pull request data is not available." } }
                : { status: 200, body: { review } };
        }

        if (route === "GET /api/diff") {
            const filePath = url.searchParams.get("filePath");
            if (!filePath) return { status: 400, body: { error: "Provide a changed file path." } };
            if (state === "diff-error") {
                return { status: 404, body: { error: "Preview: the patch could not be loaded." } };
            }
            const diff = buildDiffContext(review, filePath, files);
            return diff.ok
                ? { status: 200, body: { diff: { ...diff.value, patchId: `preview-${filePath}` } } }
                : { status: 404, body: { error: diff.error } };
        }

        if (route === "POST /api/analyze") {
            if (state === "analyzing") return new Promise<never>(() => {});
            if (state === "analysis-error") {
                return { status: 503, body: { error: "Preview: Copilot did not finish the analysis within 5 minutes. Large pull requests can take longer; retry the analysis." } };
            }
            if (rawAnalysis === null) {
                return {
                    status: 503,
                    body: { error: `Fixture "${fixture.name}" has no recorded analysis. Add one as "rawAnalysis".` },
                };
            }
            const diff = buildDiffContext(review, undefined, files);
            if (!diff.ok) return { status: 503, body: { error: diff.error } };
            const analysis = parseEvidenceGroundedAnalysis(rawAnalysis, diff.value);
            return analysis.ok
                ? { status: 200, body: { analysis: analysis.value } }
                : { status: 503, body: { error: analysis.error } };
        }

        if (route === "POST /api/stage-comment") {
            return state === "stage-error"
                ? { status: 503, body: { error: "Preview: staging failed. Check GitHub before retrying." } }
                : { status: 200, body: { staged: true } };
        }

        return undefined;
    };
}
