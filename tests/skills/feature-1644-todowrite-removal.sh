#!/usr/bin/env bash
# Tests: skills/workflow-init/SKILL.md, skills/clarify-intent/SKILL.md
# Tags: tl1, static, workflow, todowrite, roundtrip-reduction, skill-orchestration, scope:issue-specific, pwsh-not-required
#
# #1644 stage 3: the TodoWrite checklist step was removed from both entry skills;
# no other file may stay coupled to the removed call.
#
# TL3 gap: whether a live session still renders a usable step list is checked at
# WORKFLOW_USER_VERIFIED preflight (bin/check-verification-gate.sh, skill-orchestration).

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$SCRIPT_CHECKOUT_ROOT" || exit 1

SELF="$(basename "${BASH_SOURCE[0]}")"

# The two entry skills are excluded from the scans below.
WI_MD="skills/workflow-init/SKILL.md"
CI_MD="skills/clarify-intent/SKILL.md"

# The call-site labels stage 3 removed; neither may co-occur with the tool name.
WI_OLD_LABEL='A4'
CI_OLD_LABEL='CI-C2'

# Assembled at runtime so this file's own grep patterns are not what the greps find.
TOOL="Todo""Write"

PASS=0
FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
check() {
  local desc="$1" expected="$2" actual="$3"
  if [ "$actual" = "$expected" ]; then pass "$desc"
  else fail "$desc -- expected [$expected] got [$actual]"; fi
}

echo "--- C3: nothing outside the two skills is left pinned to the removed call ---"

# `scripts/` is searched when present (it is a per-skill subdirectory in this repo,
# not a root-level tree); `skills/` and `tests/` must exist or the greps below
# would report "clean" by searching nothing.
SEARCH_ROOTS=(skills scripts tests)
EXISTING_ROOTS=()
for r in "${SEARCH_ROOTS[@]}"; do [ -d "$r" ] && EXISTING_ROOTS+=("$r"); done
MISSING_REQUIRED=""
for r in skills tests; do [ -d "$r" ] || MISSING_REQUIRED="$MISSING_REQUIRED$r "; done
check "C3 precondition: required search roots exist" "" "$MISSING_REQUIRED"

# C3a — no third-party file names the old label and the checklist tool on the
# same line. Such a line documents "the checklist fires at A4 / CI-C2".
CO_OCCUR="$(grep -rnE "(${WI_OLD_LABEL}\.|${CI_OLD_LABEL}\.)" \
  --include='*.md' --include='*.sh' --include='*.js' \
  --exclude="$SELF" --exclude-dir=_archive \
  "${EXISTING_ROOTS[@]}" 2>/dev/null \
  | grep -F "$TOOL" \
  | grep -v -e "^$WI_MD:" -e "^$CI_MD:" | tr '\n' ' ')"
check "C3a no file outside the two skills ties the old label to the $TOOL call" "" "$CO_OCCUR"

# C3b — the silent-break class C3a cannot see: a file that asserts on the
# checklist line's CONTENT without quoting its label. Scoped to files that also
# name one of the two owning skills, so an unrelated future $TOOL user is not
# swept in (CPR-UNV: the invariant is about coupling, not about the tool).
COUPLED=""
while IFS= read -r f; do
  [ -n "$f" ] || continue
  case "$f" in "$WI_MD"|"$CI_MD") continue ;; esac
  if grep -qE 'workflow-init|clarify-intent' "$f"; then
    COUPLED="$COUPLED$f "
  fi
done < <(grep -rl -F "$TOOL" \
  --include='*.md' --include='*.sh' --include='*.js' \
  --exclude="$SELF" --exclude-dir=_archive \
  "${EXISTING_ROOTS[@]}" 2>/dev/null | sort)
check "C3b no workflow-init/clarify-intent-coupled file still references $TOOL" "" "$COUPLED"

echo ""
echo "=== feature-1644-todowrite-removal: PASS=$PASS FAIL=$FAIL ==="
[ "$FAIL" -eq 0 ]
