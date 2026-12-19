# Lensy

A GitHub Copilot app canvas that helps human reviewers orient themselves in a pull request.

## PR Review Orientation

The source extension in `extensions/pr-review-orientation/` presents the pull request description and size, a directory-level change map, path-based review cues, and links to changed-file diffs. These cues are heuristics, not findings of defects. Copilot can call `get_review_brief` for the structured overview, `get_file_context` for one changed file, or `get_diff_context` to fetch a selected or bounded patch for on-demand analysis.

Open the **PR Review Orientation** canvas without input to use the pull request for the current branch, or pass a canonical HTTPS pull request URL to review another one. The GitHub CLI (`gh`) must be installed and authenticated in the session environment. Use the canvas **Refresh** button to reload metadata.

To install it for use across repositories, use Copilot's native extension installer with this folder URL and choose **user scope**:

`https://github.com/ehufer/lensy/tree/main/extensions/pr-review-orientation`

The TypeScript extension follows MVVM: pure review-model transformations, a stateful per-canvas ViewModel, a DOM View, and adapters for the Copilot SDK and GitHub CLI. The runtime requires `.mjs`, so commit the generated ES modules alongside their `.mts` sources. TypeScript and Node development types support builds; a small local declaration file covers the Copilot SDK surface without shadowing the runtime-resolved SDK.

```sh
npm install
npm run build:extension
npm run typecheck
npm test
```
