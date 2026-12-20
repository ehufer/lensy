import type { DiffContext, Result, ReviewAnalysis, ReviewBrief } from "./review-contract.mjs";

export interface ReviewApi {
    load(): Promise<Result<ReviewBrief>>;
    refresh(): Promise<Result<ReviewBrief>>;
    analyze(): Promise<Result<ReviewAnalysis>>;
    loadDiff(filePath: string): Promise<Result<DiffContext>>;
}

export type AnalysisStatus = "idle" | "analyzing" | "error";

export type ReviewViewState =
    | { readonly kind: "loading" }
    | { readonly kind: "error"; readonly message: string }
    | {
        readonly kind: "ready";
        readonly review: ReviewBrief;
        readonly refreshing: boolean;
        readonly refreshError: string | null;
        readonly analysis: ReviewAnalysis | null;
        readonly analysisStatus: AnalysisStatus;
        readonly analysisError: string | null;
        readonly currentChangeId: string | null;
        readonly diffContexts: Readonly<Record<string, DiffContext>>;
        readonly loadingDiffPaths: readonly string[];
        readonly diffErrors: Readonly<Record<string, string>>;
        readonly expandedFilePaths: readonly string[];
    };

type ReviewViewEvent =
    | { readonly type: "load-start" }
    | { readonly type: "load-success"; readonly review: ReviewBrief }
    | { readonly type: "load-error"; readonly message: string }
    | { readonly type: "refresh-start" }
    | { readonly type: "refresh-success"; readonly review: ReviewBrief }
    | { readonly type: "refresh-error"; readonly message: string }
    | { readonly type: "analysis-start" }
    | { readonly type: "analysis-success"; readonly analysis: ReviewAnalysis }
    | { readonly type: "analysis-error"; readonly message: string }
    | { readonly type: "change-selected"; readonly changeId: string }
    | { readonly type: "diff-load-start"; readonly filePath: string }
    | { readonly type: "diff-load-success"; readonly filePath: string; readonly diff: DiffContext }
    | { readonly type: "diff-load-error"; readonly filePath: string; readonly message: string }
    | { readonly type: "patch-context-toggled"; readonly filePath: string };

export interface ReviewViewModel {
    getState(): ReviewViewState;
    subscribe(listener: (state: ReviewViewState) => void): () => void;
    load(): Promise<void>;
    refresh(): Promise<void>;
    analyze(): Promise<void>;
    previousChange(): void;
    nextChange(): void;
    selectChange(changeId: string): void;
    togglePatchContext(filePath: string): void;
}

export function reduceReviewViewState(state: ReviewViewState, event: ReviewViewEvent): ReviewViewState {
    switch (event.type) {
        case "load-start":
            return { kind: "loading" };
        case "load-success":
            return {
                kind: "ready",
                review: event.review,
                refreshing: false,
                refreshError: null,
                analysis: null,
                analysisStatus: "idle",
                analysisError: null,
                currentChangeId: null,
                diffContexts: {},
                loadingDiffPaths: [],
                diffErrors: {},
                expandedFilePaths: [],
            };
        case "load-error":
            return { kind: "error", message: event.message };
        case "refresh-start":
            return state.kind === "ready"
                ? { ...state, refreshing: true, refreshError: null }
                : { kind: "loading" };
        case "refresh-success":
            return {
                kind: "ready",
                review: event.review,
                refreshing: false,
                refreshError: null,
                analysis: null,
                analysisStatus: "idle",
                analysisError: null,
                currentChangeId: null,
                diffContexts: {},
                loadingDiffPaths: [],
                diffErrors: {},
                expandedFilePaths: [],
            };
        case "refresh-error":
            return state.kind === "ready"
                ? { ...state, refreshing: false, refreshError: event.message }
                : { kind: "error", message: event.message };
        case "analysis-start":
            return analysisState(state, (ready) => ({
                ...ready,
                analysisStatus: "analyzing",
                analysisError: null,
            }));
        case "analysis-success": {
            if (state.kind !== "ready") return state;
            const previousIndex = changeIndex(state.analysis, state.currentChangeId);
            const exactMatch = event.analysis.changes.find(({ id }) => id === state.currentChangeId);
            const fallbackIndex = Math.min(Math.max(previousIndex, 0), event.analysis.changes.length - 1);
            const fallback = event.analysis.changes[fallbackIndex];
            return {
                ...state,
                analysis: event.analysis,
                analysisStatus: "idle",
                analysisError: null,
                currentChangeId: exactMatch?.id ?? fallback?.id ?? null,
                diffContexts: {},
                loadingDiffPaths: [],
                diffErrors: {},
                expandedFilePaths: [],
            };
        }
        case "analysis-error":
            return analysisState(state, (ready) => ({
                ...ready,
                analysisStatus: "error",
                analysisError: event.message,
            }));
        case "change-selected":
            return analysisState(state, (ready) =>
                ready.analysis?.changes.some(({ id }) => id === event.changeId)
                    ? { ...ready, currentChangeId: event.changeId }
                    : ready);
        case "diff-load-start":
            return analysisState(state, (ready) => ({
                ...ready,
                loadingDiffPaths: ready.loadingDiffPaths.includes(event.filePath)
                    ? ready.loadingDiffPaths
                    : [...ready.loadingDiffPaths, event.filePath],
                diffErrors: Object.fromEntries(
                    Object.entries(ready.diffErrors).filter(([path]) => path !== event.filePath),
                ),
            }));
        case "diff-load-success":
            return analysisState(state, (ready) => ({
                ...ready,
                loadingDiffPaths: ready.loadingDiffPaths.filter((path) => path !== event.filePath),
                diffContexts: { ...ready.diffContexts, [event.filePath]: event.diff },
            }));
        case "diff-load-error":
            return analysisState(state, (ready) => ({
                ...ready,
                loadingDiffPaths: ready.loadingDiffPaths.filter((path) => path !== event.filePath),
                diffErrors: { ...ready.diffErrors, [event.filePath]: event.message },
            }));
        case "patch-context-toggled":
            return analysisState(state, (ready) => ({
                ...ready,
                expandedFilePaths: ready.expandedFilePaths.includes(event.filePath)
                    ? ready.expandedFilePaths.filter((path) => path !== event.filePath)
                    : [...ready.expandedFilePaths, event.filePath],
            }));
    }
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : "The review request failed unexpectedly.";
}

