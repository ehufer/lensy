import { spawn } from "node:child_process";
import { parsePullRequestTarget, type Result, type ReviewBrief } from "./review-contract.mjs";

export interface ReviewComment {
    readonly path: string;
    readonly body: string;
    readonly line: number;
    readonly side: "LEFT" | "RIGHT";
    readonly startLine?: number;
}

export type Graphql = (query: string, variables: Record<string, unknown>, mutation: boolean) => Promise<Result<unknown>>;

const lookupQuery = `query($owner:String!,$repo:String!,$number:Int!) {
  viewer { login }
  repository(owner:$owner,name:$repo) {
    pullRequest(number:$number) {
      id headRefOid
      reviews(first:100,states:PENDING) {
        pageInfo { hasNextPage }
        nodes { id state commit { oid } author { login } }
      }
    }
  }
}`;

const createQuery = `mutation($input:AddPullRequestReviewInput!) {
  addPullRequestReview(input:$input) { pullRequestReview { id state } }
}`;

const appendQuery = `mutation($input:AddPullRequestReviewThreadInput!) {
  addPullRequestReviewThread(input:$input) {
    thread { id comments(first:1) { nodes { pullRequestReview { id state } } } }
  }
}`;

const record = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

function extractGraphqlErrorMessage(stdout: string): string {
    try {
        const parsed: unknown = JSON.parse(stdout);
        if (record(parsed) && Array.isArray(parsed.errors) && record(parsed.errors[0])
            && typeof parsed.errors[0].message === "string") {
            return parsed.errors[0].message.trim().slice(0, 300);
        }
    } catch {
        // Ignore non-JSON stdout on failed exits.
    }
    return "";
}

export function parseGraphqlCliOutput(
    code: number | null,
    stdout: string,
    stderr: string,
    mutation: boolean,
): Result<unknown> {
    if (code !== 0) {
        const graphqlError = extractGraphqlErrorMessage(stdout);
        if (mutation) {
            return {
                ok: false,
                error: graphqlError
                    ? `GitHub did not confirm staging (${graphqlError}). Check the pending review on GitHub before retrying.`
                    : "GitHub did not confirm staging. Check the pending review on GitHub before retrying.",
            };
        }
        const detail = graphqlError || stderr.trim().slice(0, 500) || "unknown error";
        return { ok: false, error: `GitHub review lookup failed: ${detail}` };
    }
    try {
        const parsed: unknown = JSON.parse(stdout);
        if (!record(parsed) || !record(parsed.data) || (Array.isArray(parsed.errors) && parsed.errors.length)) {
            const firstError = extractGraphqlErrorMessage(stdout);
            return {
                ok: false,
                error: mutation
                    ? (firstError
                        ? `GitHub did not confirm staging (${firstError}). Check the pending review on GitHub before retrying.`
                        : "GitHub did not confirm staging. Check the pending review on GitHub before retrying.")
                    : (firstError
                        ? `GitHub review lookup failed: ${firstError}`
                        : "GitHub returned an error while looking up the pending review."),
            };
        }
        return { ok: true, value: parsed.data };
    } catch {
        return {
            ok: false,
            error: mutation
                ? "GitHub returned an unreadable result. Check the pending review on GitHub before retrying."
                : "GitHub returned an unreadable review lookup.",
        };
    }
}

function runGraphql(host: string, cwd: string | undefined): Graphql {
    return (query, variables, mutation) => new Promise((resolve) => {
        const child = spawn("gh", ["api", "graphql", "--hostname", host, "--input", "-"], {
            cwd,
            stdio: ["pipe", "pipe", "pipe"],
        });
        let output = "";
        let errorOutput = "";
        let settled = false;
        const finish = (result: Result<unknown>): void => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(result);
        };
        const timer = setTimeout(() => {
            child.kill();
            finish({ ok: false, error: mutation
                ? "GitHub did not confirm the result. Check the pending review on GitHub before retrying."
                : "GitHub did not respond. Try again." });
        }, 30_000);
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => { output += chunk; });
        child.stderr.on("data", (chunk: string) => { errorOutput += chunk; });
        child.on("error", () => finish({ ok: false, error: "Could not start GitHub CLI. Check that gh is installed." }));
        child.stdin.on("error", () => {});
        child.on("close", (code) => {
            finish(parseGraphqlCliOutput(code, output, errorOutput, mutation));
        });
        child.stdin.end(JSON.stringify({ query, variables }));
    });
}

