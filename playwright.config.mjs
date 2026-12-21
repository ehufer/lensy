import { defineConfig } from "@playwright/test";

export default defineConfig({
    testDir: "./e2e",
    timeout: 30_000,
    use: {
        baseURL: "http://127.0.0.1:4174",
        headless: true,
    },
    webServer: {
        command: "node extensions/pr-review-orientation/test/preview-server.mjs --port 4174",
        url: "http://127.0.0.1:4174/",
        reuseExistingServer: !process.env.CI,
        timeout: 15_000,
    },
});
