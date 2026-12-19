export function reduceReviewViewState(state, event) {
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
function errorMessage(error) {
    return error instanceof Error ? error.message : "The review request failed unexpectedly.";
}
export function createReviewViewModel(api) {
    let state = { kind: "loading" };
    let requestVersion = 0;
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
            dispatch(result.ok
                ? { type: "load-success", review: result.value }
                : { type: "load-error", message: result.error });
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
            dispatch(result.ok
                ? { type: "refresh-success", review: result.value }
                : { type: "refresh-error", message: result.error });
        }
        catch (error) {
            if (requestId === requestVersion)
                dispatch({ type: "refresh-error", message: errorMessage(error) });
        }
    };
    return {
        getState: () => state,
        subscribe,
        load,
        refresh,
    };
}
