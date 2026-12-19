import type { Result, ReviewBrief } from "./review-contract.mjs";

export interface ReviewApi {
    load(): Promise<Result<ReviewBrief>>;
    refresh(): Promise<Result<ReviewBrief>>;
}

export type ReviewViewState =
    | { readonly kind: "loading" }
    | { readonly kind: "error"; readonly message: string }
    | {
        readonly kind: "ready";
        readonly review: ReviewBrief;
        readonly refreshing: boolean;
        readonly refreshError: string | null;
    };

type ReviewViewEvent =
    | { readonly type: "load-start" }
    | { readonly type: "load-success"; readonly review: ReviewBrief }
    | { readonly type: "load-error"; readonly message: string }
    | { readonly type: "refresh-start" }
    | { readonly type: "refresh-success"; readonly review: ReviewBrief }
    | { readonly type: "refresh-error"; readonly message: string };

export interface ReviewViewModel {
    getState(): ReviewViewState;
    subscribe(listener: (state: ReviewViewState) => void): () => void;
    load(): Promise<void>;
    refresh(): Promise<void>;
}

export function reduceReviewViewState(state: ReviewViewState, event: ReviewViewEvent): ReviewViewState {
    switch (event.type) {
        case "load-start":
            return { kind: "loading" };
        case "load-success":
            return { kind: "ready", review: event.review, refreshing: false, refreshError: null };
        case "load-error":
            return { kind: "error", message: event.message };
        case "refresh-start":
            return state.kind === "ready"
                ? { ...state, refreshing: true, refreshError: null }
                : { kind: "loading" };
        case "refresh-success":
            return { kind: "ready", review: event.review, refreshing: false, refreshError: null };
        case "refresh-error":
            return state.kind === "ready"
                ? { ...state, refreshing: false, refreshError: event.message }
                : { kind: "error", message: event.message };
    }
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : "The review request failed unexpectedly.";
}

export function createReviewViewModel(api: ReviewApi): ReviewViewModel {
    let state: ReviewViewState = { kind: "loading" };
    let requestVersion = 0;
    const listeners = new Set<(state: ReviewViewState) => void>();

    const dispatch = (event: ReviewViewEvent): void => {
        state = reduceReviewViewState(state, event);
        for (const listener of listeners) listener(state);
    };

    const subscribe = (listener: (nextState: ReviewViewState) => void): (() => void) => {
        listeners.add(listener);
        listener(state);
        return () => {
            listeners.delete(listener);
        };
    };

    const load = async (): Promise<void> => {
        const requestId = ++requestVersion;
        dispatch({ type: "load-start" });
        try {
            const result = await api.load();
            if (requestId !== requestVersion) return;
            dispatch(result.ok
                ? { type: "load-success", review: result.value }
                : { type: "load-error", message: result.error });
        } catch (error) {
            if (requestId === requestVersion) dispatch({ type: "load-error", message: errorMessage(error) });
        }
    };

    const refresh = async (): Promise<void> => {
        const requestId = ++requestVersion;
        dispatch({ type: "refresh-start" });
        try {
            const result = await api.refresh();
            if (requestId !== requestVersion) return;
            dispatch(result.ok
                ? { type: "refresh-success", review: result.value }
                : { type: "refresh-error", message: result.error });
        } catch (error) {
            if (requestId === requestVersion) dispatch({ type: "refresh-error", message: errorMessage(error) });
        }
    };

    return {
        getState: () => state,
        subscribe,
        load,
        refresh,
    };
}
