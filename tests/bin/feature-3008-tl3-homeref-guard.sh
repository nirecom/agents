#!/usr/bin/env bash
# tests/bin/feature-3008-tl3-homeref-guard.sh
# Tests: bin/lib/run-tests-baseline-homeref.sh
# Tags: TL2, run-tests, baseline, homeref, tl3-support, claude-config-dir, scope:issue-specific, pwsh-not-required, dup-group-keep:time-hard-limit
# Regression test for #3008: the eight target TL3 hook tests (and their data dirs) must not trip rtb_has_home_ref.
# A hit makes run-tests-baseline mark them undetermined as home-claude-ref; the test fails if a literal returns.
# Positive control: a synthetic file holding the literal is detected; the two out-of-scope files are not.
# TL3 gap (what this test does NOT catch):
# - That the eight pass under a real RUN_TL3=on run using the fixture settings home (each TL3 file and run-all check that).

# shellcheck disable=SC2016  # literals written into the positive-control synthetic files must not expand
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/bin/feature-2431-run-tests-baseline/_cache.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline/_cache.sh"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
command -v node >/dev/null 2>&1 || { echo "SKIP: node not available"; exit 77; }
# shellcheck source=tests/bin/feature-2431-run-tests-baseline/helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline/helpers.sh"

HOOKS_DIR="$SCRIPT_CHECKOUT_ROOT/tests/hooks"
SYN="$TMPROOT/synthetic"
mkdir -p "$SYN"

# hr_rc <path...> — rc of homeref_call given each test file and its data dir, if any (same-name dir without the extension).
hr_rc() {
  local p rc=0
  local -a targets=()
  for p in "$@"; do
    targets+=("$p")
    if [ -d "${p%.*}" ]; then targets+=("${p%.*}"); fi
  done
  homeref_call "${targets[@]}" >/dev/null 2>&1 || rc=$?
  printf '%s' "$rc"
}
# hr_eq <got> <want> — fail in helpers.sh prints one argument only, so want and got go out as one sentence.
hr_eq() { if [ "$1" = "$2" ]; then pass "$2"; else fail "want=[$2] got=[$1]"; fi; }

# The eight: any rc other than 1 (no reference) makes the baseline mark them undetermined as home-claude-ref.
case_begin "registered-deny-has-no-home-ref" "tests/hooks/TL3-hook-registered-deny.sh"
hr_eq "TL3-hook-registered-deny rc: $(hr_rc "$HOOKS_DIR/TL3-hook-registered-deny.sh")" "TL3-hook-registered-deny rc: 1"
case_end

case_begin "timeout-window-has-no-home-ref" "tests/hooks/TL3-hook-timeout-window.sh"
hr_eq "TL3-hook-timeout-window rc: $(hr_rc "$HOOKS_DIR/TL3-hook-timeout-window.sh")" "TL3-hook-timeout-window rc: 1"
case_end

case_begin "reset-from-gate-has-no-home-ref" "tests/hooks/TL3-hook-reset-from-gate.sh"
hr_eq "TL3-hook-reset-from-gate rc: $(hr_rc "$HOOKS_DIR/TL3-hook-reset-from-gate.sh")" "TL3-hook-reset-from-gate rc: 1"
case_end

case_begin "posttooluse-output-channels-has-no-home-ref" "tests/hooks/TL3-hook-posttooluse-output-channels.sh"
hr_eq "TL3-hook-posttooluse-output-channels rc: $(hr_rc "$HOOKS_DIR/TL3-hook-posttooluse-output-channels.sh")" "TL3-hook-posttooluse-output-channels rc: 1"
case_end

case_begin "merged-allow-deny-registration-has-no-home-ref" "tests/hooks/TL3-hook-merged-allow-deny-registration.sh"
hr_eq "TL3-hook-merged-allow-deny-registration rc: $(hr_rc "$HOOKS_DIR/TL3-hook-merged-allow-deny-registration.sh")" "TL3-hook-merged-allow-deny-registration rc: 1"
case_end

case_begin "scratchpad-auto-approve-has-no-home-ref" "tests/hooks/TL3-hook-scratchpad-auto-approve.sh"
hr_eq "TL3-hook-scratchpad-auto-approve rc: $(hr_rc "$HOOKS_DIR/TL3-hook-scratchpad-auto-approve.sh")" "TL3-hook-scratchpad-auto-approve rc: 1"
case_end

