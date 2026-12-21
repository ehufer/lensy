import type {
    ReviewAnalysis,
    ReviewBrief,
    ReviewChange,
    ReviewFile,
    ReviewFinding,
    ReviewImplication,
} from "./review-contract.mjs";
import {
    reviewStepsForAnalysis,
    type ReviewSnippet,
    type ReviewViewModel,
    type ReviewViewState,
    type StagedComment,
} from "./review-view-model.mjs";
import {
    clampDiffLineSelectionToHunk,
    createDiffLineSelection,
    diffLineTargetAt,
    findEvidenceAnchorRange,
    formatDiffSelectionLabel,
    highlightDiffLines,
    isDiffLineSelected,
    isStageableSelection,
    parseUnifiedDiff,
    type DiffLineSelection,
    type UnifiedDiffLine,
} from "./review-diff.mjs";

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

function formatCount(value: number): string {
    return new Intl.NumberFormat().format(value);
}

function renderChangeStats(review: ReviewBrief): HTMLElement {
    const summary = element("div", "change-summary");
    summary.setAttribute(
        "aria-label",
        `Changes: ${formatCount(review.additions)} additions and ${formatCount(review.deletions)} deletions`,
    );
    summary.append(
        element("span", "", "Changes"),
        element("span", "added", `+${formatCount(review.additions)}`),
        element("span", "removed", `−${formatCount(review.deletions)}`),
    );
    return summary;
}

function makeButton(label: string, action: () => void, disabled = false): HTMLButtonElement {
    const button = element("button", "", label);
    button.type = "button";
    button.disabled = disabled;
    button.addEventListener("click", action);
    return button;
}

const activeDragCleanups = new WeakMap<HTMLElement, () => void>();

function renderStagedCommentCard(comment: StagedComment, prUrl: string): HTMLElement {
    const label = formatDiffSelectionLabel(comment.selection);
    const card = element("article", "inline-comment-card");
    card.setAttribute("aria-label", `Pending review comment for ${label} in ${comment.filePath}`);
    card.dataset.filePath = comment.filePath;
    card.dataset.stagedCommentId = comment.id;

    const header = element("div", "inline-comment-card-header");
    const meta = element("div", "inline-comment-range");
    meta.append(
        element("span", "inline-comment-range-pill", label),
        element("span", "inline-comment-badge-pending", "Pending"),
    );
    const link = element("a", "inline-comment-github-link", "View on GitHub");
    link.href = prUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    header.append(meta, link);

    const body = element("div", "inline-comment-body", comment.body);
    card.append(header, body);
    return card;
}

