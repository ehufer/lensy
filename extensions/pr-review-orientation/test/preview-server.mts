import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { serveReviewPage } from "../review-page.mjs";
import { createPreviewService, previewStates, type PreviewState } from "./preview-service.mjs";
import { listFixtureNames, loadFixture } from "./review-fixtures.mjs";

const usage = `Usage: npm run preview -- [fixture] [--state <state>] [--port <port>] [--delay <ms>]

  fixture   Name of a file in test/fixtures without ".json" (default: the first one)
  --state   ${previewStates.join(" | ")} (default: ready)
  --port    Port to listen on (default: 4173)
  --delay   Milliseconds to wait before each API response (default: 0)`;

function fail(message: string): never {
    console.error(`${message}\n\n${usage}`);
    process.exit(1);
}

function readNumber(value: string, label: string): number {
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= 0 ? number : fail(`${label} must be a non-negative integer.`);
}

const { values, positionals } = (() => {
    try {
        return parseArgs({
            allowPositionals: true,
            options: {
                state: { type: "string", default: "ready" },
                port: { type: "string", default: "4173" },
                delay: { type: "string", default: "0" },
                help: { type: "boolean", short: "h", default: false },
            },
        });
    } catch (error) {
        return fail(error instanceof Error ? error.message : "Invalid arguments.");
    }
})();

if (values.help) {
    console.log(usage);
    process.exit(0);
}

const state = previewStates.find((candidate): candidate is PreviewState => candidate === values.state)
    ?? fail(`Unknown state "${values.state}".`);
const port = readNumber(values.port, "--port");
const delay = readNumber(values.delay, "--delay");
const name = positionals[0] ?? (await listFixtureNames())[0] ?? fail("No fixtures were found in test/fixtures.");
const fixture = await loadFixture(name).catch((error: unknown) =>
    fail(error instanceof Error ? error.message : "The fixture could not be loaded."));
const service = createPreviewService(fixture, state);

const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (await serveReviewPage(request.method, url.pathname, response)) return;

    if (delay > 0) await sleep(delay);
    const result = await service(request.method ?? "GET", url) ?? { status: 404, body: { error: "Not found." } };
    response.writeHead(result.status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    response.end(JSON.stringify(result.body));
});

server.once("error", (error) => fail(`The preview server could not start: ${error.message}`));
server.listen(port, "127.0.0.1", () => {
    console.log(`Previewing fixture "${fixture.name}" (state: ${state}) at http://127.0.0.1:${port}/`);
});
