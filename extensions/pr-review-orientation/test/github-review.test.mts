import assert from "node:assert/strict";
import test from "node:test";
import { parseGraphqlCliOutput, stageReviewComment, type Graphql } from "../github-review.mjs";
import type { ReviewBrief } from "../review-contract.mjs";

const review: ReviewBrief = {
    url: "https://github.com/acme/lensy/pull/42",
    number: 42,
    title: "Test PR",
    stateLabel: "Open",
    author: "octocat",
    baseRefName: "main",
    headRefName: "feature",
    headRefOid: "abc123",
    description: "",
    additions: 2,
    deletions: 1,
    changedFiles: 1,
    files: [],
    changeMap: [],
    heuristicReviewPrompts: [],
};

test("creates a pending review with its first multiline thread and no event", async () => {
    const calls: { query: string; variables: Record<string, unknown>; mutation: boolean }[] = [];
    const runGraphQl: Graphql = async (query, variables, mutation) => {
        calls.push({ query, variables, mutation });
        if (!mutation) {
            return {
                ok: true,
                value: {
                    viewer: { login: "alice" },
                    repository: {
                        pullRequest: {
                            id: "PR_1",
                            headRefOid: "abc123",
                            reviews: { pageInfo: { hasNextPage: false }, nodes: [] },
                        },
                    },
                },
            };
        }
        return {
            ok: true,
            value: {
                addPullRequestReview: {
                    pullRequestReview: { id: "PRR_1", state: "PENDING" },
                },
            },
        };
    };

    const result = await stageReviewComment(review, {
        path: "src/app.ts",
        body: "Check both lines",
        line: 12,
        side: "RIGHT",
        startLine: 11,
    }, undefined, runGraphQl);

    assert.deepEqual(result, { ok: true, value: undefined });
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.mutation, false);
    assert.equal(calls[1]?.mutation, true);
    assert.deepEqual(calls[1]?.variables, {
        input: {
            pullRequestId: "PR_1",
            commitOID: "abc123",
            threads: [{
                path: "src/app.ts",
                body: "Check both lines",
                line: 12,
                side: "RIGHT",
                startLine: 11,
                startSide: "RIGHT",
            }],
        },
    });
    assert.equal("event" in (calls[1]?.variables.input as Record<string, unknown>), false);
});

test("appends a single-line LEFT comment to the viewer's existing pending review", async () => {
    const calls: { variables: Record<string, unknown>; mutation: boolean }[] = [];
    const runGraphQl: Graphql = async (_query, variables, mutation) => {
        calls.push({ variables, mutation });
        if (!mutation) {
            return {
                ok: true,
                value: {
                    viewer: { login: "alice" },
                    repository: {
                        pullRequest: {
                            id: "PR_1",
                            headRefOid: "abc123",
                            reviews: {
                                pageInfo: { hasNextPage: false },
                                nodes: [
                                    { id: "PRR_other", state: "PENDING", commit: { oid: "abc123" }, author: { login: "bob" } },
                                    { id: "PRR_mine", state: "PENDING", commit: { oid: "abc123" }, author: { login: "Alice" } },
                                ],
                            },
                        },
                    },
                },
            };
        }
        return {
            ok: true,
            value: {
                addPullRequestReviewThread: {
                    thread: {
                        id: "PRRT_1",
                        comments: { nodes: [{ pullRequestReview: { id: "PRR_mine", state: "PENDING" } }] },
                    },
                },
            },
        };
    };

    const result = await stageReviewComment(review, {
        path: "src/app.ts",
        body: "Why remove this?",
        line: 11,
        side: "LEFT",
    }, undefined, runGraphQl);

    assert.deepEqual(result, { ok: true, value: undefined });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1]?.variables, {
        input: {
            pullRequestReviewId: "PRR_mine",
            path: "src/app.ts",
            body: "Why remove this?",
            line: 11,
            side: "LEFT",
        },
    });
});

