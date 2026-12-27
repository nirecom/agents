# Plan-skip rubric

Judge outline-skip against `intent.md` and detail-skip against `outline.md`.
A stage may be skipped only when every key of its own checklist is true.

## Outline-skip criteria

### so_c1

Criterion (true = skip allowed): a single obvious approach exists — no plausible competing direction remains after reading intent.md.
Pass example: "Rename an env var across 3 known files" — exactly one sane way.
Fail example: "Add a caching layer" — in-process LRU, Redis or a CDN are all plausible.

### so_c2

Criterion (true = skip allowed): the files or locations to change are uniquely identified — intent.md (or the survey artifacts) names specific files or modules, not just a goal.
Pass example: intent.md says "edit `bin/foo.sh` around line 40 to add a new flag".
Fail example: intent.md says "improve error handling in the workflow" without naming any file.

## Detail-skip criteria

### sd_single_approach

Judge against outline.md including its `## Accepted Tradeoffs (outline)`.
At stage `complexity` (no outline.md), judge against intent.md instead and read each outline.md below as intent.md.
Criterion (true = skip allowed): no comparison of several kinds of approach, with stated comparison axes, is needed — outline.md leaves one implementation shape.
Pass example:
- outline.md adopts "add one flag to `bin/report` and print it in `report.js`".
- Nothing else is on the table.

Fail example: outline.md leaves "a config key vs a CLI flag vs an env var" open, to be weighed on discoverability and migration cost.

### sd_no_open_decision

Judge against outline.md including its `## Accepted Tradeoffs (outline)`.
At stage `complexity` (no outline.md), judge against intent.md instead and read each outline.md below as intent.md.
Criterion (true = skip allowed): no undecided judgment on UX, requirements, risk acceptance or boundary conditions remains in outline.md.
Pass example: outline.md fixes the user-visible message, the accepted risk and the edge cases ("empty input prints nothing").
Fail example: outline.md says "decide during detail whether an empty input is an error or a no-op".

## Judgment rules

- Evaluate every key of the applicable checklist; do not stop at the first pass or fail.
- Ambiguous or unclear context means false (run the stage).
- A value in one checklist never implies a value in the other.
- A false sd_no_open_decision only runs the detail stage; it never sends the task back to intent or outline.

## Output rules

- The subagent answers with exactly one line `SKIP_CONDITIONS: <key>=<true|false>, ...` naming every key of the checklist, delegated or not, once.
- Only `jev-judge finalize` records the values; no caller passes booleans of its own.
