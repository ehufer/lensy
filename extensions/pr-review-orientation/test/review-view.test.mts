import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import type { ReviewAnalysis, ReviewBrief } from "../review-contract.mjs";
import { createReviewViewModel, type ReviewApi } from "../review-view-model.mjs";
import { mountReviewView } from "../review-view.mjs";

const patch = [
    "@@ -10,3 +10,4 @@",
    " const keep = 1;",
    "-const oldLine = 2;",
    "+const newLineA = 2;",
    "+const newLineB = 3;",
].join("\n");

const review: ReviewBrief = {
    url: "https://github.com/acme/lensy/pull/42",
    number: 42,
    title: "DOM comment flow test",
    stateLabel: "OPEN",
    author: "octocat",
    baseRefName: "main",
    headRefName: "feature",
    headRefOid: "abc123",
    description: "",
    additions: 2,
    deletions: 1,
    changedFiles: 1,
    files: [{
        path: "src/app.ts",
        changeType: "modified",
        additions: 2,
        deletions: 1,
        diffUrl: "https://github.com/acme/lensy/pull/42/files",
    }],
    changeMap: [],
    heuristicReviewPrompts: [],
};

const analysis: ReviewAnalysis = {
    summary: "One change.",
    reviewEffort: "moderate",
    reviewEffortRationale: "The behavior change affects a caller and deserves a focused check.",
    changes: [{
        id: "change-1",
        priority: "high",
        title: "Update constants",
        summary: "Replaces oldLine with newLineA and newLineB.",
        filePaths: ["src/app.ts"],
        implications: [],
        findings: [],
    }],
    coverage: { includedFiles: 1, totalFiles: 1, omittedFiles: 0, truncated: false, note: null },
    verificationNote: null,
};

function withDom<T>(fn: (root: HTMLElement, doc: Document) => Promise<T>): Promise<T> {
    const win = new Window();
    const prevDocument = globalThis.document;
    const prevWindow = globalThis.window;
    const prevTextarea = globalThis.HTMLTextAreaElement;
    const prevElement = globalThis.HTMLElement;
    const prevNode = globalThis.Node;
    Object.assign(globalThis, {
        document: win.document,
        window: win,
        HTMLTextAreaElement: win.HTMLTextAreaElement,
        HTMLElement: win.HTMLElement,
        Node: win.Node,
    });
    const root = win.document.createElement("div");
    win.document.body.append(root);
    return fn(root as unknown as HTMLElement, win.document as unknown as Document).finally(async () => {
        Object.assign(globalThis, {
            document: prevDocument,
            window: prevWindow,
            HTMLTextAreaElement: prevTextarea,
            HTMLElement: prevElement,
            Node: prevNode,
        });
        await win.happyDOM.close();
    });
}

async function flush(): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
}

function makeApi(stageComment: NonNullable<ReviewApi["stageComment"]>): ReviewApi {
    return {
        load: async () => ({ ok: true, value: review }),
        refresh: async () => ({ ok: true, value: review }),
        analyze: async () => ({ ok: true, value: analysis }),
        loadDiff: async (filePath) => ({
            ok: true,
            value: {
                pullRequestUrl: review.url,
                selectedFile: filePath,
                patch,
                filePatches: [{ path: filePath, patch }],
                includedFiles: 1,
                totalFiles: 1,
                omittedFiles: 0,
                truncated: false,
                note: null,
            },
        }),
        stageComment,
    };
}

