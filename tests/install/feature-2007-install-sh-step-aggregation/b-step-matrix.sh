#!/usr/bin/env bash
# b-step-matrix.sh — every install.sh step failed one at a time: optional steps aggregate, required stop (#2007).
# Tests: install.sh
# Tags: TL2, installer, step-aggregation, fail-safe, table-driven, scope:issue-specific, pwsh-not-required
set -uo pipefail
_B_STEP_MATRIX_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
. "$_B_STEP_MATRIX_SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=./_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

# The classification is the detail plan's: three required steps stay fail-stop, every other step runs
# through run_step under its current heading. A step install.sh gains without a row here fails the
# coverage check below, so a new step cannot slip past the matrix.
# "conditional" runs only when npm is missing (#3372); every sandbox here has npm, so it must stay uncalled.
STEP_MATRIX=$(cat <<'TABLE'
node             | conditional | (none: runs only without npm)
dotfileslink    | required | Creating symlinks
npm              | required | Updating npm
session-env      | optional | Recording the session environment
claude-code      | required | Installing Claude Code
codex            | optional | Installing Codex
session-sync-init| optional | Initializing Claude Code session sync
vscode-settings  | optional | Configuring VS Code settings (GitHub Copilot / Claude Code)
global-gitignore | optional | Setting up global gitignore (WORKTREE_NOTES.md)
gh               | optional | Installing gh (GitHub CLI)
glab             | optional | Installing glab (GitLab CLI) [GITLAB=on to enable]
jq               | optional | Installing jq
bash             | optional | Installing bash
shellcheck       | optional | Installing shellcheck
pwsh             | optional | Installing pwsh (PowerShell) and Pester
codegraph        | optional | Configuring CodeGraph
rtk              | optional | Configuring RTK
audit-test-debt  | optional | Nightly jobs schedule (test debt audit, QCD-KPI)
TABLE
)
trim() { local v="$1"; v="${v#"${v%%[![:space:]]*}"}"; printf '%s' "${v%"${v##*[![:space:]]}"}"; }

case_begin "matrix-covers-every-install-step" "install.sh"
TABLE_STEPS="$(printf '%s\n' "$STEP_MATRIX" | cut -d'|' -f1 | tr -d ' ' | sort -u | tr '\n' ' ')"
ck "the matrix lists exactly the steps install.sh calls" "$STEPS" "$TABLE_STEPS"
case_end

# Every row runs in parallel (one sandbox each), then the assertions read the results.
ROWS=()
CONDITIONAL_STEPS=" "
while IFS='|' read -r m_step m_kind m_heading; do
  m_step="$(trim "$m_step")"
  [ -n "$m_step" ] || continue
  if [ "$(trim "$m_kind")" = "conditional" ]; then CONDITIONAL_STEPS="$CONDITIONAL_STEPS$m_step "; continue; fi
  ROWS+=("$m_step|$(trim "$m_kind")|$(trim "$m_heading")")
  SB="$(make_sandbox "row-$m_step")"
  printf '1' >"$SB/rc/$m_step"
  run_install "$SB" &
done <<TABLE
$STEP_MATRIX
TABLE
wait

case_begin "optional-step-failure-aggregates-per-step" "install.sh"
for row in "${ROWS[@]}"; do
  IFS='|' read -r m_step m_kind m_heading <<<"$row"
  [ "$m_kind" = "optional" ] || continue
  SB="$ROOT/row-$m_step"
  ck "$m_step: install.sh exits 1" "1" "$(cat "$SB/rc.txt")"
  ck "$m_step: listed under Failed as '$m_heading'" "yes" "$(failed_list_has "$SB" "$m_heading")"
  missing=""
  for s in $STEPS; do
    [ "$s" = "$m_step" ] && continue
    case "$CONDITIONAL_STEPS" in *" $s "*) continue ;; esac
    [ "$(called "$SB" "$s")" = "yes" ] || missing="$missing $s"
  done
  ck "$m_step: every other step still ran" "" "$missing"
done
case_end

case_begin "conditional-step-not-called-with-npm-present" "install.sh"
for s in $CONDITIONAL_STEPS; do
  callers=""
  for row in "${ROWS[@]}"; do
    [ "$(called "$ROOT/row-${row%%|*}" "$s")" = "no" ] || callers="$callers ${row%%|*}"
  done
  ck "$s: not called in any run" "" "$callers"
done
case_end

case_begin "required-step-failure-stops-per-step" "install.sh"
for row in "${ROWS[@]}"; do
  IFS='|' read -r m_step m_kind m_heading <<<"$row"
  [ "$m_kind" = "required" ] || continue
  SB="$ROOT/row-$m_step"
  RC="$(cat "$SB/rc.txt")"
  if [ "$RC" != "0" ]; then pass "$m_step: install.sh exits non-zero (rc=$RC)"; else fail "$m_step: install.sh exits non-zero" "rc=0"; fi
  ck "$m_step: install.sh stops before codex" "no" "$(called "$SB" codex)"
  ck_out "$m_step: nightly jobs schedule reported as not run" "$SB" yes "Nightly jobs schedule: not run"
done
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
