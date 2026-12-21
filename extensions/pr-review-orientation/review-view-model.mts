import type { DiffContext, Result, ReviewAnalysis, ReviewBrief } from "./review-contract.mjs";
import {
    clampDiffLineSelectionToHunk,
    createDiffLineSelection,
    isStageableSelection,
    parseUnifiedDiff,
    type DiffLineSelection,
    type UnifiedDiffLine,
} from "./review-diff.mjs";

export interface ReviewApi {
    load(): Promise<Result<ReviewBrief>>;
    refresh(): Promise<Result<ReviewBrief>>;
    analyze(): Promise<Result<ReviewAnalysis>>;
    loadDiff(filePath: string): Promise<Result<DiffContext>>;
    stageComment?(
        filePath: string,
        body: string,
        startIndex: number,
        endIndex: number,
        patchId?: string,
    ): Promise<Result<void>>;
}

export interface ReviewSnippet {
    readonly path: string;
    readonly generatedOutputPath?: string;
}

export function reviewSnippetsForFiles(filePaths: readonly string[]): ReviewSnippet[] {
    const availablePaths = new Set(filePaths);
    const seenPaths = new Set<string>();
    const snippets: ReviewSnippet[] = [];

    for (const filePath of filePaths) {
        if (seenPaths.has(filePath)) continue;

        if (filePath.endsWith(".mjs")) {
            const sourcePath = `${filePath.slice(0, -4)}.mts`;
            if (availablePaths.has(sourcePath)) {
                snippets.push({ path: sourcePath, generatedOutputPath: filePath });
                seenPaths.add(sourcePath);
                seenPaths.add(filePath);
                continue;
            }
        }

        if (filePath.endsWith(".mts")) {
            const generatedOutputPath = `${filePath.slice(0, -4)}.mjs`;
            if (availablePaths.has(generatedOutputPath)) {
                snippets.push({ path: filePath, generatedOutputPath });
                seenPaths.add(filePath);
                seenPaths.add(generatedOutputPath);
                continue;
            }
        }

        snippets.push({ path: filePath });
        seenPaths.add(filePath);
    }

    return snippets;
}

export interface ReviewStep {
    readonly changeId: string;
    readonly changeIndex: number;
    readonly snippetIndex: number;
    readonly snippetCount: number;
    readonly snippet: ReviewSnippet | null;
}

export function reviewStepsForAnalysis(analysis: ReviewAnalysis): ReviewStep[] {
    const steps: ReviewStep[] = [];

    analysis.changes.forEach((change, changeIndex) => {
        const snippets = reviewSnippetsForFiles(change.filePaths);
        if (snippets.length === 0) {
            steps.push({
                changeId: change.id,
                changeIndex,
                snippetIndex: 0,
                snippetCount: 0,
                snippet: null,
            });
            return;
        }

        snippets.forEach((snippet, snippetIndex) => {
            steps.push({
                changeId: change.id,
                changeIndex,
                snippetIndex,
                snippetCount: snippets.length,
                snippet,
            });
        });
    });

    return steps;
}

export type AnalysisStatus = "idle" | "analyzing" | "error";

export interface StagedComment {
    readonly id: string;
    readonly filePath: string;
    readonly selection: DiffLineSelection;
    readonly body: string;
}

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
        readonly currentSnippetIndex: number;
        readonly diffContexts: Readonly<Record<string, DiffContext>>;
        readonly loadingDiffPaths: readonly string[];
        readonly diffErrors: Readonly<Record<string, string>>;
        readonly commentSelections: Readonly<Record<string, DiffLineSelection>>;
        readonly commentDrafts: Readonly<Record<string, string>>;
        readonly stagedComments: readonly StagedComment[];
        readonly commentStatus: { readonly filePath: string; readonly kind: "staging" | "error"; readonly message: string } | null;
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
    | { readonly type: "review-step-selected"; readonly index: number }
    | { readonly type: "diff-load-start"; readonly filePath: string }
    | { readonly type: "diff-load-success"; readonly filePath: string; readonly diff: DiffContext }
    | { readonly type: "diff-load-error"; readonly filePath: string; readonly message: string }
    | { readonly type: "comment-selection-set"; readonly filePath: string; readonly selection: DiffLineSelection }
    | { readonly type: "comment-selection-cleared"; readonly filePath: string }
    | { readonly type: "comment-cancelled"; readonly filePath: string }
    | { readonly type: "comment-draft-updated"; readonly filePath: string; readonly text: string }
    | { readonly type: "comment-staged"; readonly comment: StagedComment }
    | { readonly type: "comment-status"; readonly status: Extract<ReviewViewState, { kind: "ready" }>["commentStatus"] };

