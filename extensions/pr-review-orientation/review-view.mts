import type { ReviewAnalysis, ReviewBrief, ReviewChange, ReviewFile, ReviewPrompt } from "./review-contract.mjs";
import {
    reviewStepsForAnalysis,
    type ReviewSnippet,
    type ReviewViewModel,
    type ReviewViewState,
} from "./review-view-model.mjs";
import { highlightDiffLines, parseUnifiedDiff } from "./review-diff.mjs";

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

function renderReviewPrompts(cues: readonly ReviewPrompt[]): HTMLElement {
    const details = element("details");
    const summary = element("summary", undefined, "Review prompts (heuristic only)");
    details.append(summary);
    details.append(element(
        "p",
        "muted analysis-note",
        "These prompts come from changed paths and overall size. They are not code findings and are not included in the Copilot evidence-backed findings.",
    ));
    if (cues.length === 0) {
        details.append(element("p", "empty", "No heuristic prompts were flagged."));
        return details;
    }

    const list = element("ul", "cue-list");
    for (const cue of cues) {
        const item = element("li", "cue");
        item.append(element("strong", undefined, cue.title), element("span", undefined, cue.detail));
        list.append(item);
    }
    details.append(list);
    return details;
}

function renderChangeMap(review: ReviewBrief): HTMLElement {
    const details = element("details");
    details.append(element("summary", undefined, "Directory change map"));
    if (review.changeMap.length === 0) {
        details.append(element("p", "empty", "No changed files were returned."));
        return details;
    }

    const grid = element("div", "change-map");
    for (const group of review.changeMap) {
        const card = element("div", "map-group");
        const counts = element("div", "file-stats");
        counts.append(
            element("span", "added", `+${formatCount(group.additions)}`),
            element("span", "removed", `−${formatCount(group.deletions)}`),
        );
        card.append(
            element("strong", undefined, group.name),
            element("div", "muted", `${group.files} file${group.files === 1 ? "" : "s"}`),
            counts,
        );
        grid.append(card);
    }
    details.append(grid);
    return details;
}

function fileLink(file: ReviewFile): HTMLAnchorElement {
    const link = element("a", "change-path", file.path);
    link.href = file.diffUrl;
    link.target = "_blank";
    link.rel = "noreferrer";
    return link;
}

function fileForPath(filePath: string, review: ReviewBrief): ReviewFile {
    return review.files.find(({ path }) => path === filePath) ?? {
        path: filePath,
        changeType: "CHANGED",
        additions: 0,
        deletions: 0,
        diffUrl: `${review.url}/files`,
    };
}

function renderFiles(files: readonly ReviewFile[]): HTMLElement {
    const details = element("details");
    details.append(element("summary", undefined, `All changed files (${formatCount(files.length)})`));
    if (files.length === 0) {
        details.append(element("p", "empty", "No changed files were returned."));
        return details;
    }

    const list = element("div", "file-list");
    for (const file of files) {
        const row = element("div", "file");
        const counts = element("span", "file-stats");
        counts.append(
            element("span", "muted", file.changeType),
            element("span", "added", `+${formatCount(file.additions)}`),
            element("span", "removed", `−${formatCount(file.deletions)}`),
        );
        row.append(fileLink(file), counts);
        list.append(row);
    }
    details.append(list);
    return details;
}

function makeButton(label: string, action: () => void, disabled = false): HTMLButtonElement {
    const button = element("button", "", label);
    button.type = "button";
    button.disabled = disabled;
    button.addEventListener("click", action);
    return button;
}

function renderPatchContext(
    filePath: string,
    state: Extract<ReviewViewState, { kind: "ready" }>,
    viewModel: ReviewViewModel,
): HTMLElement {
    const panel = element("div", "patch-panel");
    if (state.loadingDiffPaths.includes(filePath)) {
        panel.append(element("p", "muted", "Loading patch context…"));
        return panel;
    }
    const error = state.diffErrors[filePath];
    if (error) {
        panel.append(element("p", "error", error));
        panel.append(makeButton("Retry excerpt", () => viewModel.retrySnippet()));
        return panel;
    }
    const diff = state.diffContexts[filePath];
    const patch = diff?.filePatches.find(({ path }) => path === filePath)?.patch;
    if (patch) {
        if (diff?.note) panel.append(element("p", "analysis-note", diff.note));
        const pre = element("pre", "patch-context");
        pre.setAttribute("aria-label", `Unified diff for ${filePath}`);
        const lines = parseUnifiedDiff(patch);
        const highlightedLines = highlightDiffLines(lines, filePath);
        for (let i = 0; i < lines.length; i += 1) {
            const line = lines[i]!;
            const row = element("span", `patch-line patch-line-${line.kind}`);
            const oldNumber = element("span", "patch-line-number", line.oldLineNumber?.toString() ?? "");
            const newNumber = element("span", "patch-line-number", line.newLineNumber?.toString() ?? "");
            oldNumber.setAttribute("aria-hidden", "true");
            newNumber.setAttribute("aria-hidden", "true");
            const code = element("span", "patch-code");
            if (line.marker) code.append(element("span", "patch-marker", line.marker));
            if (line.kind === "added" || line.kind === "removed" || line.kind === "context") {
                for (const token of highlightedLines[i] ?? []) {
                    code.append(element("span", token.kind === "plain" ? "" : `syntax-${token.kind}`, token.text));
                }
            } else {
                code.append(document.createTextNode(line.text));
            }
            row.append(oldNumber, newNumber, code);
            pre.append(row);
        }
        panel.append(pre);
    }
    else panel.append(element("p", "empty", diff?.note ?? "No text patch is available for this file."));
    return panel;
}

