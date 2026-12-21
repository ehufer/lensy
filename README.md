# Lensy

A GitHub Copilot app canvas for an interactive, evidence-grounded pull request review.

## Interactive PR Review

The source extension in `extensions/pr-review-orientation/` puts an impact-ordered review queue first. Copilot analyzes fetched patches on demand, explains each change's implications, and shows a finding only when its cited changed-line excerpt exactly matches the patch. Reviewers can move to the next or previous change, jump within the ordered queue, and expand supporting file patches inline.

Path- and size-based prompts remain available under **Review prompts (heuristic only)** and are never presented as code findings. Patch retrieval is bounded and the canvas reports when files were omitted or output was truncated.

Open the **Interactive PR Review** canvas without input to use the pull request for the current branch, or pass a canonical HTTPS pull request URL to review another one. The GitHub CLI (`gh`) must be installed and authenticated in the session environment. Choosing **Analyze with Copilot** starts a focused, one-turn analysis in the current conversation. Use **Refresh** to reload PR metadata; refreshed patches must be analyzed again.

To install it for use across repositories, use Copilot's native extension installer with this folder URL and choose **user scope**:

`https://github.com/ehufer/lensy/tree/main/extensions/pr-review-orientation`

The strict TypeScript extension follows MVVM: pure review and evidence-validation transformations, a per-canvas ViewModel that retains queue position, a DOM View, and adapters for the Copilot SDK and GitHub CLI. The runtime requires `.mjs`, so commit the generated ES modules alongside their `.mts` sources. TypeScript and Node development types support builds; a small local declaration file covers the Copilot SDK surface without shadowing the runtime-resolved SDK.

`changed-files.mts` decides which changed files carry review signal, for both the analysis prompt and the review queue. A file generated from a source changed in the same pull request (`.mjs` from `.mts`, `.js` from `.ts`, `.css` from `.scss`, `.pb.go` from `.proto`, `package-lock.json` from `package.json`, and similar) is left out of the prompt and shown next to its source. The 40,000-character patch budget is split evenly across source files first, so one large file cannot crowd out the rest; lockfiles, vendored or minified code, snapshots, and recorded test data get what is left. The analysis coverage line reports what Copilot read, skipped, and truncated.

```sh
npm install
npm run build:extension
npm run typecheck
npm test
```

### Previewing the UI without a pull request

`npm run preview` serves the real canvas page from a recorded pull request in `extensions/pr-review-orientation/test/fixtures/`, with no GitHub request and no Copilot analysis:

```sh
npm run preview                                # first fixture at http://127.0.0.1:4173/
npm run preview -- cli-cli-15360 --state analysis-error --delay 800
```

`--state` selects `ready`, `analyzing`, `analysis-error`, `diff-error`, or `load-error`; `--delay` slows each API response so loading states are visible. The recorded model response goes through the same evidence validation as a live one.

### Testing the analysis without the UI

A fixture holds a pull request's review brief, its per-file patches, and optionally the raw JSON a model returned (`rawAnalysis`). Every fixture is replayed by `npm test`: patches must parse to GitHub's line counts, highlighting must preserve each line, and the recorded analysis must survive evidence validation.

```sh
npm run fixture -- capture https://github.com/owner/repo/pull/123   # record the brief and patches
npm run fixture -- prompt owner-repo-123                            # print the analysis prompt
```

Run the printed prompt through a model and save its JSON reply as the fixture's `rawAnalysis` to compare prompt or model changes on the same patches. Fixtures are committed, so capture only pull requests whose contents can be published.
