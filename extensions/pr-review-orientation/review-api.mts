import {
    parseDiffContext,
    parseReviewAnalysis,
    parseReviewBrief,
    type DiffContext,
    type Result,
    type ReviewAnalysis,
    type ReviewBrief,
} from "./review-contract.mjs";
import type { ReviewApi } from "./review-view-model.mjs";

type FetchPort = (input: string, init?: RequestInit) => Promise<Response>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

function messageFromError(value: unknown): string {
    return value instanceof Error ? value.message : "The request failed unexpectedly.";
}

export function createReviewApi(fetchPort: FetchPort = (input, init) => fetch(input, init)): ReviewApi {
    async function requestReview(path: string, method: "GET" | "POST"): Promise<Result<ReviewBrief>> {
        try {
            const response = await fetchPort(path, { method, headers: { Accept: "application/json" } });
            const payload: unknown = await response.json();
            if (!response.ok) {
                const message = isRecord(payload) && typeof payload.error === "string"
                    ? payload.error
                    : `Review request failed with status ${response.status}.`;
                return { ok: false, error: message };
            }
            if (!isRecord(payload) || !("review" in payload)) {
                return { ok: false, error: "The review service returned an unexpected response." };
            }
            return parseReviewBrief(payload.review);
        } catch (error) {
            return { ok: false, error: messageFromError(error) };
        }
    }

    async function analyze(): Promise<Result<ReviewAnalysis>> {
        try {
            const response = await fetchPort("/api/analyze", {
                method: "POST",
                headers: { Accept: "application/json" },
            });
            const payload: unknown = await response.json();
            if (!response.ok) {
                const message = isRecord(payload) && typeof payload.error === "string"
                    ? payload.error
                    : `Review analysis failed with status ${response.status}.`;
                return { ok: false, error: message };
            }
            if (!isRecord(payload) || !("analysis" in payload)) {
                return { ok: false, error: "The analysis service returned an unexpected response." };
            }
            return parseReviewAnalysis(payload.analysis);
        } catch (error) {
            return { ok: false, error: messageFromError(error) };
        }
    }

    async function loadDiff(filePath: string): Promise<Result<DiffContext>> {
        try {
            const query = new URLSearchParams({ filePath });
            const response = await fetchPort(`/api/diff?${query.toString()}`, {
                method: "GET",
                headers: { Accept: "application/json" },
            });
            const payload: unknown = await response.json();
            if (!response.ok) {
                const message = isRecord(payload) && typeof payload.error === "string"
                    ? payload.error
                    : `Patch request failed with status ${response.status}.`;
                return { ok: false, error: message };
            }
            if (!isRecord(payload) || !("diff" in payload)) {
                return { ok: false, error: "The patch service returned an unexpected response." };
            }
            return parseDiffContext(payload.diff);
        } catch (error) {
            return { ok: false, error: messageFromError(error) };
        }
    }

    async function stageComment(
        filePath: string,
        body: string,
        startIndex: number,
        endIndex: number,
        patchId?: string,
    ): Promise<Result<void>> {
        try {
            const token = typeof document === "undefined"
                ? "" : document.querySelector<HTMLMetaElement>('meta[name="review-token"]')?.content ?? "";
            const response = await fetchPort("/api/stage-comment", {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-Review-Token": token },
                body: JSON.stringify({ filePath, body, startIndex, endIndex, ...(patchId ? { patchId } : {}) }),
            });
            const payload: unknown = await response.json();
            if (!response.ok || !isRecord(payload) || payload.staged !== true) {
                return { ok: false, error: isRecord(payload) && typeof payload.error === "string"
                    ? payload.error : "GitHub did not confirm staging. Check GitHub before retrying." };
            }
            return { ok: true, value: undefined };
        } catch {
            return { ok: false, error: "The result is unknown. Check the pending review on GitHub before retrying." };
        }
    }

    return {
        load: () => requestReview("/api/review", "GET"),
        refresh: () => requestReview("/api/refresh", "POST"),
        analyze,
        loadDiff,
        stageComment,
    };
}
