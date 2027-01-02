"use strict";
// release-part split — tells how a split can start at the present point; it records nothing (#2581).

const S = require("./session");

const PLAN = "Edit `## Delivery plan` of the detail plan by the format of docs/architecture/claude-code/release-parts.md, "
  + "then pass its review, the user's approval and bin/workflow/plan-impact.";
const LATER = `later: what is changed now becomes the current release part and the rest follows. ${PLAN}`;
const SET_ASIDE = "set-aside: only a part is released first and the rest is kept on a local branch. Do the same, "
  + "then run bin/workflow/release-part split --set-aside --session <sid>.";

const ANSWERS = {
  "before-detail": { ways: [], lines: [`Nothing is to be set aside yet. ${PLAN}`] },
  "before-push": { ways: ["later", "set-aside"], lines: [LATER, SET_ASIDE] },
  "before-merge": { ways: ["later"], lines: [LATER, "The PR must not close the issue: /merge-to-main stops while its body or its linked issues still do."] },
  "before-boundary": { ways: [], lines: ["Run bin/workflow/next-step first; it opens the next release part. Ask again after that."] },
  "no-later-part": { refusal: "the work is merged and no release part follows; put the rest into a follow-up issue" },
  ended: { refusal: "the split is already ended; put the rest into a follow-up issue" },
};

function pointOf(state) {
  const view = S.parts.releasePartsOf(state);
  if (view && view.ended && view.ended.total >= 1) return "ended";
  if (S.isComplete(state, "merge_to_main")) return S.parts.hasLaterParts(state) ? "before-boundary" : "no-later-part";
  if (S.isComplete(state, "push_branch")) return "before-merge";
  return S.isComplete(state, "detail") ? "before-push" : "before-detail";
}

function run(o) {
  const point = pointOf(S.load(o.session));
  const { ways = [], lines = [], refusal } = ANSWERS[point];
  const head = [`POINT=${point}`, `WAYS=${ways.join(",")}`];
  if (refusal) S.refuse(refusal, head);
  if (!o.setAside) return [...head, ...lines];
  if (!ways.includes("set-aside")) S.refuse(`nothing can be set aside at this point (${point})`, [...head, ...lines]);
  return require("./set-aside").setAside(o.session);
}

module.exports = { run, pointOf };