test("DOM: keeps h2 PR title, h3 change title, dropdown outside top header, and inline line-anchored implications", async () => {
    await withDom(async (root) => {
        const baseApi = makeApi(async () => ({ ok: true, value: undefined }));
        const api: ReviewApi = {
            ...baseApi,
            analyze: async () => ({
                ok: true,
                value: {
                    ...analysis,
                    changes: [{
                        ...analysis.changes[0]!,
                        implications: [
                            {
                                text: "Callers reading oldLine must switch to newLineA.",
                                filePath: "src/app.ts",
                                evidence: "+const newLineA = 2;",
                            },
                            "Cross-cutting note without a single line.",
                        ],
                    }],
                },
            }),
        };
        const viewModel = createReviewViewModel(api);
        const unmount = mountReviewView(root, viewModel);
        await viewModel.load();
        await flush();

        assert.equal(root.querySelector("h2.pr-title")?.textContent, review.title);
        assert.equal(root.querySelector(".review-assessment-title"), null);
        assert.equal(root.querySelector(".review-assessment-summary")?.textContent, analysis.summary);
        assert.equal(root.querySelector(".review-effort.review-effort-moderate")?.textContent, `Review effort: ${analysis.reviewEffort}`);
        assert.equal(
            root.querySelector(".review-effort-rationale")?.textContent,
            `Review effort: ${analysis.reviewEffort} ${analysis.reviewEffortRationale}`,
        );
        assert.equal(root.querySelector(".stats"), null);
        assert.equal(root.querySelector(".secondary-context"), null);
        assert.equal(root.querySelector("h3.change-title")?.textContent, "Update constants");
        assert.equal(root.querySelector(".changed-files"), null);
        assert.equal(root.querySelector(".change-summary")?.textContent, "Changes+2−1");
        assert.equal(root.querySelector(".snippet-heading a")?.textContent, "src/app.ts");
        const changeSelect = root.querySelector('select[aria-label="Jump to a prioritized change"]');
        assert.ok(changeSelect);
        assert.equal(changeSelect.closest(".review-header"), null);
        assert.equal(root.querySelector(".change-switcher .change-switcher-label")?.textContent, "Changes");
        const patchContext = root.querySelector<HTMLElement>(".patch-context");
        assert.ok(patchContext);
        assert.equal(patchContext.closest("section"), null);
        const inlineImplication = patchContext.querySelector<HTMLElement>(".inline-implication-card");
        assert.ok(inlineImplication);
        assert.match(inlineImplication.textContent ?? "", /Callers reading oldLine must switch to newLineA\./);
        assert.equal(inlineImplication.querySelector(".inline-comment-range-pill")?.textContent, "Line 11");
        assert.ok(patchContext.querySelector('.patch-line[data-diff-line-index="3"].patch-line-annotated-implication'));
        assert.ok(root.querySelector(".change-sticky .change-title"));
        assert.ok(root.querySelector(".change-sticky .diff-bar"));
        assert.equal(root.querySelector(".implications-panel"), null);
        assert.ok(Array.from(root.querySelectorAll("button")).some((button) => button.textContent === "Refresh"));
        unmount();
    });
});

test("DOM: shows implications and findings only inline in their matching file", async () => {
    await withDom(async (root) => {
        const api: ReviewApi = {
            ...makeApi(async () => ({ ok: true, value: undefined })),
            analyze: async () => ({
                ok: true,
                value: {
                    ...analysis,
                    changes: [{
                        ...analysis.changes[0]!,
                        filePaths: ["src/app.ts", "src/app.mjs"],
                        implications: [
                            {
                                text: "Compiled output note should appear inline on its own file.",
                                filePath: "src/app.mjs",
                                evidence: "+const newLineA = 2;",
                            },
                        ],
                        findings: [{
                            severity: "medium",
                            title: "Compiled output finding",
                            explanation: "This issue is in the compiled output.",
                            filePath: "src/app.mjs",
                            evidence: "+const newLineA = 2;",
                        }],
                    }],
                },
            }),
        };
        const viewModel = createReviewViewModel(api);
        const unmount = mountReviewView(root, viewModel);
        await viewModel.load();
        await flush();

        assert.equal(root.querySelector(".implications-panel"), null);
        assert.equal(root.querySelector(".inline-implication-card"), null);
        assert.equal(root.querySelector(".inline-finding-card"), null);
        assert.equal(root.querySelector(".finding"), null);
        assert.equal(root.querySelector(".findings-section"), null);

        const nextButton = Array.from(root.querySelectorAll<HTMLButtonElement>("button"))
            .find((button) => button.textContent === "Next");
        assert.ok(nextButton);
        nextButton.click();
        await flush();

        assert.equal(root.querySelector(".snippet-heading a")?.textContent, "src/app.mjs");
        assert.match(
            root.querySelector(".inline-implication-card")?.textContent ?? "",
            /Compiled output note should appear inline on its own file\./,
        );
        assert.match(
            root.querySelector(".inline-finding-card")?.textContent ?? "",
            /Compiled output finding/,
        );
        assert.equal(root.querySelector(".findings-section"), null);
        assert.equal(root.querySelector(".implications-panel"), null);
        unmount();
    });
});

