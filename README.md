# Lensy

A GitHub Copilot app canvas for an interactive, evidence-grounded pull request review.

## Interactive PR Review

The source extension in `extensions/pr-review-orientation/` puts an impact-ordered review queue first. Copilot analyzes fetched patches on demand, explains each change's implications, and shows a finding only when its cited changed-line excerpt exactly matches the patch. Reviewers can move to the next or previous change, jump within the ordered queue, and expand supporting file patches inline.

Path- and size-based prompts remain available under **Review prompts (heuristic only)** and are never presented as code findings. Patch retrieval is bounded and the canvas reports when files were omitted or output was truncated.

Open the **Interactive PR Review** canvas without input to use the pull request for the current branch, or pass a canonical HTTPS pull request URL to review another one. The GitHub CLI (`gh`) must be installed and authenticated in the session environment. Choosing **Analyze with Copilot** starts a focused, one-turn analysis in the current conversation. Use **Refresh** to reload PR metadata; refreshed patches must be analyzed again.

To install it for use across repositories, use Copilot's native extension installer with this folder URL and choose **user scope**:

`https://github.com/ehufer/lensy/tree/main/extensions/pr-review-orientation`

The strict TypeScript extension follows MVVM: pure review and evidence-validation transformations, a per-canvas ViewModel that retains queue position, a DOM View, and adapters for the Copilot SDK and GitHub CLI. The runtime requires `.mjs`, so commit the generated ES modules alongside their `.mts` sources. TypeScript and Node development types support builds; a small local declaration file covers the Copilot SDK surface without shadowing the runtime-resolved SDK.

```sh
npm install
npm run build:extension
npm run typecheck
npm test
```