function renderInlineCommentBox(
    filePath: string,
    selection: DiffLineSelection,
    draft: string,
    lines: readonly UnifiedDiffLine[],
    state: Extract<ReviewViewState, { kind: "ready" }>,
    viewModel: ReviewViewModel,
    onCloseReturnFocus: (diffLineIndex: number) => void,
): HTMLElement {
    const label = formatDiffSelectionLabel(selection);
    const box = element("div", "inline-comment-box");
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", `Inline review comment for ${label} in ${filePath}`);
    box.dataset.filePath = filePath;

    const header = element("div", "inline-comment-header");
    const rangeInfo = element("div", "inline-comment-range");
    rangeInfo.append(
        element("span", "inline-comment-range-pill", label),
        element("span", "muted", "Drag gutter or Shift+click to adjust range"),
    );

    const commentStatus = state.commentStatus?.filePath === filePath ? state.commentStatus : null;
    const stagingThisFile = commentStatus?.kind === "staging";

    const cancelSelection = (): void => {
        if (stagingThisFile) return;
        onCloseReturnFocus(selection.end.diffLineIndex);
        viewModel.cancelComment(filePath);
    };

    const closeButton = element("button", "inline-comment-close", "×");
    closeButton.type = "button";
    closeButton.disabled = stagingThisFile;
    closeButton.setAttribute("aria-label", "Close inline comment");
    closeButton.title = stagingThisFile ? "Wait for staging to finish" : "Cancel comment";
    closeButton.addEventListener("click", cancelSelection);
    header.append(rangeInfo, closeButton);

    const statusId = `inline-comment-status-${selection.end.diffLineIndex}`;
    const textarea = element("textarea", "inline-comment-input");
    textarea.rows = 3;
    textarea.value = draft;
    textarea.placeholder = "Write a comment…";
    textarea.dataset.filePath = filePath;
    textarea.setAttribute("aria-label", `Review comment for ${label} in ${filePath}`);
    textarea.setAttribute("aria-describedby", statusId);
    textarea.addEventListener("input", () => {
        viewModel.setCommentDraft(filePath, textarea.value);
    });
    textarea.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            event.preventDefault();
            cancelSelection();
        }
    });

    const footer = element("div", "inline-comment-footer");
    const truncated = Boolean(state.diffContexts[filePath]?.truncated);
    const stageable = !truncated && isStageableSelection(selection, lines);
    const statusClass = commentStatus?.kind === "error"
        ? "inline-comment-status inline-comment-status-error"
        : "inline-comment-status";
    const defaultStatusMessage = truncated
        ? "Patch is truncated — comment directly on GitHub instead."
        : (stageable ? "Staged comments can be reviewed and submitted on GitHub." : "Select a same-side range to stage on GitHub.");
    const status = element("span", statusClass, commentStatus?.message ?? defaultStatusMessage);
    status.id = statusId;

    const actions = element("div", "inline-comment-actions");
    const cancelButton = makeButton("Cancel", cancelSelection);
    cancelButton.disabled = stagingThisFile;

    const sendToCopilot = element("button", "", "Send to Copilot");
    sendToCopilot.type = "button";
    sendToCopilot.disabled = true;
    sendToCopilot.setAttribute("aria-disabled", "true");
    sendToCopilot.title = "Send to Copilot is not connected yet";

    const sendToPr = element("button", "", "Send to PR");
    sendToPr.type = "button";
    sendToPr.disabled = !stageable || state.refreshing || state.commentStatus?.kind === "staging";
    sendToPr.title = truncated
        ? "Patch is truncated — comment on GitHub instead"
        : (stageable ? "Stage in your GitHub pending review" : "Select a same-side range within one hunk");
    sendToPr.addEventListener("click", () => { void viewModel.stageComment(filePath); });

    actions.append(cancelButton, sendToCopilot, sendToPr);
    footer.append(status, actions);
    box.append(header, textarea, footer);
    return box;
}

function updateSelectedRowClasses(
    container: HTMLElement,
    lines: readonly UnifiedDiffLine[],
    selection: DiffLineSelection | null,
): void {
    const rows = container.querySelectorAll<HTMLElement>(".patch-line[data-diff-line-index]");
    for (const row of rows) {
        const index = Number(row.dataset.diffLineIndex);
        const line = lines[index];
        const selected = line ? isDiffLineSelected(selection, index, line) : false;
        row.classList.toggle("patch-line-selected", selected);
        const button = row.querySelector<HTMLButtonElement>(".patch-select-button");
        if (button) button.setAttribute("aria-pressed", selected ? "true" : "false");
    }
}

interface AnchoredImplication {
    readonly text: string;
    readonly lineLabel: string;
}

interface AnchoredFinding {
    readonly finding: ReviewFinding;
    readonly lineLabel: string;
}

interface InlineDiffAnnotations {
    readonly implicationsByLine: ReadonlyMap<number, readonly AnchoredImplication[]>;
    readonly findingsByLine: ReadonlyMap<number, readonly AnchoredFinding[]>;
    readonly lineHighlights: ReadonlyMap<number, "implication" | "finding">;
}