export async function stageReviewComment(
    review: ReviewBrief,
    comment: ReviewComment,
    cwd: string | undefined,
    graphql?: Graphql,
): Promise<Result<void>> {
    const target = parsePullRequestTarget(review.url);
    if (!target.ok) return target;
    if (!review.headRefOid) return { ok: false, error: "PR revision is unavailable. Refresh before staging." };
    const call = graphql ?? runGraphql(target.value.host, cwd);
    const lookup = await call(lookupQuery, {
        owner: target.value.owner, repo: target.value.repository, number: target.value.number,
    }, false);
    if (!lookup.ok) return lookup;
    const data = lookup.value;
    const viewer = record(data) && record(data.viewer) ? data.viewer : null;
    const repo = record(data) && record(data.repository) ? data.repository : null;
    const pr = repo && record(repo.pullRequest) ? repo.pullRequest : null;
    const reviews = pr && record(pr.reviews) ? pr.reviews : null;
    const pageInfo = reviews && record(reviews.pageInfo) ? reviews.pageInfo : null;
    if (!viewer || typeof viewer.login !== "string" || !pr || typeof pr.id !== "string"
        || !reviews || !Array.isArray(reviews.nodes) || !pageInfo || pageInfo.hasNextPage !== false) {
        return { ok: false, error: "Could not identify your pending review safely." };
    }
    if (pr.headRefOid !== review.headRefOid) {
        return { ok: false, error: "The PR changed. Refresh and reselect the lines before staging." };
    }
    const viewerLogin = viewer.login.toLowerCase();
    const pending = reviews.nodes.filter((node: unknown) =>
        record(node) && node.state === "PENDING" && record(node.author)
        && typeof node.author.login === "string"
        && node.author.login.toLowerCase() === viewerLogin);
    if (pending.length > 1 || pending.some((node: unknown) => !record(node) || typeof node.id !== "string")) {
        return { ok: false, error: "More than one pending review was found. Resolve this on GitHub before staging." };
    }
    const thread = {
        path: comment.path, body: comment.body, line: comment.line, side: comment.side,
        ...(comment.startLine === undefined ? {} : { startLine: comment.startLine, startSide: comment.side }),
    };
    const existing = pending[0];
    if (existing && record(existing)) {
        const reviewCommitOid = record(existing.commit) && typeof existing.commit.oid === "string"
            ? existing.commit.oid
            : null;
        if (!reviewCommitOid || reviewCommitOid !== review.headRefOid) {
            return {
                ok: false,
                error: "Your pending review on GitHub targets an older commit. Submit or discard it on GitHub before staging.",
            };
        }
    }
    const result = await call(existing ? appendQuery : createQuery, {
        input: existing && record(existing)
            ? { pullRequestReviewId: existing.id, ...thread }
            : { pullRequestId: pr.id, commitOID: review.headRefOid, threads: [thread] },
    }, true);
    if (!result.ok) return result;
    const resultData = result.value;
    const payload = record(resultData)
        ? resultData[existing ? "addPullRequestReviewThread" : "addPullRequestReview"]
        : null;
    let confirmed = false;
    if (record(payload) && existing && record(existing) && record(payload.thread)
        && record(payload.thread.comments) && Array.isArray(payload.thread.comments.nodes)) {
        const first: unknown = payload.thread.comments.nodes[0];
        const returnedReview = record(first) && record(first.pullRequestReview) ? first.pullRequestReview : null;
        confirmed = !!returnedReview && returnedReview.id === existing.id && returnedReview.state === "PENDING";
    } else if (record(payload) && !existing && record(payload.pullRequestReview)) {
        confirmed = typeof payload.pullRequestReview.id === "string" && payload.pullRequestReview.state === "PENDING";
    }
    return confirmed
        ? { ok: true, value: undefined }
        : { ok: false, error: "GitHub did not confirm a pending review. Check GitHub before retrying." };
}
