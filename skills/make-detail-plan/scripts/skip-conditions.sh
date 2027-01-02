#!/bin/bash
# Skip Conditions for make-detail-plan — when to skip the planner and/or the detail stage itself.
set -euo pipefail
cat <<'TEMPLATE'
## Skip Conditions (planner)
Skip the planner when BOTH:
- The task is a single-file change
- No design decision is needed
Then skip judge-task-complexity, write the plan to the DETAIL_MD the driver prints, and call the driver with --at written.
The review round still runs.

## Skipping This Stage (no detail plan)

PRIMARY signal: when a skip_judgment record (all conditions true) was recorded
by jev-judge finalize, gate-plan-skip-sentinel.js
auto-approves the DETAIL_NOT_NEEDED sentinel and next-step marks detail as skipped,
so this stage does not launch.
LIGHT: when the record has sd_single_approach=true and sd_no_open_decision=false,
read-detail-form prints light and the stage runs as a light detail (Open decisions only).

FALLBACK (no pre-flight record): when outline.md provides file-level clarity, the
<<WORKFLOW_DETAIL_NOT_NEEDED: {reason}>> sentinel may be used manually.
  - Reason must be >=3 non-space chars, not a placeholder, and contain no '>'.
  - Use only when outline enumerated exact file edits (typo fix, one-line config tweak).
  - Research is NOT a valid skip reason for this stage.
TEMPLATE
