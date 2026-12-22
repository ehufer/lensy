import { readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";

const viewModules = new Map<string, URL>([
    ["/review-api.mjs", new URL("./review-api.mjs", import.meta.url)],
    ["/review-contract.mjs", new URL("./review-contract.mjs", import.meta.url)],
    ["/review-diff.mjs", new URL("./review-diff.mjs", import.meta.url)],
    ["/review-ui.mjs", new URL("./review-ui.mjs", import.meta.url)],
    ["/review-view-model.mjs", new URL("./review-view-model.mjs", import.meta.url)],
    ["/review-view.mjs", new URL("./review-view.mjs", import.meta.url)],
    ["/syntax-highlighter.mjs", new URL("./syntax-highlighter.mjs", import.meta.url)],
]);

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Interactive PR Review</title>
    <style>
      /* Host theme variables win; the fallbacks follow the browser's color scheme so the page is readable standalone. */
      :root {
        --review-bg: var(--background-color-default, #fff);
        --review-bg-muted: var(--background-color-muted, #f6f8fa);
        --review-bg-attention: var(--background-color-muted, #fff8c5);
        --review-fg: var(--text-color-default, #1f2328);
        --review-fg-muted: var(--text-color-muted, #656d76);
        --review-border: var(--border-color-default, #d1d9e0);
        --review-blue: var(--true-color-blue, #0969da);
        --review-orange: var(--true-color-orange, #bf8700);
        --review-orange-text: var(--true-color-orange, #9a6700);
        --review-green: var(--true-color-green, #1a7f37);
        --review-red: var(--true-color-red, #cf222e);
        --review-green-muted: var(--true-color-green-muted, #dafbe1);
        --review-red-muted: var(--true-color-red-muted, #ffebe9);
        --review-blue-muted: var(--true-color-blue-muted, rgba(9, 105, 218, 0.14));
        --review-focus: var(--color-focus-outline, var(--review-blue));
        --status-bar-color: var(--review-bg);
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --review-bg: var(--background-color-default, #0d1117);
          --review-bg-muted: var(--background-color-muted, #161b22);
          --review-bg-attention: var(--background-color-muted, #3a2d0c);
          --review-fg: var(--text-color-default, #e6edf3);
          --review-fg-muted: var(--text-color-muted, #8b949e);
          --review-border: var(--border-color-default, #30363d);
          --review-blue: var(--true-color-blue, #58a6ff);
          --review-orange: var(--true-color-orange, #d29922);
          --review-orange-text: var(--true-color-orange, #d29922);
          --review-green: var(--true-color-green, #3fb950);
          --review-red: var(--true-color-red, #f85149);
          --review-green-muted: var(--true-color-green-muted, #0f2d1f);
          --review-red-muted: var(--true-color-red-muted, #3d1618);
          --review-blue-muted: var(--true-color-blue-muted, rgba(88, 166, 255, 0.18));
        }
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 0;
        background: var(--review-bg);
        color: var(--review-fg);
        font: var(--text-body-medium, 14px)/var(--leading-body-medium, 20px) var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      }
      main { width: 100%; max-width: none; margin: 0; }
      .state-shell { padding: 24px; }
      header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 24px; }
      h1 { margin: 0 0 6px; font-size: var(--text-title-large, 26px); line-height: 1.2; }
      h2 { margin: 0 0 14px; font-size: 16px; line-height: 1.35; }
      p { margin: 0; color: var(--review-fg-muted); }
      section { margin: 18px 0; padding: 18px; border: 1px solid var(--review-border); border-radius: 10px; background: var(--review-bg); }
      .review-header { padding: 14px 24px; border-bottom: 1px solid var(--review-border); background: var(--review-bg-subtle); }
      .review-header-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
      .review-header-row > button { padding: 5px 11px; font-size: 12px; flex-shrink: 0; }
      .review-workspace { margin: 8px 0 0; padding: 0; border: 0; border-radius: 0; background: transparent; }
      .pr-context { display: flex; align-items: center; gap: 12px; min-width: 0; flex: 1 1 auto; }
      .pr-title { min-width: 0; margin: 0; overflow: hidden; color: var(--review-fg); font-size: 18px; font-weight: 600; line-height: 1.3; letter-spacing: -0.01em; text-overflow: ellipsis; white-space: nowrap; }
      .change-summary { display: inline-flex; flex: 0 0 auto; align-items: center; gap: 7px; padding: 3px 10px; border: 1px solid var(--review-border); border-radius: 999px; background: var(--review-bg); font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .change-switcher { padding: 12px 24px 0; }
      .change-select { width: 100%; max-width: 520px; padding: 6px 10px; font-size: 13px; color: var(--review-fg); }
      .change-view { display: block; }
      .change-sticky { position: sticky; top: 0; z-index: 10; background: var(--review-bg); border-bottom: 1px solid var(--review-border); box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12); }
      @media (prefers-color-scheme: dark) {
        .change-sticky { box-shadow: 0 8px 22px rgba(0, 0, 0, 0.34); }
      }
      .change-overview { padding: 12px 24px 12px; }
      .change-kicker { display: flex; align-items: center; gap: 10px; margin-bottom: 5px; }
      .change-step-label { font-size: 12px; font-weight: 500; color: var(--review-fg-muted); font-variant-numeric: tabular-nums; }
      .change-title { margin: 0 0 4px; max-width: 72ch; font-size: 16px; font-weight: 600; line-height: 1.35; color: var(--review-fg); }
      .general-implications-wrap { padding: 12px 24px 4px; }
      .implications-panel { max-width: 76ch; padding: 10px 14px; border-left: 3px solid var(--review-blue); border-radius: 0 6px 6px 0; background: var(--review-bg-muted); }
      .implications-heading { margin: 0 0 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--review-blue); }
      .implications { display: grid; gap: 6px; margin: 0; padding-left: 18px; color: var(--review-fg); font-size: 13.5px; line-height: 1.5; }
      .implications li::marker { color: var(--review-blue); }
      .diff-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 7px 24px; border-top: 1px solid var(--review-border); background: var(--review-bg-muted); }
      .inline-notes-pill { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 999px; background: var(--review-blue-muted); color: var(--review-blue); font-size: 11px; font-weight: 600; white-space: nowrap; }
      .inline-annotation-card { position: sticky; left: 16px; max-width: min(72ch, calc(100vw - 48px)); margin: 8px 16px; border: 1px solid var(--review-border); border-left: 3px solid var(--review-blue); border-radius: 8px; background: var(--review-bg-subtle); font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif); font-size: 13px; line-height: 1.5; white-space: normal; overflow: hidden; }
      .inline-finding-card { border-left-color: var(--review-orange); }
      .inline-annotation-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 12px; border-bottom: 1px solid var(--review-border); background: var(--review-bg-muted); flex-wrap: wrap; }
      .inline-annotation-meta { display: inline-flex; align-items: center; gap: 8px; }
      .inline-annotation-source { font-size: 12px; font-weight: 600; color: var(--review-fg); }
      .inline-annotation-badge { display: inline-flex; align-items: center; border-radius: 999px; padding: 2px 8px; font-size: 11px; font-weight: 600; text-transform: uppercase; }
      .inline-annotation-badge-implication { color: var(--review-blue); background: var(--review-blue-muted); }
      .inline-annotation-body { padding: 10px 12px; }
      .inline-annotation-title { display: block; margin-bottom: 4px; color: var(--review-fg); font-size: 13px; font-weight: 600; }
      .inline-implication-body { margin: 0; color: var(--review-fg); font-size: 13px; line-height: 1.5; }
      .change-empty { padding: 16px 24px; }
      .findings-section { padding: 18px 24px 28px; }
      .findings-heading { margin: 0 0 10px; font-size: 12px; font-weight: 600; color: var(--review-fg-muted); text-transform: uppercase; letter-spacing: 0.05em; }
      a { color: var(--review-blue); text-decoration: none; }
      a:hover { text-decoration: underline; }
      button { padding: 7px 12px; border: 1px solid var(--review-border); border-radius: 7px; color: inherit; background: var(--review-bg); font: inherit; cursor: pointer; }
      select { max-width: 100%; padding: 4px 8px; border: 1px solid var(--review-border); border-radius: 7px; color: inherit; background: var(--review-bg); font: inherit; }
      button:disabled { opacity: .6; cursor: wait; }
      .eyebrow { margin-bottom: 5px; font-size: 12px; color: var(--review-fg-muted); }
      .meta, .stats, .file-stats { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; }
      .meta { margin-top: 9px; color: var(--review-fg-muted); }
      .stats { margin-top: 18px; }
      .stat { min-width: 105px; }
      .stat strong { display: block; font-size: 20px; font-variant-numeric: tabular-nums; }
      .stat span, .muted { color: var(--review-fg-muted); font-size: 12px; }
      .description { white-space: pre-wrap; overflow-wrap: anywhere; }
      .cue-list { display: grid; gap: 10px; padding: 0; margin: 14px 0 0; list-style: none; }
      .cue { padding: 11px 12px; border-left: 3px solid var(--review-orange); background: var(--review-bg-muted); border-radius: 4px; }
      .cue strong { display: block; margin-bottom: 3px; }
      .change-map { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
      .map-group { padding: 12px; border: 1px solid var(--review-border); border-radius: 8px; }
      .map-group strong { display: block; overflow-wrap: anywhere; }
      .file-list { display: grid; }
      .file { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 9px 0; border-top: 1px solid var(--review-border); }
      .file:first-child { border-top: 0; }
      .file a { min-width: 0; overflow-wrap: anywhere; font-family: var(--font-mono, monospace); font-size: 12px; }
      .file-stats { flex-shrink: 0; font-size: 12px; font-variant-numeric: tabular-nums; }
      .added { color: var(--review-green); }
      .removed { color: var(--review-red); }
      .analysis-failure { display: grid; gap: 8px; justify-items: start; }
      .error, .refresh-error { padding: 14px; border: 1px solid var(--review-red-muted); border-radius: 8px; background: var(--review-red-muted); }
      .empty { color: var(--review-fg-muted); }
      .review-summary { max-width: 76ch; color: var(--review-fg); opacity: 0.9; font-size: 14.5px; line-height: 1.6; }
      .review-nav { display: flex; flex: 0 0 auto; align-items: center; gap: 8px; }
      .review-nav button { padding: 4px 10px; font-size: 12px; }
      .change-count { font-size: 12px; color: var(--review-fg-muted); text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .priority { display: inline-flex; align-items: center; border-radius: 999px; padding: 2px 8px; font-size: 11px; font-weight: 600; text-transform: uppercase; }
      .priority-high { color: var(--review-red); background: var(--review-red-muted); }
      .priority-medium { color: var(--review-orange-text); background: var(--review-bg-attention); }
      .priority-low { color: var(--review-fg-muted); background: var(--review-bg-muted); }
      .priority-info { color: var(--review-orange-text); background: var(--review-bg-attention); }
      .findings { display: grid; gap: 10px; }
      .change-path { font-family: var(--font-mono, monospace); font-size: 12px; font-weight: 500; }
      .snippet-heading { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; overflow-wrap: anywhere; }
      .patch-panel { min-width: 0; }
      .patch-panel > .muted, .patch-panel > .empty, .patch-panel > .analysis-note, .patch-panel > .error { padding: 12px 20px; }
      .finding { padding: 12px; border: 1px solid var(--review-border); border-radius: 8px; }
      .finding-heading { display: flex; align-items: center; gap: 9px; margin-bottom: 5px; }
      .finding-evidence { display: block; margin: 10px 0; padding: 10px; overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; border-radius: 6px; background: var(--review-bg-muted); font-family: var(--font-mono, monospace); font-size: 12px; }
      .patch-context { overflow-x: auto; overflow-y: visible; margin: 0; padding: 4px 0; border-bottom: 1px solid var(--review-border); background: var(--review-bg); font-family: var(--font-mono, monospace); font-size: 12px; line-height: 20px; }
      .patch-context-dragging { user-select: none; cursor: default; }
      .patch-context-dragging .patch-select-button { opacity: 0 !important; }
      .patch-line { display: grid; grid-template-columns: 28px 4em 4em minmax(max-content, 1fr); width: max-content; min-width: 100%; min-height: 20px; align-items: center; }
      .patch-gutter { display: flex; align-items: center; justify-content: center; height: 20px; user-select: none; cursor: default; }
      .patch-select-button { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--review-fg-muted); font: 700 13px/1 var(--font-sans, sans-serif); opacity: 0; cursor: default; }
      .patch-line:hover .patch-select-button, .patch-select-button:focus-visible { opacity: 1; }
      .patch-select-button:hover, .patch-select-button:focus-visible { background: var(--review-blue); color: var(--color-white, #fff); }
      .patch-select-button:focus-visible { outline: 2px solid var(--review-focus); outline-offset: 1px; }
      .patch-line-number { height: 20px; padding: 0 8px; line-height: 20px; color: var(--review-fg-muted); text-align: right; user-select: none; cursor: default; }
      .patch-line-selectable .patch-line-number:hover { color: var(--review-fg); }
      .patch-code { display: block; padding: 0 12px; line-height: 20px; white-space: pre; }
      .patch-line-added { background: var(--review-green-muted); }
      .patch-line-removed { background: var(--review-red-muted); }
      .patch-line-hunk { color: var(--review-fg-muted); background: var(--review-bg-muted); }
      .patch-line-annotated-implication { box-shadow: inset 3px 0 0 var(--review-blue); }
      .patch-line-annotated-implication .patch-line-number:not(:empty) { background: var(--review-blue-muted); color: var(--review-blue); font-weight: 600; }
      .patch-line-annotated-finding { box-shadow: inset 3px 0 0 var(--review-orange); }
      .patch-line-annotated-finding .patch-line-number:not(:empty) { background: var(--review-bg-attention); color: var(--review-orange-text); font-weight: 600; }
      .patch-line-selected { background: var(--review-blue-muted); box-shadow: inset 3px 0 0 var(--review-blue); }
      .patch-line-selected .patch-line-number:not(:empty) { background: transparent; color: var(--review-blue); font-weight: 600; }
      .patch-marker { display: inline-block; width: 1ch; font-weight: 700; }
      .patch-line-added .patch-marker { color: var(--review-green); }
      .patch-line-removed .patch-marker { color: var(--review-red); }
      .inline-comment-box { position: sticky; left: 16px; max-width: min(72ch, calc(100vw - 48px)); margin: 8px 16px; padding: 12px; border: 1px solid var(--review-border); border-radius: 8px; background: var(--review-bg); font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif); font-size: var(--text-body-medium, 14px); line-height: var(--leading-body-medium, 20px); white-space: normal; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.14); }
      .inline-comment-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; flex-wrap: wrap; }
      .inline-comment-range { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: var(--font-weight-semibold, 600); color: var(--review-fg); }
      .inline-comment-range-pill { display: inline-block; padding: 2px 8px; border-radius: 999px; background: var(--review-blue-muted); color: var(--review-blue); font-family: var(--font-mono, monospace); font-size: 11px; }
      .inline-comment-input { display: block; width: 100%; min-height: 76px; padding: 8px 10px; border: 1px solid var(--review-border); border-radius: 6px; background: var(--review-bg); color: var(--review-fg); font: inherit; resize: vertical; }
      .inline-comment-input:focus-visible { outline: 2px solid var(--review-focus); outline-offset: 1px; border-color: var(--review-blue); }
      .inline-comment-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 10px; flex-wrap: wrap; }
      .inline-comment-status { flex: 1 1 220px; font-size: 12px; color: var(--review-fg-muted); }
      .inline-comment-status-error { color: var(--review-red); }
      .inline-comment-status-staged { color: var(--review-green); }
      .inline-comment-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .inline-comment-actions button { padding: 5px 10px; font-size: 12px; }
      .inline-comment-actions button:disabled { opacity: .55; cursor: not-allowed; }
      .inline-comment-close { padding: 2px 7px; font-size: 14px; line-height: 1.2; border-color: transparent; background: transparent; color: var(--review-fg-muted); }
      .inline-comment-close:hover { background: var(--review-bg-muted); color: var(--review-fg); }
      .inline-comment-card { position: sticky; left: 16px; max-width: min(72ch, calc(100vw - 48px)); margin: 8px 16px; border: 1px solid var(--review-border); border-radius: 8px; background: var(--review-bg-subtle); font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif); font-size: 13px; white-space: normal; overflow: hidden; }
      .inline-comment-card-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; background: var(--review-bg-muted); border-bottom: 1px solid var(--review-border); flex-wrap: wrap; }
      .inline-comment-badge-pending { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: var(--font-weight-semibold, 600); background: var(--review-amber-muted, rgba(191, 135, 0, .16)); color: var(--review-fg); border: 1px solid rgba(191, 135, 0, .35); }
      .inline-comment-github-link { font-size: 12px; }
      .inline-comment-body { padding: 10px 12px; white-space: pre-wrap; word-break: break-word; color: var(--review-fg); line-height: 1.5; }
      .syntax-comment { color: #6e7781; }
      .syntax-string { color: #0a3069; }
      .syntax-number { color: #0550ae; }
      .syntax-keyword { color: #cf222e; }
      .syntax-type { color: #953800; }
      .syntax-function { color: #8250df; }
      .syntax-tag { color: #116329; }
      .syntax-attr { color: #0550ae; }
      .syntax-operator { color: #57606a; }
      @media (prefers-color-scheme: dark) {
        .syntax-comment { color: #8b949e; }
        .syntax-string { color: #a5d6ff; }
        .syntax-number { color: #79c0ff; }
        .syntax-keyword { color: #ff7b72; }
        .syntax-type { color: #ffa657; }
        .syntax-function { color: #d2a8ff; }
        .syntax-tag { color: #7ee787; }
        .syntax-attr { color: #79c0ff; }
        .syntax-operator { color: #c9d1d9; }
      }
      .review-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 14px; }
      .analysis-note { margin-top: 10px; font-size: 12px; }
      details { margin-top: 12px; }
      details > summary { cursor: pointer; color: var(--review-fg-muted); }
      @media (max-width: 560px) { .review-header, .change-switcher, .change-overview, .general-implications-wrap, .diff-bar, .findings-section { padding-left: 14px; padding-right: 14px; } .review-header-row { align-items: stretch; flex-direction: column; gap: 8px; } .change-select { max-width: none; } .diff-bar { align-items: flex-start; flex-direction: column; } .review-nav { width: 100%; justify-content: space-between; } }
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
    mutationToken = "",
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
        response.end(html.replace("</head>", `<meta name="review-token" content="${mutationToken}"></head>`));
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
