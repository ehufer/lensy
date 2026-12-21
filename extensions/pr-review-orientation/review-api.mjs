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
    async function stageComment(filePath, body, startIndex, endIndex, patchId) {
        try {
            const token = typeof document === "undefined"
                ? "" : document.querySelector('meta[name="review-token"]')?.content ?? "";
            const response = await fetchPort("/api/stage-comment", {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-Review-Token": token },
                body: JSON.stringify({ filePath, body, startIndex, endIndex, ...(patchId ? { patchId } : {}) }),
            });
            const payload = await response.json();
            if (!response.ok || !isRecord(payload) || payload.staged !== true) {
                return { ok: false, error: isRecord(payload) && typeof payload.error === "string"
                        ? payload.error : "GitHub did not confirm staging. Check GitHub before retrying." };
            }
            return { ok: true, value: undefined };
        }
        catch {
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