test("DOM: staging replaces composer with hardened Pending cards and keeps multiple comments visible", async () => {
    await withDom(async (root) => {
        const viewModel = createReviewViewModel(makeApi(async () => ({ ok: true, value: undefined })));
        const unmount = mountReviewView(root, viewModel);
        await viewModel.load();
        await flush();

        // Click line index 3 (+const newLineA = 2;), type a comment, and click Send to PR.
        root.querySelector<HTMLButtonElement>('.patch-line[data-diff-line-index="3"] .patch-select-button')?.click();
        const textarea1 = root.querySelector<HTMLTextAreaElement>(".inline-comment-input");
        assert.ok(textarea1);
        textarea1.value = "First pending comment";
        textarea1.dispatchEvent(new window.Event("input", { bubbles: true }));
        const send1 = Array.from(root.querySelectorAll<HTMLButtonElement>(".inline-comment-actions button"))
            .find((b) => b.textContent === "Send to PR");
        assert.ok(send1);
        send1.click();
        await flush();

        // Composer is replaced by a hardened read-only Pending card.
        assert.equal(root.querySelector(".inline-comment-box"), null);
        assert.equal(root.querySelectorAll(".inline-comment-card").length, 1);
        assert.equal(root.querySelector(".inline-comment-badge-pending")?.textContent, "Pending");
        assert.equal(root.querySelector(".inline-comment-body")?.textContent, "First pending comment");

        // Stage a second comment on line index 2 (-const oldLine = 2;).
        root.querySelector<HTMLButtonElement>('.patch-line[data-diff-line-index="2"] .patch-select-button')?.click();
        const textarea2 = root.querySelector<HTMLTextAreaElement>(".inline-comment-input");
        assert.ok(textarea2);
        assert.equal(textarea2.value, "");
        textarea2.value = "Second pending comment";
        textarea2.dispatchEvent(new window.Event("input", { bubbles: true }));
        const send2 = Array.from(root.querySelectorAll<HTMLButtonElement>(".inline-comment-actions button"))
            .find((b) => b.textContent === "Send to PR");
        assert.ok(send2);
        send2.click();
        await flush();

        // Both hardened cards remain visible in the diff.
        const bodies = Array.from(root.querySelectorAll(".inline-comment-card .inline-comment-body"))
            .map((node) => node.textContent);
        assert.deepEqual(bodies, ["Second pending comment", "First pending comment"]);
        unmount();
    });
});

