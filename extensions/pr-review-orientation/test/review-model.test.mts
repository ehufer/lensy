import assert from "node:assert/strict";
import test from "node:test";
import { buildReviewBrief } from "../review-model.mjs";
import { parsePullRequestTarget } from "../review-contract.mjs";

test("parses canonical HTTPS pull request URLs, including enterprise hosts", () => {
    const target = parsePullRequestTarget("https://github.example.com/acme/lensy/pull/42/");
    assert.equal(target.ok, true);
    if (!target.ok) return;
    assert.equal(target.value.url, "https://github.example.com/acme/lensy/pull/42");
    assert.equal(target.value.host, "github.example.com");
    assert.equal(target.value.number, 42);
});

test("rejects unsafe and non-canonical pull request URLs", () => {
    for (const value of [
        "http://github.com/acme/lensy/pull/42",
        "https://github.com/acme/lensy/issues/42",
        "https://github.com/acme/lensy/pull/42?token=secret",
        "https://github.com/acme/lensy/pull/42/extra",
        "javascript:alert(1)",
    ]) {
        assert.equal(parsePullRequestTarget(value).ok, false, value);
    }
});

test("builds a navigable map and clearly labeled path-based review cues", () => {
    const result = buildReviewBrief({
        title: "Update auth storage",
        number: 42,
        url: "https://github.com/acme/lensy/pull/42",
        state: "OPEN",
        isDraft: false,
        author: { login: "octocat" },
        baseRefName: "main",
        headRefName: "feature",
        body: "A short description.",
        additions: 80,
        deletions: 20,
        changedFiles: 3,
        files: [
            { path: "src/auth/session.ts", changeType: "MODIFIED", additions: 30, deletions: 10 },
            { path: "db/migrations/002.sql", changeType: "ADDED", additions: 40, deletions: 0 },
            { path: "package-lock.json", changeType: "MODIFIED", additions: 10, deletions: 10 },
        ],
    });

    assert.equal(result.ok, true);
    if (!result.ok) return;

    assert.equal(result.value.title, "Update auth storage");
    assert.equal(result.value.description, "A short description.");
    assert.equal(result.value.author, "octocat");
    assert.equal(result.value.changeMap.length, 3);
    assert.equal(result.value.files[0]?.path, "db/migrations/002.sql");
    assert.match(result.value.files[0]?.diffUrl ?? "", /^https:\/\/github\.com\/acme\/lensy\/pull\/42\/files#diff-[a-f0-9]{64}$/);
    assert.deepEqual(
        result.value.heuristicReviewPrompts.map(({ title }) => title),
        [
            "Access control or authentication paths changed",
            "Database schema or migration paths changed",
            "Dependency manifests or lockfiles changed",
            "No test/spec paths appear in the changed files",
        ],
    );
});

test("flags absent test paths and larger diffs without presenting them as defects", () => {
    const result = buildReviewBrief({
        number: 7,
        url: "https://github.com/acme/lensy/pull/7",
        state: "OPEN",
        additions: 700,
        deletions: 400,
        changedFiles: 1,
        files: [{ path: "src/index.js", additions: 700, deletions: 400 }],
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(
        result.value.heuristicReviewPrompts.map(({ title }) => title),
        ["No test/spec paths appear in the changed files", "Large change set"],
    );
});

test("rejects malformed GitHub file data instead of silently omitting it", () => {
    const result = buildReviewBrief({
        number: 7,
        url: "https://github.com/acme/lensy/pull/7",
        files: [{ additions: 1 }],
    });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.match(result.error, /without a path/);
});