function renderFinding(
    finding: ReviewAnalysis["changes"][number]["findings"][number],
    state: Extract<ReviewViewState, { kind: "ready" }>,
): HTMLElement {
    const card = element("article", "finding");
    const heading = element("div", "finding-heading");
    heading.append(
        element("span", `priority priority-${finding.severity}`, finding.severity),
        element("strong", undefined, finding.title),
    );
    card.append(
        heading,
        element("p", undefined, finding.explanation),
        fileLink(fileForPath(finding.filePath, state.review)),
        element("pre", "finding-evidence", finding.evidence),
    );
    return card;
}

function renderChangeFile(
    snippet: ReviewSnippet,
    state: Extract<ReviewViewState, { kind: "ready" }>,
    viewModel: ReviewViewModel,
): DocumentFragment {
    const node = document.createDocumentFragment();
    const heading = element("div", "snippet-heading");
    heading.append(fileLink(fileForPath(snippet.path, state.review)));
    if (snippet.generatedOutputPath) {
        heading.append(
            element("span", "muted", "Generated output:"),
            fileLink(fileForPath(snippet.generatedOutputPath, state.review)),
        );
    }
    node.append(heading, renderPatchContext(snippet.path, state, viewModel));
    return node;
}

function renderChange(
    change: ReviewChange,
    analysis: ReviewAnalysis,
    state: Extract<ReviewViewState, { kind: "ready" }>,
    viewModel: ReviewViewModel,
): HTMLElement {
    const node = section("Prioritized change");
    const header = element("div", "change-heading");
    header.append(element("span", `priority priority-${change.priority}`, `${change.priority} priority`));
    node.append(header, element("h3", undefined, change.title), element("p", "review-summary", change.summary));

    const reviewSteps = reviewStepsForAnalysis(analysis);
    const reviewStepIndex = reviewSteps.findIndex((step) =>
        step.changeId === change.id && step.snippetIndex === state.currentSnippetIndex);
    const currentStep = reviewSteps[reviewStepIndex];
    const progress = currentStep
        ? currentStep.snippetCount > 0
            ? `Change ${currentStep.changeIndex + 1} of ${analysis.changes.length} · Snippet ${currentStep.snippetIndex + 1} of ${currentStep.snippetCount}`
            : `Change ${currentStep.changeIndex + 1} of ${analysis.changes.length} · No code excerpt`
        : "Review step unavailable";
    const navigation = element("nav", "review-nav");
    navigation.setAttribute("aria-label", "Review steps");
    navigation.append(
        makeButton("Previous", () => viewModel.previousReviewStep(), reviewStepIndex <= 0),
        element("div", "change-count", progress),
        makeButton("Next", () => viewModel.nextReviewStep(), reviewStepIndex < 0 || reviewStepIndex >= reviewSteps.length - 1),
    );
    node.append(navigation);

    if (currentStep?.snippet) {
        node.append(renderChangeFile(currentStep.snippet, state, viewModel));
    } else {
        node.append(element("p", "empty", "No changed-file snippets were associated with this change."));
    }

    if (change.implications.length > 0) {
        node.append(element("h4", undefined, "Implications"));
        const list = element("ul", "implications");
        for (const implication of change.implications) list.append(element("li", undefined, implication));
        node.append(list);
    }

    node.append(element("h4", undefined, "Patch-backed findings"));
    if (change.findings.length > 0) {
        const findings = element("div", "findings");
        for (const finding of change.findings) findings.append(renderFinding(finding, state));
        node.append(findings);
    } else {
        node.append(element("p", "empty", "No evidence-verified finding was returned. Review the implications and patch context; this is not a guarantee that the change is defect-free."));
    }
    return node;
}