function renderInlineImplicationCard(item: AnchoredImplication): HTMLElement {
    const card = element("aside", "inline-annotation-card inline-implication-card");
    card.setAttribute("aria-label", "Copilot implication");
    const header = element("div", "inline-annotation-header");
    const meta = element("div", "inline-annotation-meta");
    meta.append(
        element("span", "inline-annotation-source", "Copilot"),
        element("span", "inline-annotation-badge inline-annotation-badge-implication", "Implication"),
    );
    header.append(meta);
    if (item.lineLabel) {
        header.append(element("span", "inline-comment-range-pill", item.lineLabel));
    }
    const body = element("div", "inline-annotation-body");
    body.append(element("p", "inline-implication-body", item.text));
    card.append(header, body);
    return card;
}

function renderInlineFindingCard(item: AnchoredFinding): HTMLElement {
    const { finding, lineLabel } = item;
    const card = element("aside", "inline-annotation-card inline-finding-card");
    card.setAttribute("aria-label", "Copilot finding");
    const header = element("div", "inline-annotation-header");
    const meta = element("div", "inline-annotation-meta");
    meta.append(
        element("span", "inline-annotation-source", "Copilot"),
        element("span", `priority priority-${finding.severity}`, `Finding · ${finding.severity}`),
    );
    header.append(meta);
    if (lineLabel) {
        header.append(element("span", "inline-comment-range-pill", lineLabel));
    }
    const body = element("div", "inline-annotation-body");
    body.append(
        element("strong", "inline-annotation-title", finding.title),
        element("p", "inline-implication-body", finding.explanation),
    );
    card.append(header, body);
    return card;
}

