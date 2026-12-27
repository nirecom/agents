# No Upstream Copy
<!-- lang-check: ignore — the two markers below are plan-language values that code and reviewers match. -->

Upstream means the issues (bodies, comments, the issue snapshot) and every earlier plan step (intent, outline).

## Rule

- Never restate upstream content; reference it in one line by section name (e.g. "See intent `## Goal`.").
- Write only what this stage newly decides or finds.

## Exception

- Only `## Issues` is copied downstream, by a script.
- Write `## Accepted Tradeoffs (<stage>)` for your own stage only, or `なし` (the empty marker) when there are none.
- An issue the snapshot could not fetch reads `snapshot なし (<reason>)` (the unavailable marker); a reviewer says so in one line before the verdict.

## Exit

- Close a copy concern by accept or reject like any other (ARP-EXBG).
- When `bin/check-upstream-copy` detects the same line twice in a row, ask via AskUserQuestion (`metadata.source=upstream-copy.accept-unfixed`) whether to keep it.
- Kept → pass it with `--accept` for that draft and go to review.
- Rejected → back to the planner.