test("rejects without mutating when headRefOid is stale or multiple pending reviews exist", async () => {
    let mutated = false;
    const staleHead: Graphql = async (_query, _variables, mutation) => {
        if (mutation) mutated = true;
        return {
            ok: true,
            value: {
                viewer: { login: "alice" },
                repository: {
                    pullRequest: {
                        id: "PR_1",
                        headRefOid: "newer456",
                        reviews: { pageInfo: { hasNextPage: false }, nodes: [] },
                    },
                },
            },
        };
    };

    const staleResult = await stageReviewComment(review, {
        path: "src/app.ts",
        body: "Check",
        line: 11,
        side: "LEFT",
    }, undefined, staleHead);
    assert.equal(staleResult.ok, false);
    assert.equal(mutated, false);
    if (!staleResult.ok) assert.match(staleResult.error, /PR changed/i);

    const ambiguous: Graphql = async (_query, _variables, mutation) => {
        if (mutation) mutated = true;
        return {
            ok: true,
            value: {
                viewer: { login: "alice" },
                repository: {
                    pullRequest: {
                        id: "PR_1",
                        headRefOid: "abc123",
                        reviews: {
                            pageInfo: { hasNextPage: false },
                            nodes: [
                                { id: "PRR_1", state: "PENDING", author: { login: "alice" } },
                                { id: "PRR_2", state: "PENDING", author: { login: "alice" } },
                            ],
                        },
                    },
                },
            },
        };
    };

    const ambiguousResult = await stageReviewComment(review, {
        path: "src/app.ts",
        body: "Check",
        line: 11,
        side: "LEFT",
    }, undefined, ambiguous);
    assert.equal(ambiguousResult.ok, false);
    assert.equal(mutated, false);
    if (!ambiguousResult.ok) assert.match(ambiguousResult.error, /More than one pending review/i);

    const staleReviewCommit: Graphql = async (_query, _variables, mutation) => {
        if (mutation) mutated = true;
        return {
            ok: true,
            value: {
                viewer: { login: "alice" },
                repository: {
                    pullRequest: {
                        id: "PR_1",
                        headRefOid: "abc123",
                        reviews: {
                            pageInfo: { hasNextPage: false },
                            nodes: [
                                { id: "PRR_old", state: "PENDING", commit: { oid: "older000" }, author: { login: "alice" } },
                            ],
                        },
                    },
                },
            },
        };
    };

    const staleReviewResult = await stageReviewComment(review, {
        path: "src/app.ts",
        body: "Check",
        line: 11,
        side: "LEFT",
    }, undefined, staleReviewCommit);
    assert.equal(staleReviewResult.ok, false);
    assert.equal(mutated, false);
    if (!staleReviewResult.ok) assert.match(staleReviewResult.error, /older commit/i);
});

test("reports unconfirmed staging when GitHub does not return a PENDING review state", async () => {
    const runGraphQl: Graphql = async (_query, _variables, mutation) => {
        if (!mutation) {
            return {
                ok: true,
                value: {
                    viewer: { login: "alice" },
                    repository: {
                        pullRequest: {
                            id: "PR_1",
                            headRefOid: "abc123",
                            reviews: { pageInfo: { hasNextPage: false }, nodes: [] },
                        },
                    },
                },
            };
        }
        return {
            ok: true,
            value: {
                addPullRequestReview: {
                    pullRequestReview: { id: "PRR_1", state: "COMMENTED" },
                },
            },
        };
    };

    const result = await stageReviewComment(review, {
        path: "src/app.ts",
        body: "Check",
        line: 11,
        side: "LEFT",
    }, undefined, runGraphQl);

    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, /Check GitHub/i);
});

test("parseGraphqlCliOutput surfaces GraphQL error messages from stdout even on nonzero exit", () => {
    const stdout = JSON.stringify({
        data: null,
        errors: [{ message: "Resource not accessible by personal access token" }],
    });
    const mutationResult = parseGraphqlCliOutput(1, stdout, "gh: GraphQL error", true);
    assert.equal(mutationResult.ok, false);
    if (!mutationResult.ok) {
        assert.match(mutationResult.error, /Resource not accessible by personal access token/);
        assert.match(mutationResult.error, /Check the pending review on GitHub/i);
    }

    const queryResult = parseGraphqlCliOutput(1, stdout, "gh: GraphQL error", false);
    assert.equal(queryResult.ok, false);
    if (!queryResult.ok) {
        assert.match(queryResult.error, /Resource not accessible by personal access token/);
    }
});
