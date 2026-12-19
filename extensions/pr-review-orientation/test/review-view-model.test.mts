import assert from "node:assert/strict";
import test from "node:test";
import { buildReviewBrief } from "../review-model.mjs";
import type { Result, ReviewBrief } from "../review-contract.mjs";
import {
    createReviewViewModel,
    reduceReviewViewState,
    type ReviewApi,
    type ReviewViewState,
} from "../review-view-model.mjs";

function makeReview(title: string): ReviewBrief {
    const result = buildReviewBrief({
        title,
        number: 4,
        url: "https://github.com/acme/lensy/pull/4",
        state: "OPEN",
        files: [],
    });
    if (!result.ok) throw new Error(result.error);
    return result.value;
}

test("keeps the existing model visible when refresh fails", () => {
    const review = makeReview("Current title");
    const ready: ReviewViewState = {
        kind: "ready",
        review,
        refreshing: false,
        refreshError: null,
    };
    const refreshing = reduceReviewViewState(ready, { type: "refresh-start" });
    const failed = reduceReviewViewState(refreshing, {
        type: "refresh-error",
        message: "Network unavailable.",
    });

    assert.equal(failed.kind, "ready");
    if (failed.kind !== "ready") return;
    assert.equal(failed.review.title, "Current title");
    assert.equal(failed.refreshError, "Network unavailable.");
});

test("ignores an older response after a newer view-model request", async () => {
    let resolveLoad: ((result: Result<ReviewBrief>) => void) | undefined;
    let resolveRefresh: ((result: Result<ReviewBrief>) => void) | undefined;
    const api: ReviewApi = {
        load: () => new Promise((resolve) => { resolveLoad = resolve; }),
        refresh: () => new Promise((resolve) => { resolveRefresh = resolve; }),
    };
    const viewModel = createReviewViewModel(api);
    const loadTask = viewModel.load();
    const refreshTask = viewModel.refresh();

    const latest = makeReview("Fresh response");
    resolveRefresh?.({ ok: true, value: latest });
    await refreshTask;
    resolveLoad?.({ ok: true, value: makeReview("Stale response") });
    await loadTask;

    const state = viewModel.getState();
    assert.equal(state.kind, "ready");
    if (state.kind !== "ready") return;
    assert.equal(state.review.title, "Fresh response");
});