test("DOM: Cancel discards draft so opening another line shows a blank composer, while errors retain draft", async () => {
    await withDom(async (root) => {
        const viewModel = createReviewViewModel(makeApi(async () => ({ ok: false, error: "GitHub rejected staging." })));
        const unmount = mountReviewView(root, viewModel);
        await viewModel.load();
        await flush();

        // Type a draft, then click Cancel.
        root.querySelector<HTMLButtonElement>('.patch-line[data-diff-line-index="3"] .patch-select-button')?.click();
        const textarea1 = root.querySelector<HTMLTextAreaElement>(".inline-comment-input");
        assert.ok(textarea1);
        textarea1.value = "Draft to cancel";
        textarea1.dispatchEvent(new window.Event("input", { bubbles: true }));
        const cancel = Array.from(root.querySelectorAll<HTMLButtonElement>(".inline-comment-actions button"))
            .find((b) => b.textContent === "Cancel");
        assert.ok(cancel);
        cancel.click();
        assert.equal(root.querySelector(".inline-comment-box"), null);

        // Opening another line shows a clean empty textarea.
        root.querySelector<HTMLButtonElement>('.patch-line[data-diff-line-index="4"] .patch-select-button')?.click();
        const textarea2 = root.querySelector<HTMLTextAreaElement>(".inline-comment-input");
        assert.ok(textarea2);
        assert.equal(textarea2.value, "");

        // Typing on one line then directly clicking a different line starts a blank composer.
        textarea2.value = "Draft on line 4";
        textarea2.dispatchEvent(new window.Event("input", { bubbles: true }));
        root.querySelector<HTMLButtonElement>('.patch-line[data-diff-line-index="3"] .patch-select-button')?.click();
        const textarea3 = root.querySelector<HTMLTextAreaElement>(".inline-comment-input");
        assert.ok(textarea3);
        assert.equal(textarea3.value, "");

        // Failed Send to PR preserves editable draft and renders error status.
        textarea3.value = "Keep on failure";
        textarea3.dispatchEvent(new window.Event("input", { bubbles: true }));
        const send = Array.from(root.querySelectorAll<HTMLButtonElement>(".inline-comment-actions button"))
            .find((b) => b.textContent === "Send to PR");
        assert.ok(send);
        send.click();
        await flush();

        assert.equal(root.querySelector(".inline-comment-card"), null);
        assert.equal(root.querySelector<HTMLTextAreaElement>(".inline-comment-input")?.value, "Keep on failure");
        assert.equal(root.querySelector(".inline-comment-status-error")?.textContent, "GitHub rejected staging.");
        unmount();
    });
});

test("DOM: disables Send to PR and directs to GitHub for truncated patches", async () => {
    await withDom(async (root) => {
        const baseApi = makeApi(async () => ({ ok: true, value: undefined }));
        const api: ReviewApi = {
            ...baseApi,
            loadDiff: async (filePath) => {
                const result = await baseApi.loadDiff(filePath);
                return result.ok ? { ok: true, value: { ...result.value, truncated: true } } : result;
            },
        };
        const viewModel = createReviewViewModel(api);
        const unmount = mountReviewView(root, viewModel);
        await viewModel.load();
        await flush();

        root.querySelector<HTMLButtonElement>('.patch-line[data-diff-line-index="3"] .patch-select-button')?.click();
        const send = Array.from(root.querySelectorAll<HTMLButtonElement>(".inline-comment-actions button"))
            .find((b) => b.textContent === "Send to PR");
        assert.ok(send);
        assert.equal(send.disabled, true);
        assert.match(root.querySelector(".inline-comment-status")?.textContent ?? "", /truncated.*GitHub/i);
        unmount();
    });
});

test("DOM: disables Cancel, close button, and Escape while staging is in flight", async () => {
    await withDom(async (root) => {
        let resolveStage: ((result: { ok: true; value: undefined }) => void) | undefined;
        const viewModel = createReviewViewModel(makeApi(() => new Promise((resolve) => {
            resolveStage = resolve;
        })));
        const unmount = mountReviewView(root, viewModel);
        await viewModel.load();
        await flush();

        root.querySelector<HTMLButtonElement>('.patch-line[data-diff-line-index="3"] .patch-select-button')?.click();
        const textarea = root.querySelector<HTMLTextAreaElement>(".inline-comment-input");
        assert.ok(textarea);
        textarea.value = "In-flight comment";
        textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
        const send = Array.from(root.querySelectorAll<HTMLButtonElement>(".inline-comment-actions button"))
            .find((b) => b.textContent === "Send to PR");
        assert.ok(send);
        send.click();

        const cancel = Array.from(root.querySelectorAll<HTMLButtonElement>(".inline-comment-actions button"))
            .find((b) => b.textContent === "Cancel");
        const close = root.querySelector<HTMLButtonElement>(".inline-comment-close");
        assert.equal(cancel?.disabled, true);
        assert.equal(close?.disabled, true);

        root.querySelector<HTMLTextAreaElement>(".inline-comment-input")?.dispatchEvent(
            new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
        assert.ok(root.querySelector(".inline-comment-box"));

        resolveStage?.({ ok: true, value: undefined });
        await flush();
        assert.equal(root.querySelector(".inline-comment-box"), null);
        assert.equal(root.querySelectorAll(".inline-comment-card").length, 1);
        unmount();
    });
});
