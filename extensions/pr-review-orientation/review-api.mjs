import { parseDiffContext, parseReviewAnalysis, parseReviewBrief, } from "./review-contract.mjs";
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
function messageFromError(value) {
    return value instanceof Error ? value.message : "The request failed unexpectedly.";
}
export function createReviewApi(fetchPort = (input, init) => fetch(input, init)) {
    async function requestReview(path, method) {
        try {
            const response = await fetchPort(path, { method, headers: { Accept: "application/json" } });
            const payload = await response.json();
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
        }
        catch (error) {
            return { ok: false, error: messageFromError(error) };
        }
    }
    async function analyze() {
        try {
            const response = await fetchPort("/api/analyze", {
                method: "POST",
                headers: { Accept: "application/json" },
            });
            const payload = await response.json();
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
        }
        catch (error) {
            return { ok: false, error: messageFromError(error) };
        }
    }
    async function loadDiff(filePath) {
        try {
            const query = new URLSearchParams({ filePath });
            const response = await fetchPort(`/api/diff?${query.toString()}`, {
                method: "GET",
                headers: { Accept: "application/json" },
            });
            const payload = await response.json();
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
        }
        catch (error) {
            return { ok: false, error: messageFromError(error) };
        }
    }
    return {
        load: () => requestReview("/api/review", "GET"),
        refresh: () => requestReview("/api/refresh", "POST"),
        analyze,
        loadDiff,
    };
}