function renderReviewQueue(
    state: Extract<ReviewViewState, { kind: "ready" }>,
    viewModel: ReviewViewModel,
): DocumentFragment {
    const fragment = document.createDocumentFragment();
    const node = section("Review changes");
    node.append(element(
        "p",
        "muted",
        "Review one focused change at a time. Its changed-file excerpt loads automatically; open the file link for the full diff.",
    ));

    if (state.analysis) {
        node.append(element("p", "review-summary", state.analysis.summary));
        if (state.analysis.coverage.note) {
            node.append(element("p", "analysis-note", state.analysis.coverage.note));
        }
        if (state.analysis.coverage.omittedFiles > 0 || state.analysis.coverage.truncated) {
            const coverage = `${state.analysis.coverage.includedFiles} of ${state.analysis.coverage.totalFiles} text patches included`;
            node.append(element("p", "analysis-note", `${coverage}${state.analysis.coverage.truncated ? " · patch output truncated" : ""}`));
        }
        if (state.analysis.verificationNote) {
            node.append(element("p", "analysis-note", state.analysis.verificationNote));
        }

        const changes = state.analysis.changes;
        if (changes.length === 0) {
            node.append(element("p", "empty", "Copilot identified no distinct patch-backed changes in the fetched diff. Check the patch coverage before drawing conclusions."));
        } else {
            const selectedIndex = changes.findIndex(({ id }) => id === state.currentChangeId);
            const index = selectedIndex < 0 ? 0 : selectedIndex;
            const current = changes[index >= 0 ? index : 0];
            const jump = element("div", "change-jump");
            jump.append(element("label", "muted", "Jump to a prioritized change"));
            const select = element("select");
            select.setAttribute("aria-label", "Jump to a prioritized change");
            for (const change of changes) {
                const option = element("option", "", `${change.priority.toUpperCase()} · ${change.title}`);
                option.value = change.id;
                option.selected = change.id === current?.id;
                select.append(option);
            }
            select.addEventListener("change", () => viewModel.selectChange(select.value));
            jump.append(select);
            node.append(jump);

            if (current) fragment.append(renderChange(current, state.analysis, state, viewModel));
        }
    } else {
        node.append(element(
            "p",
            "muted",
            "The focused Copilot analysis starts automatically after the pull request loads.",
        ));
    }

    if (state.analysisStatus === "analyzing") {
        node.append(element("p", "muted analysis-note", "Analyzing the fetched patch with Copilot…"));
    }
    if (state.analysisError) {
        const failure = element("div", "analysis-failure");
        failure.setAttribute("role", "alert");
        failure.append(
            element("p", "error", state.analysisError),
            makeButton("Retry analysis", () => void viewModel.analyze()),
        );
        node.append(failure);
    }
    node.append(element(
        "p",
        "muted analysis-note",
        "The PR description and patch are treated as untrusted data. Copilot analyzes them with a separate reviewer agent that has no tools; if the runtime does not support that, the analysis runs in this conversation under its tool policy.",
    ));
    fragment.prepend(node);
    return fragment;
}

function renderReview(
    state: Extract<ReviewViewState, { kind: "ready" }>,
    viewModel: ReviewViewModel,
): HTMLElement {
    const { review } = state;
    const root = element("main");
    const header = element("header");
    const heading = element("div");
    heading.append(
        element("div", "eyebrow", "INTERACTIVE PULL REQUEST REVIEW"),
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

    const refreshButton = makeButton(state.refreshing ? "Refreshing…" : "Refresh", () => {
        void viewModel.refresh();
    }, state.refreshing);
    header.append(heading, refreshButton);
    root.append(header);

    const stats = element("div", "stats");
    stats.append(
        makeStat("Files changed", formatCount(review.changedFiles)),
        makeStat("Additions", `+${formatCount(review.additions)}`, "added"),
        makeStat("Deletions", `−${formatCount(review.deletions)}`, "removed"),
    );
    root.append(stats, renderReviewQueue(state, viewModel));

    const metadata = element("section", "secondary-context");
    metadata.append(
        renderChangeMap(review),
        renderFiles(review.files),
        renderReviewPrompts(review.heuristicReviewPrompts),
    );
    const description = element("details");
    description.append(element("summary", undefined, "Pull request description"));
    description.append(element(
        "p",
        review.description ? "description" : "empty",
        review.description || "No description was provided.",
    ));
    metadata.append(description);
    root.append(metadata);

    if (state.refreshError) root.append(element("p", "refresh-error", `Refresh failed: ${state.refreshError}`));
    return root;
}

function renderState(state: ReviewViewState, viewModel: ReviewViewModel): HTMLElement {
    if (state.kind === "ready") return renderReview(state, viewModel);

    const root = element("main");
    root.append(
        element("div", "eyebrow", "INTERACTIVE PULL REQUEST REVIEW"),
        element("h1", undefined, state.kind === "loading" ? "Loading pull request…" : "Pull request unavailable"),
    );
    if (state.kind === "error") {
        root.append(element("div", "error", state.message));
        root.append(makeButton("Retry", () => { void viewModel.refresh(); }));
    }
    return root;
}

export function mountReviewView(root: HTMLElement, viewModel: ReviewViewModel): () => void {
    const unsubscribe = viewModel.subscribe((state) => {
        root.replaceChildren(renderState(state, viewModel));
    });
    void viewModel.load();
    return unsubscribe;
}
