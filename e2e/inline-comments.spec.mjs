import { expect, test } from "@playwright/test";

test.describe("Inline diff comments", () => {
    test("stages multiple comments as hardened Pending cards and clears draft on Cancel", async ({ page }) => {
        await page.goto("/");

        // Wait for the first diff snippet to render commentable added lines.
        const addedLines = page.locator(".patch-line-added .patch-select-button");
        await expect(addedLines.first()).toBeVisible();
        const addedCount = await addedLines.count();
        expect(addedCount).toBeGreaterThanOrEqual(3);

        // 1. Click first added line, type a comment, and Send to PR.
        await addedLines.nth(0).click();
        const textarea = page.locator(".inline-comment-input");
        await expect(textarea).toBeVisible();
        await textarea.fill("First inline review comment");
        await page.getByRole("button", { name: "Send to PR" }).click();

        // Composer is replaced by a hardened Pending card (no editable textarea left).
        await expect(page.locator(".inline-comment-box")).toHaveCount(0);
        const cards = page.locator(".inline-comment-card");
        await expect(cards).toHaveCount(1);
        await expect(cards.first().locator(".inline-comment-badge-pending")).toHaveText("Pending");
        await expect(cards.first().locator(".inline-comment-body")).toHaveText("First inline review comment");
        await expect(cards.first().getByRole("link", { name: "View on GitHub" })).toBeVisible();

        // 2. Select two adjacent added lines in the SAME hunk for a true multi-line comment and verify the POST body.
        const firstAdjacentAdded = page.locator(".patch-line-added:has(+ .patch-line-added)").first();
        await expect(firstAdjacentAdded).toBeVisible();
        const firstAdjacentIdx = Number(await firstAdjacentAdded.getAttribute("data-diff-line-index"));
        const secondAdjacentAdded = page.locator(`.patch-line[data-diff-line-index="${firstAdjacentIdx + 1}"] .patch-select-button`);
        await firstAdjacentAdded.locator(".patch-select-button").click();
        await secondAdjacentAdded.click({ modifiers: ["Shift"] });
        await expect(textarea).toBeVisible();
        await expect(textarea).toHaveValue("");
        await textarea.fill("Second multi-line comment");
        const [stageRequest] = await Promise.all([
            page.waitForRequest((req) => req.url().endsWith("/api/stage-comment") && req.method() === "POST"),
            page.getByRole("button", { name: "Send to PR" }).click(),
        ]);
        const stagePayload = stageRequest.postDataJSON();
        expect(stagePayload.startIndex).toBe(firstAdjacentIdx);
        expect(stagePayload.endIndex).toBe(firstAdjacentIdx + 1);
        expect(typeof stagePayload.patchId).toBe("string");
        expect(stagePayload.patchId.length).toBeGreaterThan(0);

        // Both hardened cards remain visible in the same file.
        await expect(page.locator(".inline-comment-box")).toHaveCount(0);
        await expect(cards).toHaveCount(2);
        await expect(cards.nth(0).locator(".inline-comment-body")).toHaveText("First inline review comment");
        await expect(cards.nth(1).locator(".inline-comment-body")).toHaveText("Second multi-line comment");

        // 3. Open a new box, type text, click Cancel, then open another line -> blank textarea.
        await addedLines.nth(0).click();
        await expect(textarea).toHaveValue("");
        await textarea.fill("Cancelled draft text");
        await page.getByRole("button", { name: "Cancel" }).click();
        await expect(page.locator(".inline-comment-box")).toHaveCount(0);

        await addedLines.nth(1).click();
        await expect(textarea).toBeVisible();
        await expect(textarea).toHaveValue("");

        // 4. Type text on one line, then directly click another line (without Cancel) -> blank textarea.
        await textarea.fill("Draft on line 1");
        await addedLines.nth(0).click();
        await expect(textarea).toBeVisible();
        await expect(textarea).toHaveValue("");
    });

    test("keeps editable draft on staging failure and disables Send to PR for mixed-side ranges", async ({ page }) => {
        await page.route("**/api/stage-comment", async (route) => {
            await route.fulfill({
                status: 503,
                contentType: "application/json",
                body: JSON.stringify({ error: "Simulated GitHub staging failure." }),
            });
        });

        await page.goto("/");

        const addedLines = page.locator(".patch-line-added .patch-select-button");
        await expect(addedLines.first()).toBeVisible();

        // Failed staging retains editable textarea and shows error status.
        await addedLines.nth(0).click();
        const textarea = page.locator(".inline-comment-input");
        await textarea.fill("Draft that must survive failure");
        await page.getByRole("button", { name: "Send to PR" }).click();

        await expect(page.locator(".inline-comment-card")).toHaveCount(0);
        await expect(textarea).toHaveValue("Draft that must survive failure");
        await expect(page.locator(".inline-comment-status-error")).toHaveText("Simulated GitHub staging failure.");

        // Mixed-side range (adjacent removed + added line in the same hunk) disables Send to PR.
        const mixedPair = page.locator(".patch-line-removed:has(+ .patch-line-added)").first();
        if (await mixedPair.count() > 0) {
            const removedIdx = await mixedPair.getAttribute("data-diff-line-index");
            const nextAdded = page.locator(`.patch-line[data-diff-line-index="${Number(removedIdx) + 1}"] .patch-select-button`);
            await mixedPair.locator(".patch-select-button").click();
            await nextAdded.click({ modifiers: ["Shift"] });
            await expect(page.getByRole("button", { name: "Send to PR" })).toBeDisabled();
        }
    });
});
