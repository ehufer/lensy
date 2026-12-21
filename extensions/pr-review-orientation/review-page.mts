import { readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";

const viewModules = new Map<string, URL>([
    ["/review-api.mjs", new URL("./review-api.mjs", import.meta.url)],
    ["/review-contract.mjs", new URL("./review-contract.mjs", import.meta.url)],
    ["/review-diff.mjs", new URL("./review-diff.mjs", import.meta.url)],
    ["/review-ui.mjs", new URL("./review-ui.mjs", import.meta.url)],
    ["/review-view-model.mjs", new URL("./review-view-model.mjs", import.meta.url)],
    ["/review-view.mjs", new URL("./review-view.mjs", import.meta.url)],
]);

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Interactive PR Review</title>
    <style>
      :root { --status-bar-color: var(--background-color-default, #fff); }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 24px;
        background: var(--background-color-default, #fff);
        color: var(--text-color-default, #1f2328);
        font: var(--text-body-medium, 14px)/var(--leading-body-medium, 20px) var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      }
      main { max-width: 1080px; margin: 0 auto; }
      header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 24px; }
      h1 { margin: 0 0 6px; font-size: var(--text-title-large, 26px); line-height: 1.2; }
      h2 { margin: 0 0 14px; font-size: 16px; line-height: 1.35; }
      p { margin: 0; color: var(--text-color-muted, #656d76); }
      section { margin: 18px 0; padding: 18px; border: 1px solid var(--border-color-default, #d1d9e0); border-radius: 10px; background: var(--background-color-default, #fff); }
      a { color: var(--true-color-blue, #0969da); text-decoration: none; }
      a:hover { text-decoration: underline; }
      button { padding: 7px 12px; border: 1px solid var(--border-color-default, #d1d9e0); border-radius: 7px; color: inherit; background: var(--background-color-default, #fff); font: inherit; cursor: pointer; }
      button:disabled { opacity: .6; cursor: wait; }
      .eyebrow { margin-bottom: 5px; font-size: 12px; color: var(--text-color-muted, #656d76); }
      .meta, .stats, .file-stats { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; }
      .meta { margin-top: 9px; color: var(--text-color-muted, #656d76); }
      .stats { margin-top: 18px; }
      .stat { min-width: 105px; }
      .stat strong { display: block; font-size: 20px; font-variant-numeric: tabular-nums; }
      .stat span, .muted { color: var(--text-color-muted, #656d76); font-size: 12px; }
      .description { white-space: pre-wrap; overflow-wrap: anywhere; }
      .cue-list { display: grid; gap: 10px; padding: 0; margin: 14px 0 0; list-style: none; }
      .cue { padding: 11px 12px; border-left: 3px solid var(--true-color-orange, #bf8700); background: var(--background-color-muted, #f6f8fa); border-radius: 4px; }
      .cue strong { display: block; margin-bottom: 3px; }
      .change-map { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
      .map-group { padding: 12px; border: 1px solid var(--border-color-default, #d1d9e0); border-radius: 8px; }
      .map-group strong { display: block; overflow-wrap: anywhere; }
      .file-list { display: grid; }
      .file { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 9px 0; border-top: 1px solid var(--border-color-default, #d1d9e0); }
      .file:first-child { border-top: 0; }
      .file a { min-width: 0; overflow-wrap: anywhere; font-family: var(--font-mono, monospace); font-size: 12px; }
      .file-stats { flex-shrink: 0; font-size: 12px; font-variant-numeric: tabular-nums; }
      .added { color: var(--true-color-green, #1a7f37); }
      .removed { color: var(--true-color-red, #cf222e); }
      .error, .refresh-error { padding: 14px; border: 1px solid var(--true-color-red-muted, #ffebe9); border-radius: 8px; background: var(--true-color-red-muted, #ffebe9); }
      .empty { color: var(--text-color-muted, #656d76); }
      .review-summary { font-size: 15px; line-height: 1.55; }
      .review-nav { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 14px 0; }
      .change-count { text-align: center; font-variant-numeric: tabular-nums; }
      .priority { display: inline-flex; align-items: center; border-radius: 999px; padding: 3px 9px; font-size: 11px; font-weight: 600; text-transform: uppercase; }
      .priority-high { color: var(--true-color-red, #cf222e); background: var(--true-color-red-muted, #ffebe9); }
      .priority-medium { color: var(--true-color-orange, #9a6700); background: var(--background-color-muted, #fff8c5); }
      .priority-low { color: var(--text-color-muted, #656d76); background: var(--background-color-muted, #f6f8fa); }
      .implications, .findings { display: grid; gap: 10px; }
      .change-path { font-family: var(--font-mono, monospace); font-size: 12px; }
      .snippet-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; overflow-wrap: anywhere; }
      .patch-panel { min-width: 0; }
      .finding { padding: 12px; border: 1px solid var(--border-color-default, #d1d9e0); border-radius: 8px; }
      .finding-heading { display: flex; align-items: center; gap: 9px; margin-bottom: 5px; }
      .finding-evidence { display: block; margin: 10px 0; padding: 10px; overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; border-radius: 6px; background: var(--background-color-muted, #f6f8fa); font-family: var(--font-mono, monospace); font-size: 12px; }
      .patch-context { max-height: 440px; overflow: auto; padding: 8px 0; border-radius: 6px; background: var(--background-color-muted, #f6f8fa); font-family: var(--font-mono, monospace); font-size: 12px; line-height: 1.55; white-space: pre; }
      .patch-line { display: grid; grid-template-columns: 4.5em 4.5em max-content; min-width: max-content; }
      .patch-line-number { padding: 0 10px; color: var(--text-color-muted, #656d76); text-align: right; user-select: none; }
      .patch-code { display: block; min-width: 100%; padding: 0 12px; }
      .patch-line-added { background: var(--true-color-green-muted, #dafbe1); }
      .patch-line-removed { background: var(--true-color-red-muted, #ffebe9); }
      .patch-line-hunk { color: var(--text-color-muted, #656d76); background: var(--background-color-default, #fff); }
      .patch-marker { display: inline-block; width: 1ch; font-weight: 700; }
      .patch-line-added .patch-marker { color: var(--true-color-green, #1a7f37); }
      .patch-line-removed .patch-marker { color: var(--true-color-red, #cf222e); }
      .syntax-comment { color: #6e7781; }
      .syntax-string { color: #0a3069; }
      .syntax-number { color: #0550ae; }
      .syntax-keyword { color: #cf222e; }
      .syntax-type { color: #8250df; }
      .syntax-operator { color: #57606a; }
      @media (prefers-color-scheme: dark) {
        .patch-line-added { background: var(--true-color-green-muted, #0f2d1f); }
        .patch-line-removed { background: var(--true-color-red-muted, #3d1618); }
        .patch-line-hunk { background: var(--background-color-default, #0d1117); }
        .syntax-comment { color: #8b949e; }
        .syntax-string { color: #a5d6ff; }
        .syntax-number { color: #79c0ff; }
        .syntax-keyword { color: #ff7b72; }
        .syntax-type { color: #d2a8ff; }
        .syntax-operator { color: #c9d1d9; }
      }
      .review-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 14px; }
      .analysis-note { margin-top: 10px; font-size: 12px; }
      details { margin-top: 12px; }
      details > summary { cursor: pointer; color: var(--text-color-muted, #656d76); }
      @media (max-width: 560px) { body { padding: 16px; } header { align-items: flex-start; } .file { align-items: flex-start; flex-direction: column; gap: 4px; } .review-nav, .snippet-heading { align-items: stretch; } .snippet-heading { flex-direction: column; } }
    </style>
  </head>
  <body>
    <div id="app" aria-live="polite"></div>
    <script type="module" src="/review-ui.mjs"></script>
  </body>
</html>`;

/** Serves the canvas page and its compiled view modules; resolves false when the path is not a page asset. */
export async function serveReviewPage(
    method: string | undefined,
    pathname: string,
    response: ServerResponse,
): Promise<boolean> {
    if (method !== "GET") return false;

    if (pathname === "/") {
        response.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
        });
        response.end(html);
        return true;
    }

    const moduleUrl = viewModules.get(pathname);
    if (!moduleUrl) return false;
    try {
        const source = await readFile(moduleUrl, "utf8");
        response.writeHead(200, {
            "Content-Type": "text/javascript; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        });
        response.end(source);
    } catch (error) {
        const detail = error instanceof Error ? error.message : "Unknown filesystem error.";
        response.writeHead(500, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        });
        response.end(JSON.stringify({ error: `A compiled canvas module could not be loaded: ${detail}` }));
    }
    return true;
}
