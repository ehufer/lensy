import { parseReviewBrief, type Result, type ReviewBrief } from "./review-contract.mjs";
import type { ReviewApi } from "./review-view-model.mjs";

type FetchPort = (input: string, init?: RequestInit) => Promise<Response>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

function messageFromError(value: unknown): string {
    return value instanceof Error ? value.message : "The request failed unexpectedly.";
}

export function createReviewApi(fetchPort: FetchPort = (input, init) => fetch(input, init)): ReviewApi {
    async function request(path: string, method: "GET" | "POST"): Promise<Result<ReviewBrief>> {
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

    return {
        load: () => request("/api/review", "GET"),
        refresh: () => request("/api/refresh", "POST"),
    };
}
