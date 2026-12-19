import { parseReviewBrief } from "./review-contract.mjs";
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
function messageFromError(value) {
    return value instanceof Error ? value.message : "The request failed unexpectedly.";
}
export function createReviewApi(fetchPort = (input, init) => fetch(input, init)) {
    async function request(path, method) {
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
    return {
        load: () => request("/api/review", "GET"),
        refresh: () => request("/api/refresh", "POST"),
    };
}
