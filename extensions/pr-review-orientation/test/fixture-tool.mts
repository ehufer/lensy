import { buildDiffContext, createGitHubRepository } from "../github-repository.mjs";
import { buildReviewAnalysisPrompt, createReviewAnalysisResponseSchema } from "../review-analysis.mjs";
import { parsePullRequestTarget } from "../review-contract.mjs";
import { loadFixture, saveFixture } from "./review-fixtures.mjs";

const usage = `Usage:
  npm run fixture -- capture <pull-request-url> [name]   Record a pull request's brief and patches as a fixture
  npm run fixture -- prompt <name>                       Print the analysis prompt for a fixture

Run the printed prompt through a model and save its JSON reply as the fixture's "rawAnalysis".`;

function fail(message: string): never {
    console.error(`${message}\n\n${usage}`);
    process.exit(1);
}

const [command, argument, requestedName] = process.argv.slice(2);

if (command === "capture" && argument) {
    const target = parsePullRequestTarget(argument);
    if (!target.ok) fail(target.error);
    const repository = createGitHubRepository(process.cwd());
    const review = await repository.loadReview(target.value.url);
    if (!review.ok) fail(review.error);
    const files = await repository.loadFilePatches(review.value);
    if (!files.ok) fail(files.error);

    const name = requestedName ?? `${target.value.owner}-${target.value.repository}-${target.value.number}`;
    const url = await saveFixture({ name, review: review.value, files: files.value, rawAnalysis: null });
    console.log(`Saved ${files.value.length} file(s) to ${url.pathname}`);
} else if (command === "prompt" && argument) {
    const fixture = await loadFixture(argument).catch((error: unknown) =>
        fail(error instanceof Error ? error.message : "The fixture could not be loaded."));
    const diff = buildDiffContext(fixture.review, undefined, fixture.files);
    if (!diff.ok) fail(diff.error);
    // The live analysis call passes the schema out of band, so a standalone prompt has to state it.
    const schema = createReviewAnalysisResponseSchema(diff.value).toJSONSchema();
    console.log([
        buildReviewAnalysisPrompt(fixture.review, diff.value),
        `Respond with only a JSON object, without Markdown fences or commentary, that matches this JSON Schema:\n${JSON.stringify(schema)}`,
    ].join("\n\n"));
} else {
    fail("Provide a command.");
}