export interface ReviewViewModel {
    getState(): ReviewViewState;
    subscribe(listener: (state: ReviewViewState) => void): () => void;
    load(): Promise<void>;
    refresh(): Promise<void>;
    analyze(): Promise<void>;
    previousReviewStep(): void;
    nextReviewStep(): void;
    selectChange(changeId: string): void;
    retrySnippet(): void;
    setCommentSelection(filePath: string, selection: DiffLineSelection): void;
    selectCommentLine(filePath: string, lines: readonly UnifiedDiffLine[], diffLineIndex: number): void;
    extendCommentSelection(filePath: string, lines: readonly UnifiedDiffLine[], diffLineIndex: number): void;
    clearCommentSelection(filePath: string): void;
    cancelComment(filePath: string): void;
    setCommentDraft(filePath: string, text: string): void;
    stageComment(filePath: string): Promise<void>;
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
                currentSnippetIndex: 0,
                diffContexts: {},
                loadingDiffPaths: [],
                diffErrors: {},
                commentSelections: {},
                commentDrafts: {},
                stagedComments: [],
                commentStatus: null,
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
                currentSnippetIndex: 0,
                diffContexts: {},
                loadingDiffPaths: [],
                diffErrors: {},
                commentSelections: {},
                commentDrafts: state.kind === "ready" && state.review.url === event.review.url ? state.commentDrafts : {},
                stagedComments: [],
                commentStatus: null,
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
                currentSnippetIndex: 0,
                diffContexts: {},
                loadingDiffPaths: [],
                diffErrors: {},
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
                    ? { ...ready, currentChangeId: event.changeId, currentSnippetIndex: 0 }
                    : ready);
        case "review-step-selected":
            return analysisState(state, (ready) => {
                if (!ready.analysis || !Number.isInteger(event.index)) return ready;
                const step = reviewStepsForAnalysis(ready.analysis)[event.index];
                return step
                    ? { ...ready, currentChangeId: step.changeId, currentSnippetIndex: step.snippetIndex }
                    : ready;
            });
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
        case "comment-selection-set":
            return analysisState(state, (ready) => {
                const previous = ready.commentSelections[event.filePath];
                const switchedTarget = Boolean(
                    previous
                    && (previous.anchor.diffLineIndex !== event.selection.anchor.diffLineIndex
                        || previous.hunkIndex !== event.selection.hunkIndex),
                );
                return {
                    ...ready,
                    commentSelections: { ...ready.commentSelections, [event.filePath]: event.selection },
                    commentDrafts: switchedTarget
                        ? Object.fromEntries(
                            Object.entries(ready.commentDrafts).filter(([path]) => path !== event.filePath),
                        )
                        : ready.commentDrafts,
                    commentStatus: ready.commentStatus?.kind === "staging" ? ready.commentStatus : null,
                };
            });
        case "comment-selection-cleared":
            return analysisState(state, (ready) => {
                if (!(event.filePath in ready.commentSelections)) return ready;
                return {
                    ...ready,
                    commentSelections: Object.fromEntries(
                        Object.entries(ready.commentSelections).filter(([path]) => path !== event.filePath),
                    ),
                };
            });
        case "comment-cancelled":
            return analysisState(state, (ready) => {
                const nextStatus = ready.commentStatus?.kind === "staging" ? ready.commentStatus : null;
                if (!(event.filePath in ready.commentSelections)
                    && !(event.filePath in ready.commentDrafts)
                    && ready.commentStatus === nextStatus) {
                    return ready;
                }
                return {
                    ...ready,
                    commentSelections: Object.fromEntries(
                        Object.entries(ready.commentSelections).filter(([path]) => path !== event.filePath),
                    ),
                    commentDrafts: Object.fromEntries(
                        Object.entries(ready.commentDrafts).filter(([path]) => path !== event.filePath),
                    ),
                    commentStatus: nextStatus,
                };
            });
        case "comment-draft-updated":
            return analysisState(state, (ready) => {
                const nextStatus = ready.commentStatus?.kind === "staging" ? ready.commentStatus : null;
                if (event.text.length === 0) {
                    if (!(event.filePath in ready.commentDrafts) && ready.commentStatus === nextStatus) return ready;
                    return {
                        ...ready,
                        commentDrafts: Object.fromEntries(
                            Object.entries(ready.commentDrafts).filter(([path]) => path !== event.filePath),
                        ),
                        commentStatus: nextStatus,
                    };
                }
                if (ready.commentDrafts[event.filePath] === event.text && ready.commentStatus === nextStatus) return ready;
                return {
                    ...ready,
                    commentDrafts: { ...ready.commentDrafts, [event.filePath]: event.text },
                    commentStatus: nextStatus,
                };
            });
        case "comment-staged":
            return analysisState(state, (ready) => {
                const activeSelection = ready.commentSelections[event.comment.filePath];
                const activeDraft = ready.commentDrafts[event.comment.filePath] ?? "";
                const unchanged = Boolean(
                    activeSelection
                    && activeSelection.start.diffLineIndex === event.comment.selection.start.diffLineIndex
                    && activeSelection.end.diffLineIndex === event.comment.selection.end.diffLineIndex
                    && activeDraft === event.comment.body,
                );
                return {
                    ...ready,
                    stagedComments: [...ready.stagedComments, event.comment],
                    commentSelections: unchanged
                        ? Object.fromEntries(
                            Object.entries(ready.commentSelections).filter(([path]) => path !== event.comment.filePath),
                        )
                        : ready.commentSelections,
                    commentDrafts: unchanged
                        ? Object.fromEntries(
                            Object.entries(ready.commentDrafts).filter(([path]) => path !== event.comment.filePath),
                        )
                        : ready.commentDrafts,
                    commentStatus: null,
                };
            });
        case "comment-status":
            return analysisState(state, (ready) => ({ ...ready, commentStatus: event.status }));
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
    let stagedCommentCounter = 0;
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
        if (state.kind === "ready" && state.commentStatus?.kind === "staging") return;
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
            if (result.ok) loadCurrentSnippet();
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

    const loadCurrentSnippet = (): void => {
        if (state.kind !== "ready" || !state.analysis) return;
        const { analysis, currentChangeId, currentSnippetIndex } = state;
        const currentChange = analysis.changes.find(({ id }) => id === currentChangeId);
        const filePath = currentChange
            ? reviewSnippetsForFiles(currentChange.filePaths)[currentSnippetIndex]?.path
            : undefined;
        if (filePath) void loadDiff(filePath);
    };

    const navigateReviewStep = (offset: -1 | 1): void => {
        if (state.kind !== "ready" || !state.analysis) return;
        const { analysis, currentChangeId, currentSnippetIndex } = state;
        const steps = reviewStepsForAnalysis(analysis);
        const currentIndex = steps.findIndex((step) =>
            step.changeId === currentChangeId && step.snippetIndex === currentSnippetIndex);
        const nextIndex = currentIndex + offset;
        if (currentIndex < 0 || nextIndex < 0 || nextIndex >= steps.length) return;
        dispatch({ type: "review-step-selected", index: nextIndex });
        loadCurrentSnippet();
    };

    const selectChange = (changeId: string): void => {
        if (state.kind !== "ready" || !state.analysis?.changes.some(({ id }) => id === changeId)) return;
        dispatch({ type: "change-selected", changeId });
        loadCurrentSnippet();
    };

    const setCommentSelection = (filePath: string, selection: DiffLineSelection): void => {
        if (state.kind !== "ready") return;
        dispatch({ type: "comment-selection-set", filePath, selection });
    };

    const selectCommentLine = (
        filePath: string,
        lines: readonly UnifiedDiffLine[],
        diffLineIndex: number,
    ): void => {
        if (state.kind !== "ready") return;
        const selection = createDiffLineSelection(filePath, lines, diffLineIndex);
        if (selection) dispatch({ type: "comment-selection-set", filePath, selection });
    };

    const extendCommentSelection = (
        filePath: string,
        lines: readonly UnifiedDiffLine[],
        diffLineIndex: number,
    ): void => {
        if (state.kind !== "ready") return;
        const existing = state.commentSelections[filePath];
        const next = existing
            ? clampDiffLineSelectionToHunk(existing, lines, diffLineIndex)
            : createDiffLineSelection(filePath, lines, diffLineIndex);
        if (next) dispatch({ type: "comment-selection-set", filePath, selection: next });
    };

    const clearCommentSelection = (filePath: string): void => {
        if (state.kind !== "ready") return;
        dispatch({ type: "comment-selection-cleared", filePath });
    };

    const cancelComment = (filePath: string): void => {
        if (state.kind !== "ready") return;
        if (state.commentStatus?.kind === "staging" && state.commentStatus.filePath === filePath) return;
        dispatch({ type: "comment-cancelled", filePath });
    };

    const setCommentDraft = (filePath: string, text: string): void => {
        if (state.kind !== "ready") return;
        dispatch({ type: "comment-draft-updated", filePath, text });
    };

    const stageComment = async (filePath: string): Promise<void> => {
        if (state.kind !== "ready" || state.refreshing || state.commentStatus?.kind === "staging") return;
        const selection = state.commentSelections[filePath];
        const body = state.commentDrafts[filePath] ?? "";
        const diff = state.diffContexts[filePath];
        const patch = diff?.filePatches.find((file) => file.path === filePath)?.patch;
        if (diff?.truncated) {
            dispatch({ type: "comment-status", status: { filePath, kind: "error", message: "Patch is truncated — comment directly on GitHub instead." } });
            return;
        }
        if (!selection || !patch || !body.trim() || !isStageableSelection(selection, parseUnifiedDiff(patch))) {
            dispatch({ type: "comment-status", status: { filePath, kind: "error", message: "Write a comment and select a same-side range within one hunk." } });
            return;
        }
        if (!api.stageComment) {
            dispatch({ type: "comment-status", status: { filePath, kind: "error", message: "Staging is unavailable." } });
            return;
        }
        const stageReviewVersion = reviewVersion;
        dispatch({ type: "comment-status", status: { filePath, kind: "staging", message: "Staging in your GitHub pending review…" } });
        try {
            const result = await api.stageComment(filePath, body, selection.start.diffLineIndex, selection.end.diffLineIndex, diff?.patchId);
            if (stageReviewVersion !== reviewVersion) return;
            if (result.ok) {
                dispatch({
                    type: "comment-staged",
                    comment: {
                        id: `${filePath}:${++stagedCommentCounter}`,
                        filePath,
                        selection,
                        body,
                    },
                });
            } else {
                dispatch({ type: "comment-status", status: { filePath, kind: "error", message: result.error } });
            }
        } catch {
            if (stageReviewVersion !== reviewVersion) return;
            dispatch({ type: "comment-status", status: { filePath, kind: "error", message: "The result is unknown. Check GitHub before retrying." } });
        }
    };

    return {
        getState: () => state,
        subscribe,
        load,
        refresh,
        analyze,
        previousReviewStep: () => navigateReviewStep(-1),
        nextReviewStep: () => navigateReviewStep(1),
        selectChange,
        retrySnippet: loadCurrentSnippet,
        setCommentSelection,
        selectCommentLine,
        extendCommentSelection,
        clearCommentSelection,
        cancelComment,
        setCommentDraft,
        stageComment,
    };
}
