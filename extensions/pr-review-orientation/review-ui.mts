import { createReviewApi } from "./review-api.mjs";
import { mountReviewView } from "./review-view.mjs";
import { createReviewViewModel } from "./review-view-model.mjs";

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("PR Review canvas root element was not found.");

const viewModel = createReviewViewModel(createReviewApi());
mountReviewView(root, viewModel);
