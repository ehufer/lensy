import assert from "node:assert/strict";
import test from "node:test";
import { classifyChangedFiles } from "../changed-files.mjs";

const roles = (paths: readonly string[]) =>
    classifyChangedFiles(paths).map(({ path, role, sourcePath }) => [path, role, sourcePath ?? null]);

test("pairs generated outputs with sources changed alongside them across languages", () => {
    assert.deepEqual(roles([
        "web/app.ts",
        "web/app.js",
        "web/app.d.ts",
        "styles/site.scss",
        "styles/site.css",
        "api/user.proto",
        "api/user.pb.go",
        "api/user_pb2.py",
        "go.mod",
        "go.sum",
    ]), [
        ["web/app.ts", "source", null],
        ["web/app.js", "generated-output", "web/app.ts"],
        ["web/app.d.ts", "generated-output", "web/app.ts"],
        ["styles/site.scss", "source", null],
        ["styles/site.css", "generated-output", "styles/site.scss"],
        ["api/user.proto", "source", null],
        ["api/user.pb.go", "generated-output", "api/user.proto"],
        ["api/user_pb2.py", "generated-output", "api/user.proto"],
        ["go.mod", "source", null],
        ["go.sum", "generated-output", "go.mod"],
    ]);
});

test("follows a source map back to the original source", () => {
    assert.deepEqual(roles(["src/a.mts", "src/a.mjs", "src/a.mjs.map"]).at(-1), ["src/a.mjs.map", "generated-output", "src/a.mts"]);
});

test("keeps an output without its source as reviewable, and ranks generated or recorded data as supporting", () => {
    assert.deepEqual(roles([
        "src/only.mjs",
        "other/package.json",
        "package-lock.json",
        "dist/bundle.js",
        "lib/vendor.min.js",
        "test/fixtures/pr.json",
        "src/__snapshots__/view.test.ts.snap",
        "api/zz_generated.deepcopy.go",
    ]), [
        ["src/only.mjs", "source", null],
        ["other/package.json", "source", null],
        ["package-lock.json", "supporting", null],
        ["dist/bundle.js", "supporting", null],
        ["lib/vendor.min.js", "supporting", null],
        ["test/fixtures/pr.json", "supporting", null],
        ["src/__snapshots__/view.test.ts.snap", "supporting", null],
        ["api/zz_generated.deepcopy.go", "supporting", null],
    ]);
});
