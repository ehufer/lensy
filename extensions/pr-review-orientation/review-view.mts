import type { ReviewBrief, ReviewCue, ReviewFile } from "./review-contract.mjs";
import type { ReviewViewModel, ReviewViewState } from "./review-view-model.mjs";

function element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function section(heading: string): HTMLElement {
    const node = element("section");
    node.append(element("h2", undefined, heading));
    return node;
}

function formatCount(value: number): string {
    return new Intl.NumberFormat().format(value);
}

function makeStat(label: string, value: string, color = ""): HTMLElement {
    const node = element("div", "stat");
    node.append(element("strong", color, value), element("span", "", label));
    return node;
}

function renderCues(cues: readonly ReviewCue[]): HTMLElement {
    const node = section("Review cues");
    node.append(element("p", "muted", "Path- and size-based prompts for human review, not findings of defects."));
    if (cues.length === 0) {
        node.append(element("p", "empty", "No path-based review cues flagged."));
        return node;
    }

    const list = element("ul", "cue-list");
    for (const cue of cues) {
        const item = element("li", "cue");
        item.append(element("strong", undefined, cue.title), element("span", undefined, cue.detail));
        list.append(item);
    }
    node.append(list);
    return node;
}

function renderChangeMap(review: ReviewBrief): HTMLElement {
    const node = section("Change map");
    if (review.changeMap.length === 0) {
        node.append(element("p", "empty", "No changed files were returned."));
        return node;
    }

    const grid = element("div", "change-map");
    for (const group of review.changeMap) {
        const card = element("div", "map-group");
        const fileCount = `${group.files} file${group.files === 1 ? "" : "s"}`;
        card.append(
            element("strong", undefined, group.name),
            element("div", "muted", fileCount),
            element("div", "file-stats"),
        );
        const counts = card.lastElementChild;
        if (counts) {
            counts.append(
                element("span", "added", `+${formatCount(group.additions)}`),
                element("span", "removed", `−${formatCount(group.deletions)}`),
            );
        }
        grid.append(card);
    }
    node.append(grid);
    return node;
}

function renderFiles(files: readonly ReviewFile[]): HTMLElement {
    const node = section("Changed files");
    if (files.length === 0) {
        node.append(element("p", "empty", "No changed files were returned."));
        return node;
    }

    const list = element("div", "file-list");
    for (const file of files) {
        const row = element("div", "file");
        const link = element("a", "", file.path);
        link.href = file.diffUrl;
        link.target = "_blank";
        link.rel = "noreferrer";
        const counts = element("span", "file-stats");
        counts.append(
            element("span", "muted", file.changeType),
            element("span", "added", `+${formatCount(file.additions)}`),
            element("span", "removed", `−${formatCount(file.deletions)}`),
        );
        row.append(link, counts);
        list.append(row);
    }
    node.append(list);
    return node;
}

function renderReview(review: ReviewBrief, refreshing: boolean, refreshError: string | null, refresh: () => void): HTMLElement {
    const root = element("main");
    const header = element("header");
    const heading = element("div");
    heading.append(
        element("div", "eyebrow", "PULL REQUEST REVIEW"),
        element("h1", undefined, review.title),
    );
    const meta = element("div", "meta");
    const pullRequestLink = element("a", "", `#${review.number}`);
    pullRequestLink.href = review.url;
    pullRequestLink.target = "_blank";
    pullRequestLink.rel = "noreferrer";
    meta.append(
        pullRequestLink,
        document.createTextNode(`${review.author} · ${review.stateLabel} · ${review.baseRefName} ← ${review.headRefName}`),
    );
    heading.append(meta);

    const refreshButton = element("button", "", refreshing ? "Refreshing…" : "Refresh");
    refreshButton.type = "button";
    refreshButton.disabled = refreshing;
    refreshButton.addEventListener("click", refresh);
    header.append(heading, refreshButton);
    root.append(header);

    const overview = section("At a glance");
    const stats = element("div", "stats");
    stats.append(
        makeStat("Files changed", formatCount(review.changedFiles)),
        makeStat("Additions", `+${formatCount(review.additions)}`, "added"),
        makeStat("Deletions", `−${formatCount(review.deletions)}`, "removed"),
    );
    overview.append(stats);
    root.append(overview);

    const description = section("Pull request description");
    description.append(element(
        "p",
        review.description ? "description" : "empty",
        review.description || "No description was provided.",
    ));
    root.append(description);

    root.append(renderCues(review.reviewCues), renderChangeMap(review), renderFiles(review.files));
    const diffSection = section("Diff analysis");
    diffSection.append(element(
        "p",
        "muted",
        "Ask Copilot to analyze a changed file or the full pull request diff when you want deeper context. Patch retrieval happens on demand.",
    ));
    root.append(diffSection);

    if (refreshError) root.append(element("p", "refresh-error", `Refresh failed: ${refreshError}`));
    return root;
}

function renderState(state: ReviewViewState, refresh: () => void): HTMLElement {
    if (state.kind === "ready") {
        return renderReview(state.review, state.refreshing, state.refreshError, refresh);
    }

    const root = element("main");
    root.append(
        element("div", "eyebrow", "PULL REQUEST REVIEW"),
        element("h1", undefined, state.kind === "loading" ? "Loading pull request…" : "Pull request unavailable"),
    );
    if (state.kind === "error") {
        root.append(element("div", "error", state.message));
        const refreshButton = element("button", "", "Retry");
        refreshButton.type = "button";
        refreshButton.addEventListener("click", refresh);
        root.append(refreshButton);
    }
    return root;
}

export function mountReviewView(root: HTMLElement, viewModel: ReviewViewModel): () => void {
    const unsubscribe = viewModel.subscribe((state) => {
        root.replaceChildren(renderState(state, () => {
            void viewModel.refresh();
        }));
    });
    void viewModel.load();
    return unsubscribe;
}