function changeIndex(
    analysis: ReviewAnalysis | null,
    changeId: string | null,
): number {
    if (!analysis || !changeId) return -1;
    return analysis.changes.findIndex(({ id }) => id === changeId);
}

function analysisState(
    state: ReviewViewState,
    update: (ready: Extract<ReviewViewState, { kind: "ready" }>) => ReviewViewState,
): ReviewViewState {
    return state.kind === "ready" ? update(state) : state;
}

export function createReviewViewModel(api: ReviewApi): ReviewViewModel {
    let state: ReviewViewState = { kind: "loading" };
    let requestVersion = 0;
    let reviewVersion = 0;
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
            if (result.ok) reviewVersion += 1;
            dispatch(result.ok
                ? { type: "load-success", review: result.value }
                : { type: "load-error", message: result.error });
            if (result.ok) await analyze();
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
            if (result.ok) reviewVersion += 1;
            dispatch(result.ok
                ? { type: "refresh-success", review: result.value }
                : { type: "refresh-error", message: result.error });
            if (result.ok) await analyze();
        } catch (error) {
            if (requestId === requestVersion) dispatch({ type: "refresh-error", message: errorMessage(error) });
        }
    };

    const analyze = async (): Promise<void> => {
        const analysisRequestVersion = reviewVersion;
        dispatch({ type: "analysis-start" });
        try {
            const result = await api.analyze();
            if (analysisRequestVersion !== reviewVersion) return;
            dispatch(result.ok
                ? { type: "analysis-success", analysis: result.value }
                : { type: "analysis-error", message: result.error });
        } catch (error) {
            if (analysisRequestVersion === reviewVersion) {
                dispatch({ type: "analysis-error", message: errorMessage(error) });
            }
        }
    };

    const loadDiff = async (filePath: string): Promise<void> => {
        if (state.kind !== "ready") return;
        if (state.diffContexts[filePath] || state.loadingDiffPaths.includes(filePath)) return;
        const diffRequestVersion = reviewVersion;
        dispatch({ type: "diff-load-start", filePath });
        try {
            const result = await api.loadDiff(filePath);
            if (diffRequestVersion !== reviewVersion) return;
            dispatch(result.ok
                ? { type: "diff-load-success", filePath, diff: result.value }
                : { type: "diff-load-error", filePath, message: result.error });
        } catch (error) {
            if (diffRequestVersion === reviewVersion) {
                dispatch({ type: "diff-load-error", filePath, message: errorMessage(error) });
            }
        }
    };

    const navigateChange = (offset: -1 | 1): void => {
        if (state.kind !== "ready" || !state.analysis) return;
        const currentIndex = changeIndex(state.analysis, state.currentChangeId);
        const next = state.analysis.changes[currentIndex + offset];
        if (next) dispatch({ type: "change-selected", changeId: next.id });
    };

    const selectChange = (changeId: string): void => {
        dispatch({ type: "change-selected", changeId });
    };

    const togglePatchContext = (filePath: string): void => {
        if (state.kind !== "ready") return;
        const isExpanded = state.expandedFilePaths.includes(filePath);
        dispatch({ type: "patch-context-toggled", filePath });
        if (!isExpanded) void loadDiff(filePath);
    };

    return {
        getState: () => state,
        subscribe,
        load,
        refresh,
        analyze,
        previousChange: () => navigateChange(-1),
        nextChange: () => navigateChange(1),
        selectChange,
        togglePatchContext,
    };
}
