import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const license = (await readFile(new URL("../node_modules/highlight.js/LICENSE", import.meta.url), "utf8")).trim();
const banner = [
    "/*!",
    " * Bundles highlight.js (https://highlightjs.org/)",
    " *",
    ...license.split("\n").map((line) => (line.length > 0 ? ` * ${line}` : " *")),
    " */",
].join("\n");

await build({
    entryPoints: ["scripts/syntax-highlighter-entry.mts"],
    bundle: true,
    format: "esm",
    minify: true,
    banner: { js: banner },
    outfile: "extensions/pr-review-orientation/syntax-highlighter.mjs",
});