function renderPatchContext(
    filePath: string,
    state: Extract<ReviewViewState, { kind: "ready" }>,
    viewModel: ReviewViewModel,
    onCloseReturnFocus: (diffLineIndex: number) => void,
    annotations?: InlineDiffAnnotations,
    preParsedLines?: readonly UnifiedDiffLine[],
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
        const container = element("div", "patch-context");
        container.setAttribute("role", "region");
        container.setAttribute("aria-label", `Unified diff for ${filePath}`);
        container.dataset.filePath = filePath;

        const lines = preParsedLines ?? parseUnifiedDiff(patch);
        const highlightedLines = highlightDiffLines(lines, filePath);
        const selection = state.commentSelections[filePath] ?? null;
        const draft = state.commentDrafts[filePath] ?? "";
        let suppressNextClick = false;

        const diffLineIndexAtClientY = (clientY: number): number | null => {
            const rows = container.querySelectorAll<HTMLElement>(".patch-line[data-diff-line-index]");
            if (rows.length === 0) return null;
            let closestIndex: number | null = null;
            let closestDistance = Number.POSITIVE_INFINITY;
            for (const row of rows) {
                const rect = row.getBoundingClientRect();
                const index = Number(row.dataset.diffLineIndex);
                if (!Number.isInteger(index)) continue;
                if (clientY >= rect.top && clientY < rect.bottom) return index;
                const distance = clientY < rect.top ? rect.top - clientY : clientY - rect.bottom;
                if (distance < closestDistance) {
                    closestDistance = distance;
                    closestIndex = index;
                }
            }
            return closestIndex;
        };

        const startDragSelection = (startIndex: number, event: PointerEvent): void => {
            if (event.button !== 0 || event.shiftKey) return;
            const initial = createDiffLineSelection(filePath, lines, startIndex);
            if (!initial) return;
            event.preventDefault();
            activeDragCleanups.get(container)?.();
            let activeSelection = initial;
            container.classList.add("patch-context-dragging");
            updateSelectedRowClasses(container, lines, activeSelection);

            const cancelDrag = (): void => {
                window.removeEventListener("pointermove", handlePointerMove);
                window.removeEventListener("pointerup", finishDrag);
                window.removeEventListener("pointercancel", cancelDrag);
                container.classList.remove("patch-context-dragging");
                if (activeDragCleanups.get(container) === cancelDrag) {
                    activeDragCleanups.delete(container);
                }
            };

            const handlePointerMove = (moveEvent: PointerEvent): void => {
                if (!container.isConnected) {
                    cancelDrag();
                    return;
                }
                const hoverIndex = diffLineIndexAtClientY(moveEvent.clientY);
                if (hoverIndex === null) return;
                const nextSelection = clampDiffLineSelectionToHunk(activeSelection, lines, hoverIndex);
                if (
                    nextSelection.start.diffLineIndex !== activeSelection.start.diffLineIndex
                    || nextSelection.end.diffLineIndex !== activeSelection.end.diffLineIndex
                ) {
                    activeSelection = nextSelection;
                    updateSelectedRowClasses(container, lines, activeSelection);
                }
            };

            const finishDrag = (): void => {
                const stillConnected = container.isConnected;
                cancelDrag();
                if (!stillConnected) return;
                suppressNextClick = true;
                setTimeout(() => {
                    suppressNextClick = false;
                }, 0);
                viewModel.setCommentSelection(filePath, activeSelection);
            };

            activeDragCleanups.set(container, cancelDrag);
            window.addEventListener("pointermove", handlePointerMove);
            window.addEventListener("pointerup", finishDrag);
            window.addEventListener("pointercancel", cancelDrag);
        };

        for (let i = 0; i < lines.length; i += 1) {
            const line = lines[i]!;
            const target = diffLineTargetAt(lines, i);
            const selected = isDiffLineSelected(selection, i, line);
            const highlight = annotations?.lineHighlights.get(i);
            const rowClasses = [
                "patch-line",
                `patch-line-${line.kind}`,
                target ? "patch-line-selectable" : "",
                highlight ? `patch-line-annotated patch-line-annotated-${highlight}` : "",
                selected ? "patch-line-selected" : "",
            ].filter(Boolean).join(" ");
            const row = element("div", rowClasses);
            row.dataset.diffLineIndex = String(i);

            const gutter = element("span", "patch-gutter");
            if (target) {
                const selectButton = element("button", "patch-select-button", "+");
                selectButton.type = "button";
                const lineDesc = target.side === "LEFT" ? `old line ${target.line}` : `line ${target.line}`;
                selectButton.setAttribute("aria-label", `Select ${lineDesc} for inline comment`);
                selectButton.setAttribute("aria-pressed", selected ? "true" : "false");
                selectButton.title = "Click to comment, drag or Shift+click for multiple lines";
                selectButton.dataset.diffLineIndex = String(i);
                selectButton.addEventListener("pointerdown", (event) => startDragSelection(i, event));
                selectButton.addEventListener("click", (event) => {
                    if (suppressNextClick) {
                        suppressNextClick = false;
                        return;
                    }
                    if (event.shiftKey) viewModel.extendCommentSelection(filePath, lines, i);
                    else viewModel.selectCommentLine(filePath, lines, i);
                });
                gutter.addEventListener("pointerdown", (event) => {
                    if (event.target === gutter) startDragSelection(i, event);
                });
                gutter.addEventListener("click", (event) => {
                    if (event.target !== gutter) return;
                    if (suppressNextClick) {
                        suppressNextClick = false;
                        return;
                    }
                    if (event.shiftKey) viewModel.extendCommentSelection(filePath, lines, i);
                    else viewModel.selectCommentLine(filePath, lines, i);
                });
                gutter.append(selectButton);
            }

            const oldNumber = element("span", "patch-line-number", line.oldLineNumber?.toString() ?? "");
            const newNumber = element("span", "patch-line-number", line.newLineNumber?.toString() ?? "");
            oldNumber.setAttribute("aria-hidden", "true");
            newNumber.setAttribute("aria-hidden", "true");
            if (target) {
                const onLineNumberPointerDown = (event: PointerEvent): void => startDragSelection(i, event);
                const onLineNumberClick = (event: MouseEvent): void => {
                    if (suppressNextClick) {
                        suppressNextClick = false;
                        return;
                    }
                    if (event.shiftKey) viewModel.extendCommentSelection(filePath, lines, i);
                    else viewModel.selectCommentLine(filePath, lines, i);
                };
                oldNumber.addEventListener("pointerdown", onLineNumberPointerDown);
                newNumber.addEventListener("pointerdown", onLineNumberPointerDown);
                oldNumber.addEventListener("click", onLineNumberClick);
                newNumber.addEventListener("click", onLineNumberClick);
            }

            const code = element("span", "patch-code");
            if (line.marker) code.append(element("span", "patch-marker", line.marker));
            if (line.kind === "added" || line.kind === "removed" || line.kind === "context") {
                for (const token of highlightedLines[i] ?? []) {
                    code.append(element("span", token.kind === "plain" ? "" : `syntax-${token.kind}`, token.text));
                }
            } else {
                code.append(document.createTextNode(line.text));
            }
            row.append(gutter, oldNumber, newNumber, code);
            container.append(row);

            for (const implication of annotations?.implicationsByLine.get(i) ?? []) {
                container.append(renderInlineImplicationCard(implication));
            }
            for (const finding of annotations?.findingsByLine.get(i) ?? []) {
                container.append(renderInlineFindingCard(finding));
            }

            for (const staged of state.stagedComments) {
                if (staged.filePath === filePath && staged.selection.end.diffLineIndex === i) {
                    container.append(renderStagedCommentCard(staged, state.review.url));
                }
            }

            if (selection && selection.end.diffLineIndex === i) {
                container.append(renderInlineCommentBox(filePath, selection, draft, lines, state, viewModel, onCloseReturnFocus));
            }
        }
        panel.append(container);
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

function renderChangeFileHeader(
    snippet: ReviewSnippet,
    state: Extract<ReviewViewState, { kind: "ready" }>,
    navigation: HTMLElement,
    inlineNoteCount: number,
): HTMLElement {
    const bar = element("div", "diff-bar");
    const heading = element("div", "snippet-heading");
    heading.append(fileLink(fileForPath(snippet.path, state.review)));
    if (inlineNoteCount > 0) {
        heading.append(element("span", "inline-notes-pill", `${inlineNoteCount} Copilot ${inlineNoteCount === 1 ? "note" : "notes"}`));
    }
    if (snippet.generatedOutputPath) {
        heading.append(
            element("span", "muted", "Generated output:"),
            fileLink(fileForPath(snippet.generatedOutputPath, state.review)),
        );
    }
    bar.append(heading, navigation);
    return bar;
}

function renderImplications(implications: readonly string[]): HTMLElement {
    const panel = element("div", "implications-panel");
    panel.append(element("div", "implications-heading", "Implications"));
    const list = element("ul", "implications");
    for (const implication of implications) list.append(element("li", undefined, implication));
    panel.append(list);
    return panel;
}

function partitionChangeAnnotations(
    change: ReviewChange,
    filePath: string | undefined,
    lines: readonly UnifiedDiffLine[] | null,
): {
    readonly annotations: InlineDiffAnnotations;
    readonly inlineNoteCount: number;
    readonly generalImplications: readonly string[];
    readonly remainingFindings: readonly ReviewFinding[];
} {
    const implicationsByLine = new Map<number, AnchoredImplication[]>();
    const findingsByLine = new Map<number, AnchoredFinding[]>();
    const lineHighlights = new Map<number, "implication" | "finding">();
    const generalImplications: string[] = [];
    const remainingFindings: ReviewFinding[] = [];
    let inlineNoteCount = 0;

    for (const item of change.implications) {
        if (typeof item === "string") {
            generalImplications.push(item);
            continue;
        }
        if (item.filePath && item.evidence) {
            if (filePath && lines && item.filePath === filePath) {
                const range = findEvidenceAnchorRange(lines, item.evidence);
                if (range !== null) {
                    const bucket = implicationsByLine.get(range.endIndex) ?? [];
                    bucket.push({ text: item.text, lineLabel: range.label });
                    implicationsByLine.set(range.endIndex, bucket);
                    for (let idx = range.startIndex; idx <= range.endIndex; idx += 1) {
                        if (!lineHighlights.has(idx)) lineHighlights.set(idx, "implication");
                    }
                    inlineNoteCount += 1;
                    continue;
                }
                generalImplications.push(item.text);
            }
            continue;
        }
        generalImplications.push(item.text);
    }

    for (const finding of change.findings) {
        if (filePath && lines && finding.filePath === filePath) {
            const range = findEvidenceAnchorRange(lines, finding.evidence);
            if (range !== null) {
                const bucket = findingsByLine.get(range.endIndex) ?? [];
                bucket.push({ finding, lineLabel: range.label });
                findingsByLine.set(range.endIndex, bucket);
                for (let idx = range.startIndex; idx <= range.endIndex; idx += 1) {
                    lineHighlights.set(idx, "finding");
                }
                inlineNoteCount += 1;
                continue;
            }
        }
        remainingFindings.push(finding);
    }

    return {
        annotations: { implicationsByLine, findingsByLine, lineHighlights },
        inlineNoteCount,
        generalImplications,
        remainingFindings,
    };
}

function renderChange(
    change: ReviewChange,
    analysis: ReviewAnalysis,
    state: Extract<ReviewViewState, { kind: "ready" }>,
    viewModel: ReviewViewModel,
    onCloseReturnFocus: (diffLineIndex: number) => void,
    changeSwitcher: HTMLElement,
): HTMLElement {
    const node = element("div", "change-view");
    const reviewSteps = reviewStepsForAnalysis(analysis);
    const reviewStepIndex = reviewSteps.findIndex((step) =>
        step.changeId === change.id && step.snippetIndex === state.currentSnippetIndex);
    const currentStep = reviewSteps[reviewStepIndex];
    const changeNumber = currentStep ? currentStep.changeIndex + 1 : Math.max(1, analysis.changes.findIndex((item) => item.id === change.id) + 1);
    const snippetProgress = currentStep
        ? currentStep.snippetCount > 0
            ? `Snippet ${currentStep.snippetIndex + 1}/${currentStep.snippetCount}`
            : "No code excerpt"
        : "Review step unavailable";

    const snippetPath = currentStep?.snippet?.path;
    const snippetPatch = snippetPath
        ? state.diffContexts[snippetPath]?.filePatches.find(({ path }) => path === snippetPath)?.patch
        : undefined;
    const parsedLines = snippetPatch ? parseUnifiedDiff(snippetPatch) : null;
    const {
        annotations,
        inlineNoteCount,
        generalImplications,
        remainingFindings,
    } = partitionChangeAnnotations(change, snippetPath, parsedLines);

    node.append(changeSwitcher);

    const sticky = element("div", "change-sticky");
    const overview = element("div", "change-overview");
    const kicker = element("div", "change-kicker");
    kicker.append(
        element("span", `priority priority-${change.priority}`, `${change.priority} priority`),
        element("span", "change-step-label", `Change ${changeNumber} of ${analysis.changes.length}`),
    );
    overview.append(
        kicker,
        element("h3", "change-title", change.title),
        element("p", "review-summary", change.summary),
    );
    sticky.append(overview);

    const navigation = element("nav", "review-nav");
    navigation.setAttribute("aria-label", "Review steps");
    navigation.append(
        element("span", "change-count", snippetProgress),
        makeButton("Previous", () => viewModel.previousReviewStep(), reviewStepIndex <= 0),
        makeButton("Next", () => viewModel.nextReviewStep(), reviewStepIndex < 0 || reviewStepIndex >= reviewSteps.length - 1),
    );

    if (currentStep?.snippet) {
        sticky.append(renderChangeFileHeader(currentStep.snippet, state, navigation, inlineNoteCount));
        node.append(sticky);
        if (generalImplications.length > 0) {
            const generalWrap = element("div", "general-implications-wrap");
            generalWrap.append(renderImplications(generalImplications));
            node.append(generalWrap);
        }
        node.append(
            renderPatchContext(
                currentStep.snippet.path,
                state,
                viewModel,
                onCloseReturnFocus,
                annotations,
                parsedLines ?? undefined,
            ),
        );
    } else {
        const bar = element("div", "diff-bar");
        bar.append(element("span", "muted", "No code excerpt"), navigation);
        sticky.append(bar);
        node.append(sticky);
        if (generalImplications.length > 0) {
            const generalWrap = element("div", "general-implications-wrap");
            generalWrap.append(renderImplications(generalImplications));
            node.append(generalWrap);
        }
        node.append(element("p", "empty change-empty", "No changed-file snippets were associated with this change."));
    }

    if (remainingFindings.length > 0) {
        const findingsSection = element("div", "findings-section");
        findingsSection.append(element("h3", "findings-heading", "Other findings in this change"));
        const findings = element("div", "findings");
        for (const finding of remainingFindings) findings.append(renderFinding(finding, state));
        findingsSection.append(findings);
        node.append(findingsSection);
    }
    return node;
}

function renderReviewQueue(
    state: Extract<ReviewViewState, { kind: "ready" }>,
    viewModel: ReviewViewModel,
    onCloseReturnFocus: (diffLineIndex: number) => void,
): DocumentFragment {
    const fragment = document.createDocumentFragment();
    const node = element("section", "review-workspace");
    node.setAttribute("aria-label", "Pull request code review");

    if (state.analysis) {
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
            const switcher = element("div", "change-switcher");
            const select = element("select", "change-select");
            select.setAttribute("aria-label", "Jump to a prioritized change");
            for (const [changeIndex, change] of changes.entries()) {
                const option = element("option", "", `${changeIndex + 1}/${changes.length} · ${change.priority.toUpperCase()} · ${change.title}`);
                option.value = change.id;
                option.selected = change.id === current?.id;
                select.append(option);
            }
            select.addEventListener("change", () => viewModel.selectChange(select.value));
            switcher.append(select);

            if (current) fragment.append(renderChange(current, state.analysis, state, viewModel, onCloseReturnFocus, switcher));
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
    fragment.prepend(node);
    return fragment;
}

function renderReview(
    state: Extract<ReviewViewState, { kind: "ready" }>,
    viewModel: ReviewViewModel,
    onCloseReturnFocus: (diffLineIndex: number) => void,
): HTMLElement {
    const root = element("main");
    const topChrome = element("div", "review-header");
    const headerRow = element("div", "review-header-row");
    const context = element("div", "pr-context");
    context.append(
        element("h2", "pr-title", state.review.title),
        renderChangeStats(state.review),
    );
    const refreshButton = makeButton(state.refreshing ? "Refreshing…" : "Refresh", () => {
        void viewModel.refresh();
    }, state.refreshing);
    headerRow.append(context, refreshButton);
    topChrome.append(headerRow);

    const queue = renderReviewQueue(state, viewModel, onCloseReturnFocus);
    const workspace = queue.firstElementChild;
    if (workspace && workspace.childElementCount > 0) {
        topChrome.append(workspace);
    } else if (workspace) {
        workspace.remove();
    }
    root.append(topChrome, queue);
    if (state.refreshError) root.append(element("p", "refresh-error", `Refresh failed: ${state.refreshError}`));
    return root;
}

function renderState(
    state: ReviewViewState,
    viewModel: ReviewViewModel,
    onCloseReturnFocus: (diffLineIndex: number) => void,
): HTMLElement {
    if (state.kind === "ready") return renderReview(state, viewModel, onCloseReturnFocus);

    const root = element("main", "state-shell");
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

function isOnlyDraftChange(previous: ReviewViewState | null, next: ReviewViewState): boolean {
    if (!previous || previous.kind !== "ready" || next.kind !== "ready") return false;
    return previous.review === next.review
        && previous.refreshing === next.refreshing
        && previous.refreshError === next.refreshError
        && previous.analysis === next.analysis
        && previous.analysisStatus === next.analysisStatus
        && previous.analysisError === next.analysisError
        && previous.currentChangeId === next.currentChangeId
        && previous.currentSnippetIndex === next.currentSnippetIndex
        && previous.diffContexts === next.diffContexts
        && previous.loadingDiffPaths === next.loadingDiffPaths
        && previous.diffErrors === next.diffErrors
        && previous.commentSelections === next.commentSelections
        && previous.stagedComments === next.stagedComments
        && previous.commentStatus === next.commentStatus
        && previous.commentDrafts !== next.commentDrafts;
}

export function mountReviewView(root: HTMLElement, viewModel: ReviewViewModel): () => void {
    let previousState: ReviewViewState | null = null;
    let pendingFocusLineIndex: number | null = null;

    const onCloseReturnFocus = (diffLineIndex: number): void => {
        pendingFocusLineIndex = diffLineIndex;
    };

    const unsubscribe = viewModel.subscribe((state) => {
        const prev = previousState;
        previousState = state;

        if (isOnlyDraftChange(prev, state) && state.kind === "ready") {
            const active = document.activeElement;
            if (active instanceof HTMLTextAreaElement && active.classList.contains("inline-comment-input")) {
                const activeFile = active.dataset.filePath;
                if (activeFile && active.value === (state.commentDrafts[activeFile] ?? "")) {
                    return;
                }
            }
        }

        const existingPatch = root.querySelector<HTMLElement>(".patch-context");
        const preservedFile = existingPatch?.dataset.filePath;
        const preservedScrollLeft = existingPatch?.scrollLeft ?? 0;
        const preservedWindowScrollY = typeof window.scrollY === "number" ? window.scrollY : 0;
        const activeElement = document.activeElement;
        const preservedEditor = activeElement instanceof HTMLTextAreaElement
            && activeElement.classList.contains("inline-comment-input")
            && activeElement.dataset.filePath
            ? {
                filePath: activeElement.dataset.filePath,
                selectionStart: activeElement.selectionStart,
                selectionEnd: activeElement.selectionEnd,
                selectionDirection: activeElement.selectionDirection,
            }
            : null;
        const selectionChanged = prev?.kind === "ready"
            && state.kind === "ready"
            && prev.commentSelections !== state.commentSelections;

        if (existingPatch) {
            activeDragCleanups.get(existingPatch)?.();
        }
        root.replaceChildren(renderState(state, viewModel, onCloseReturnFocus));

        const nextPatch = root.querySelector<HTMLElement>(".patch-context");
        if (nextPatch && preservedFile && nextPatch.dataset.filePath === preservedFile) {
            nextPatch.scrollLeft = preservedScrollLeft;
            if (typeof window.scrollTo === "function") {
                window.scrollTo(window.scrollX ?? 0, preservedWindowScrollY);
            }
        }

        if (pendingFocusLineIndex !== null) {
            const targetIndex = pendingFocusLineIndex;
            pendingFocusLineIndex = null;
            const button = root.querySelector<HTMLButtonElement>(
                `.patch-select-button[data-diff-line-index="${targetIndex}"]`,
            );
            button?.focus();
            return;
        }

        if (selectionChanged) {
            const textarea = root.querySelector<HTMLTextAreaElement>(".inline-comment-input");
            if (textarea) {
                textarea.focus();
                textarea.setSelectionRange(textarea.value.length, textarea.value.length);
            }
            return;
        }

        if (preservedEditor) {
            const textarea = root.querySelector<HTMLTextAreaElement>(".inline-comment-input");
            if (textarea && textarea.dataset.filePath === preservedEditor.filePath) {
                textarea.focus({ preventScroll: true });
                const maxOffset = textarea.value.length;
                textarea.setSelectionRange(
                    Math.min(preservedEditor.selectionStart, maxOffset),
                    Math.min(preservedEditor.selectionEnd, maxOffset),
                    preservedEditor.selectionDirection,
                );
            }
        }
    });
    void viewModel.load();
    return () => {
        const patch = root.querySelector<HTMLElement>(".patch-context");
        if (patch) activeDragCleanups.get(patch)?.();
        unsubscribe();
    };
}
