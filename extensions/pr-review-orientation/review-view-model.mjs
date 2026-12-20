export function reviewSnippetsForFiles(filePaths) {
    const availablePaths = new Set(filePaths);
    const seenPaths = new Set();
    const snippets = [];
    for (const filePath of filePaths) {
        if (seenPaths.has(filePath))
            continue;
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
export function reduceReviewViewState(state, event) {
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
            if (state.kind !== "ready")
                return state;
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
            return analysisState(state, (ready) => ready.analysis?.changes.some(({ id }) => id === event.changeId)
                ? { ...ready, currentChangeId: event.changeId, currentSnippetIndex: 0 }
                : ready);
        case "snippet-selected":
            return analysisState(state, (ready) => {
                const currentChange = ready.analysis?.changes.find(({ id }) => id === ready.currentChangeId);
                return currentChange && Number.isInteger(event.index)
                    && event.index >= 0
                    && event.index < reviewSnippetsForFiles(currentChange.filePaths).length
                    ? { ...ready, currentSnippetIndex: event.index }
                    : ready;
            });
        case "diff-load-start":
            return analysisState(state, (ready) => ({
                ...ready,
                loadingDiffPaths: ready.loadingDiffPaths.includes(event.filePath)
                    ? ready.loadingDiffPaths
                    : [...ready.loadingDiffPaths, event.filePath],
                diffErrors: Object.fromEntries(Object.entries(ready.diffErrors).filter(([path]) => path !== event.filePath)),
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
    }
}
function errorMessage(error) {
    return error instanceof Error ? error.message : "The review request failed unexpectedly.";
}
function changeIndex(analysis, changeId) {
    if (!analysis || !changeId)
        return -1;
    return analysis.changes.findIndex(({ id }) => id === changeId);
}
function analysisState(state, update) {
    return state.kind === "ready" ? update(state) : state;
}
export function createReviewViewModel(api) {
    let state = { kind: "loading" };
    let requestVersion = 0;
    let reviewVersion = 0;
    const listeners = new Set();
    const dispatch = (event) => {
        state = reduceReviewViewState(state, event);
        for (const listener of listeners)
            listener(state);
    };
    const subscribe = (listener) => {
        listeners.add(listener);
        listener(state);
        return () => {
            listeners.delete(listener);
        };
    };
    const load = async () => {
        const requestId = ++requestVersion;
        dispatch({ type: "load-start" });
        try {
            const result = await api.load();
            if (requestId !== requestVersion)
                return;
            if (result.ok)
                reviewVersion += 1;
            dispatch(result.ok
                ? { type: "load-success", review: result.value }
                : { type: "load-error", message: result.error });
            if (result.ok)
                await analyze();
        }
        catch (error) {
            if (requestId === requestVersion)
                dispatch({ type: "load-error", message: errorMessage(error) });
        }
    };
    const refresh = async () => {
        const requestId = ++requestVersion;
        dispatch({ type: "refresh-start" });
        try {
            const result = await api.refresh();
            if (requestId !== requestVersion)
                return;
            if (result.ok)
                reviewVersion += 1;
            dispatch(result.ok
                ? { type: "refresh-success", review: result.value }
                : { type: "refresh-error", message: result.error });
            if (result.ok)
                await analyze();
        }
        catch (error) {
            if (requestId === requestVersion)
                dispatch({ type: "refresh-error", message: errorMessage(error) });
        }
    };
    const analyze = async () => {
        const analysisRequestVersion = reviewVersion;
        dispatch({ type: "analysis-start" });
        try {
            const result = await api.analyze();
            if (analysisRequestVersion !== reviewVersion)
                return;
            dispatch(result.ok
                ? { type: "analysis-success", analysis: result.value }
                : { type: "analysis-error", message: result.error });
            if (result.ok)
                loadCurrentSnippet();
        }
        catch (error) {
            if (analysisRequestVersion === reviewVersion) {
                dispatch({ type: "analysis-error", message: errorMessage(error) });
            }
        }
    };
    const loadDiff = async (filePath) => {
        if (state.kind !== "ready")
            return;
        if (state.diffContexts[filePath] || state.loadingDiffPaths.includes(filePath))
            return;
        const diffRequestVersion = reviewVersion;
        dispatch({ type: "diff-load-start", filePath });
        try {
            const result = await api.loadDiff(filePath);
            if (diffRequestVersion !== reviewVersion)
                return;
            dispatch(result.ok
                ? { type: "diff-load-success", filePath, diff: result.value }
                : { type: "diff-load-error", filePath, message: result.error });
        }
        catch (error) {
            if (diffRequestVersion === reviewVersion) {
                dispatch({ type: "diff-load-error", filePath, message: errorMessage(error) });
            }
        }
    };
    const loadCurrentSnippet = () => {
        if (state.kind !== "ready" || !state.analysis)
            return;
        const { analysis, currentChangeId, currentSnippetIndex } = state;
        const currentChange = analysis.changes.find(({ id }) => id === currentChangeId);
        const filePath = currentChange
            ? reviewSnippetsForFiles(currentChange.filePaths)[currentSnippetIndex]?.path
            : undefined;
        if (filePath)
            void loadDiff(filePath);
    };
    const navigateChange = (offset) => {
        if (state.kind !== "ready" || !state.analysis)
            return;
        const currentIndex = changeIndex(state.analysis, state.currentChangeId);
        const next = state.analysis.changes[currentIndex + offset];
        if (next) {
            dispatch({ type: "change-selected", changeId: next.id });
            loadCurrentSnippet();
        }
    };
    const selectChange = (changeId) => {
        if (state.kind !== "ready" || !state.analysis?.changes.some(({ id }) => id === changeId))
            return;
        dispatch({ type: "change-selected", changeId });
        loadCurrentSnippet();
    };
    const navigateSnippet = (offset) => {
        if (state.kind !== "ready" || !state.analysis)
            return;
        const { analysis, currentChangeId, currentSnippetIndex } = state;
        const currentChange = analysis.changes.find(({ id }) => id === currentChangeId);
        if (!currentChange)
            return;
        const nextIndex = currentSnippetIndex + offset;
        if (nextIndex < 0 || nextIndex >= reviewSnippetsForFiles(currentChange.filePaths).length)
            return;
        dispatch({ type: "snippet-selected", index: nextIndex });
        loadCurrentSnippet();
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
        previousSnippet: () => navigateSnippet(-1),
        nextSnippet: () => navigateSnippet(1),
        retrySnippet: loadCurrentSnippet,
    };
}