case_begin "capture-echo-registration-has-no-home-ref" "tests/hooks/TL3-hook-capture-echo-registration.sh"
hr_eq "TL3-hook-capture-echo-registration rc: $(hr_rc "$HOOKS_DIR/TL3-hook-capture-echo-registration.sh")" "TL3-hook-capture-echo-registration rc: 1"
case_end

case_begin "gate-plan-skill-advance-has-no-home-ref" "tests/hooks/TL3-hook-gate-plan-skill-advance.sh"
hr_eq "TL3-hook-gate-plan-skill-advance rc: $(hr_rc "$HOOKS_DIR/TL3-hook-gate-plan-skill-advance.sh")" "TL3-hook-gate-plan-skill-advance rc: 1"
case_end

case_begin "all-eight-together-have-no-home-ref" "bin/lib/run-tests-baseline-homeref.sh"
HR_HITS=0
for HR_STEM in registered-deny timeout-window reset-from-gate posttooluse-output-channels merged-allow-deny-registration scratchpad-auto-approve capture-echo-registration gate-plan-skill-advance; do
  if [ "$(hr_rc "$HOOKS_DIR/TL3-hook-$HR_STEM.sh")" != 1 ]; then HR_HITS=$((HR_HITS + 1)); fi
done
hr_eq "files with a home ref among the eight: $HR_HITS" "files with a home ref among the eight: 0"
hr_eq "one call over all eight rc: $(hr_rc "$HOOKS_DIR"/TL3-hook-{registered-deny,timeout-window,reset-from-gate,posttooluse-output-channels,merged-allow-deny-registration,scratchpad-auto-approve,capture-echo-registration,gate-plan-skill-advance}.sh)" "one call over all eight rc: 1"
case_end

# Positive control: the detector really catches the old form of the eight. The literal is split so this file itself is not detected.
case_begin "synthetic-home-literal-is-detected" "bin/lib/run-tests-baseline-homeref.sh"
printf '%s\n' '#!/usr/bin/env bash' 'transcript_of() { find "$'"HOME/.claude/projects"'" -name "$1.jsonl"; }' >"$SYN/TL3-syn-home.sh"
hr_eq "plain home literal rc: $(hr_rc "$SYN/TL3-syn-home.sh")" "plain home literal rc: 0"
printf '%s\n' '#!/usr/bin/env bash' 'local root="${CLAUDE_CONFIG_DIR:-$'"HOME/.claude}/projects"'"' >"$SYN/TL3-syn-cfg.sh"
hr_eq "CLAUDE_CONFIG_DIR fallback literal rc: $(hr_rc "$SYN/TL3-syn-cfg.sh")" "CLAUDE_CONFIG_DIR fallback literal rc: 0"
case_end

case_begin "synthetic-comment-only-literal-is-not-detected" "bin/lib/run-tests-baseline-homeref.sh"
printf '%s\n' '#!/usr/bin/env bash' '  # was: find "$'"HOME/.claude/projects"'"' 'echo ok' >"$SYN/TL3-syn-comment.sh"
hr_eq "comment-only literal rc: $(hr_rc "$SYN/TL3-syn-comment.sh")" "comment-only literal rc: 1"
case_end

# Two out-of-scope files (outside #3008, extension .js). If detected, return them to the intent's class members.
case_begin "out-of-scope-conventional-audit-chosen-has-no-home-ref" "bin/lib/run-tests-baseline-homeref.sh"
HR_RC="$(hr_rc "$HOOKS_DIR/TL3-hook-conventional-audit-chosen.js")"
hr_eq "TL3-hook-conventional-audit-chosen.js rc (detected = return it to the #3008 intent class members): $HR_RC" "TL3-hook-conventional-audit-chosen.js rc (detected = return it to the #3008 intent class members): 1"
case_end

case_begin "out-of-scope-dispatch-abandoned-accepted-has-no-home-ref" "bin/lib/run-tests-baseline-homeref.sh"
HR_RC="$(hr_rc "$HOOKS_DIR/TL3-hook-dispatch-abandoned-accepted.js")"
hr_eq "TL3-hook-dispatch-abandoned-accepted.js rc (detected = return it to the #3008 intent class members): $HR_RC" "TL3-hook-dispatch-abandoned-accepted.js rc (detected = return it to the #3008 intent class members): 1"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
