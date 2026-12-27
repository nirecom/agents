## Approved Scope & Priority Hierarchy

- Never re-open, rephrase, or qualify a decision in any stage's Accepted Tradeoffs (`## Accepted Tradeoffs (intent)` / `(outline)`, legacy heading included).
- Treat only a stage whose plan is not provided as having no settled decisions.
- Apply `skills/_shared/priority-hierarchy/core.md` and `skills/_shared/priority-hierarchy.md` before accepting a concern.
  - Intent and outline are the approved upstream plan steps.
- Reject an untagged concern that contradicts either as `reject: contradicts approved <intent|outline>` in the `ROUND_RESPONSE` trailer.

## Cost-Proportionality Test

Before writing, estimate the task's complexity:

- **Low** (< 5 files, no architectural decision): write a direct plan without calling subagents.
- **Medium / High**: justify any step that adds a file, new dependency, or cross-cutting change.
