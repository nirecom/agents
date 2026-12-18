#!/usr/bin/env bash
# Tests: skills/review-tests/SKILL.md
# Tags: frontmatter, tests, review, accept-answer, scope:common
# lang-check: ignore -- assertions match Japanese wording in the SKILL.md under test.
# Structural tests for skills/review-tests/SKILL.md
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ROOT="$SCRIPT_CHECKOUT_ROOT"
PASS=0
FAIL=0
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
harness_isolate
pass() { echo "  PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "  FAIL: $1"; FAIL=$((FAIL + 1)); }

SKILL="$ROOT/skills/review-tests/SKILL.md"

echo "=== review-tests skill structural tests ==="

case_begin "skill-file-exists" "skills/review-tests/SKILL.md"
# --- Normal case 1: SKILL.md exists ---
if [ -f "$SKILL" ]; then
    pass "SKILL.md exists"
else
    fail "SKILL.md does not exist"
fi
case_end

case_begin "frontmatter-required-fields" "skills/review-tests/SKILL.md"
# --- Normal case 2: frontmatter has required fields ---
for field in name description model; do
    if [ -f "$SKILL" ] && grep -qE "^${field}:" "$SKILL" 2>/dev/null; then
        pass "frontmatter has '$field'"
    else
        fail "frontmatter missing '$field'"
    fi
done
case_end

case_begin "name-field-correct" "skills/review-tests/SKILL.md"
# --- Normal case 3: name field is review-tests ---
if [ -f "$SKILL" ] && grep -qE '^name: review-tests$' "$SKILL" 2>/dev/null; then
    pass "name is 'review-tests'"
else
    fail "name is not 'review-tests'"
fi
case_end

case_begin "model-is-sonnet" "skills/review-tests/SKILL.md"
# --- Normal case 4: model is sonnet ---
if [ -f "$SKILL" ] && grep -qE '^model: sonnet$' "$SKILL" 2>/dev/null; then
    pass "frontmatter model is 'sonnet'"
else
    fail "frontmatter model is not 'sonnet'"
fi
case_end

case_begin "frontmatter-effort-absent" "skills/review-tests/SKILL.md"
# --- Normal case 5: effort is ABSENT (effort: line removed in #2100) ---
# Requires write_code to delete 'effort:' from frontmatter — FAILS until then.
if [ -f "$SKILL" ] && grep -qE '^effort:' "$SKILL" 2>/dev/null; then
    fail "frontmatter 'effort:' must be absent (was not yet removed)"
else
    pass "frontmatter 'effort:' is absent"
fi
case_end

case_begin "procedure-section-present" "skills/review-tests/SKILL.md"
# --- Normal case 6: has ## Procedure section ---
if [ -f "$SKILL" ] && grep -qE '^## Procedure' "$SKILL" 2>/dev/null; then
    pass "has ## Procedure section"
else
    fail "missing ## Procedure section"
fi
case_end

case_begin "rules-section-present" "skills/review-tests/SKILL.md"
# --- Normal case 7: has ## Rules section ---
if [ -f "$SKILL" ] && grep -qE '^## Rules' "$SKILL" 2>/dev/null; then
    pass "has ## Rules section"
else
    fail "missing ## Rules section"
fi
case_end

case_begin "step-labels-present" "skills/review-tests/SKILL.md"
# --- Normal case 8: step labels RT-1 through RT-5 present ---
for label in RT-1 RT-2 RT-3 RT-4 RT-5; do
    if [ -f "$SKILL" ] && grep -qF "$label" "$SKILL" 2>/dev/null; then
        pass "step label '$label' present"
    else
        fail "step label '$label' missing"
    fi
done
case_end

case_begin "run-codex-loop-reference" "skills/review-tests/SKILL.md"
# --- Normal case 9: drives Codex via run-codex-review-loop.sh ---
if [ -f "$SKILL" ] && grep -qF 'run-codex-review-loop.sh' "$SKILL" 2>/dev/null; then
    pass "SKILL.md references run-codex-review-loop.sh"
else
    fail "SKILL.md does not reference run-codex-review-loop.sh"
fi
case_end

case_begin "test-reviewer-launch-model" "skills/review-tests/SKILL.md"
# --- Normal case 9b (#2100 Step 5, #3275): the exit 3 test-reviewer launch passes the
# reviewer model of resolve-role-model --role reviewer. #3275 moved the exit branch out of
# SKILL.md into bin/codex-review-loop-next-action, so the launch is read from its exit 3 output:
# the model is either named through the resolver command or given as the resolved value.
NEXT_ACTION="$ROOT/bin/codex-review-loop-next-action"
CTL_9B="$(mktemp -d)"
spawn="$(cd "$CTL_9B" && node "$NEXT_ACTION" --format test-review --stage review-tests --exit 3 --control-dir "$CTL_9B" 2>&1 || true)"
want_model="$(node "$ROOT/bin/resolve-role-model" --role reviewer 2>/dev/null | sed -n 's/^model=//p' | head -n 1 || true)"
rm -rf "$CTL_9B"
if [ ! -f "$NEXT_ACTION" ]; then
    fail "9b: bin/codex-review-loop-next-action does not exist yet"
elif ! printf '%s' "$spawn" | grep -qF 'test-reviewer'; then
    fail "9b: exit 3 output does not name the test-reviewer launch — output: $spawn"
elif printf '%s' "$spawn" | grep -qF 'resolve-role-model' \
    && printf '%s' "$spawn" | grep -qE -- '--role reviewer([^-a-z]|$)' \
    && printf '%s' "$spawn" | grep -qE 'model[=:]'; then
    pass "9b: exit 3 test-reviewer launch passes model= from resolve-role-model --role reviewer"
elif [ -n "$want_model" ] && printf '%s' "$spawn" | grep -qE "model[=:] ?\`?${want_model}([^-a-z0-9]|$)"; then
    pass "9b: exit 3 test-reviewer launch passes the resolved reviewer model ($want_model)"
else
    fail "9b: exit 3 test-reviewer launch passes neither resolve-role-model --role reviewer nor model: ${want_model:-?} — output: $spawn"
fi
case_end

case_begin "references-test-design" "skills/review-tests/SKILL.md"
# --- Normal case 10: references test-design.md ---
if [ -f "$SKILL" ] && grep -qF 'test-design.md' "$SKILL" 2>/dev/null; then
    pass "SKILL.md references test-design.md"
else
    fail "SKILL.md does not reference test-design.md"
fi
case_end

case_begin "review-tests-complete-sentinel" "skills/review-tests/SKILL.md"
# --- Normal case 11: WORKFLOW_REVIEW_TESTS_COMPLETE sentinel present ---
if [ -f "$SKILL" ] && grep -qF 'WORKFLOW_REVIEW_TESTS_COMPLETE' "$SKILL" 2>/dev/null; then
    pass "WORKFLOW_REVIEW_TESTS_COMPLETE sentinel present"
else
    fail "WORKFLOW_REVIEW_TESTS_COMPLETE sentinel missing"
fi
case_end

case_begin "review-tests-warnings-sentinel" "skills/review-tests/SKILL.md"
# --- Normal case 12: WORKFLOW_REVIEW_TESTS_WARNINGS sentinel present ---
if [ -f "$SKILL" ] && grep -qF 'WORKFLOW_REVIEW_TESTS_WARNINGS' "$SKILL" 2>/dev/null; then
    pass "WORKFLOW_REVIEW_TESTS_WARNINGS sentinel present"
else
    fail "WORKFLOW_REVIEW_TESTS_WARNINGS sentinel missing"
fi
case_end

case_begin "no-absolute-paths" "skills/review-tests/SKILL.md"
# --- Edge case 13: no absolute paths (public repo leak check) ---
if [ -f "$SKILL" ] && grep -qiE '(^|[^a-zA-Z])(c:/|/home/|/Users/)' "$SKILL" 2>/dev/null; then
    fail "absolute path found in SKILL.md (public repo leak)"
else
    pass "no absolute paths in SKILL.md"
fi
case_end

case_begin "no-private-repo-references" "skills/review-tests/SKILL.md"
# --- Edge case 14: no references to my-private-repo/ ---
if [ -f "$SKILL" ] && grep -qF 'my-private-repo/' "$SKILL" 2>/dev/null; then
    fail "SKILL.md references my-private-repo/ (private repo leak)"
else
    pass "no references to my-private-repo/ in SKILL.md"
fi
case_end

# #2814 audit run-0012 2: a round 2+ rerun falling back to test-reviewer passes the previous round's findings.
case_begin "fallback-rerun-passes-previous-findings" "skills/review-tests/SKILL.md"
RT_LINE="$(grep -iE 'round 2' "$SKILL" 2>/dev/null | grep -F 'test-reviewer' | grep -iE 'findings|concerns|指摘' || true)"
if [ -n "$RT_LINE" ]; then
    pass "a line hands the previous findings to test-reviewer on a round 2+ fallback"
else
    fail "no line names round 2, test-reviewer and the findings together"
fi
if printf '%s\n' "$RT_LINE" | grep -qiE '(previous|prior|preceding|last) round|直前の round'; then
    pass "that line scopes the findings to the previous round"
else
    fail "that line does not scope the findings to the previous round"
fi
case_end

echo ""
echo "--- P: feature-2327 review-tests SKILL.md checks ---"

# P1: RT-6 has the second-review line (write_code complete: follow next-step, no re-run /write-code)
# Stop the awk block at the next RT-N. or ## header to avoid capturing Rules section.
if [ -f "$SKILL" ]; then
  RT6_BLOCK=$(awk '/^RT-6\./{f=1} f && (/^RT-[0-9]/ || /^## /) && !/^RT-6/{exit} f{print}' "$SKILL")
  if echo "$RT6_BLOCK" | grep -qiE "/write-code|write_code"; then
    pass "P1a RT-6 references write-code in second-review guidance"
  else
    fail "P1a RT-6 does not mention write-code (expected second-review guidance)"
  fi
  if echo "$RT6_BLOCK" | grep -qiE "do not re.run|not re-run|not re.run"; then
    pass "P1b RT-6 says do not re-run /write-code after second review"
  else
    fail "P1b RT-6 missing do-not-re-run /write-code guidance"
  fi
fi

# P2: RT-3 exit 8 line says "review scope unchanged" not "test files unchanged"
if [ -f "$SKILL" ]; then
  EXIT8_LINES=$(grep -i "exit 8" "$SKILL")
  if echo "$EXIT8_LINES" | grep -qi "review scope unchanged"; then
    pass "P2a RT-3 exit 8 uses 'review scope unchanged'"
  else
    fail "P2a RT-3 exit 8 missing 'review scope unchanged'"
  fi
  if echo "$EXIT8_LINES" | grep -qi "test files unchanged"; then
    fail "P2b RT-3 exit 8 still contains 'test files unchanged' (must be updated)"
  else
    pass "P2b RT-3 exit 8 does not say 'test files unchanged'"
  fi
fi

# P3: RT-5a uses bin/compute-review-scope-fingerprint.js and mentions HALT on non-zero
if [ -f "$SKILL" ]; then
  RT5A_BLOCK=$(awk '/^RT-5a\./{f=1} f && /^RT-[0-9]/ && !/^RT-5a/{exit} f{print}' "$SKILL")
  if echo "$RT5A_BLOCK" | grep -qF "compute-review-scope-fingerprint"; then
    pass "P3a RT-5a references compute-review-scope-fingerprint.js"
  else
    fail "P3a RT-5a does not reference compute-review-scope-fingerprint.js"
  fi
  if echo "$RT5A_BLOCK" | grep -qiE "HALT|halt|non.zero"; then
    pass "P3b RT-5a mentions HALT on non-zero"
  else
    fail "P3b RT-5a missing HALT on non-zero"
  fi
fi

# P4: the RT-5b/5c returned line (#2824) uses fingerprint= not token=
if [ -f "$SKILL" ]; then
  SENTINEL_LINES=$(grep -E "WORKFLOW_REVIEW_TESTS_(COMPLETE|WARNINGS)" "$SKILL")
  if echo "$SENTINEL_LINES" | grep -qE "fingerprint=\\\$\{FINGERPRINT\}|fingerprint=\${FINGERPRINT}"; then
    pass "P4a RT-5b/5c returned line uses fingerprint=\${FINGERPRINT}"
  else
    fail "P4a RT-5b/5c returned line does not use fingerprint=\${FINGERPRINT}"
  fi
  if echo "$SENTINEL_LINES" | grep -qF "token="; then
    fail "P4b RT-5b/5c returned line still uses token= (must use fingerprint=)"
  else
    pass "P4b RT-5b/5c returned line does not use token="
  fi
fi

# P5: RT-2 references bin/select-review-scope.js
if [ -f "$SKILL" ] && grep -qF "select-review-scope" "$SKILL"; then
  pass "P5 RT-2 references bin/select-review-scope.js"
else
  fail "P5 RT-2 missing reference to bin/select-review-scope.js"
fi

# P6: RT-2 Round-2 LOW items preserved
if [ -f "$SKILL" ]; then
  if grep -qF "resolve-plans-dir" "$SKILL"; then
    pass "P6b RT-2 references resolve-plans-dir.md for PLANS_DIR"
  else
    fail "P6b RT-2 missing resolve-plans-dir.md reference"
  fi
  # #1993 S6: RT-2 assembles the review input through the CLI, not the Write tool.
  if awk '/^RT-2\./{f=1} f && /^RT-3\./{exit} f{print}' "$SKILL" | grep -qF "assemble-test-review-input"; then
    pass "P6c RT-2 references assemble-test-review-input"
  else
    fail "P6c RT-2 missing assemble-test-review-input reference"
  fi
fi

# P7: Rules section delegates scope to bin/select-review-scope.js
if [ -f "$SKILL" ]; then
  RULES_BLOCK=$(awk '/^## Rules/{f=1} f && /^## / && !/^## Rules/{exit} f{print}' "$SKILL")
  if echo "$RULES_BLOCK" | grep -qF "select-review-scope"; then
    pass "P7 Rules section delegates scope to bin/select-review-scope.js"
  else
    fail "P7 Rules section does not delegate scope to bin/select-review-scope.js"
  fi
fi

# P8: SKILL.md <=100 lines
if [ -f "$SKILL" ]; then
  LINES_P8=$(wc -l < "$SKILL")
  if [ "$LINES_P8" -le 100 ]; then
    pass "P8 review-tests SKILL.md is $LINES_P8 lines (<=100)"
  else
    fail "P8 review-tests SKILL.md is $LINES_P8 lines, exceeds 100"
  fi
fi

# P9 (#2932): RT-1c heavy test gate and the RT-1a time-hard-limit / tier-`?` rules.
# rt_block <label> — the step's lines, from `<label>.` up to the next top-level `RT-` step.
rt_block() { awk -v l="$1." 'index($0, l) == 1 { f = 1; print; next } f && /^RT-[0-9]/ { exit } f { print }' "$SKILL"; }
# rt_has <name> <block> <ERE> — pass when some line of the block matches the ERE.
rt_has() { if printf '%s\n' "$2" | grep -qE -- "$3"; then pass "$1"; else fail "$1" "block=${2:0:300}"; fi; }
# #3275 commit 5: gate.js replaces RT-0 and RT-1a..1d. The SKILL.md keeps the step that runs it
# and how its HIGH_COUNT is counted; the classification pins run gate.js's exports.
GATE_JS="$ROOT/skills/review-tests/scripts/gate.js"
GATE_STEP="$(awk '/^RT-[0-9]+[a-z]?\./ { if (b ~ /scripts\/gate\.js/) printf "%s", b; b = "" }
  { b = b $0 "\n" } END { if (b ~ /scripts\/gate\.js/) printf "%s", b }' "$SKILL")"
GATE_TEXT="$(for f in "$GATE_JS" "${GATE_JS%.js}"/*.js; do [ -f "$f" ] && cat "$f"; done; true)"
GATE_NODE="$GATE_JS"
command -v cygpath >/dev/null 2>&1 && GATE_NODE="$(cygpath -m "$GATE_JS")"
# gate_probe heavy <text> | append <key> <tags> — `high=<n> advisory|judge=<kinds>`, or `error`.
GATE_PROBE_JS='const [g, mode, a, b] = process.argv.slice(1); const m = require(g);
if (mode === "heavy") { const r = m.classifyHeavy(a); process.stdout.write("high=" + r.high.length + " advisory=" + r.advisory.length); }
else { const O = "tests/skills/old-case.js", E = O + "\\,40\\,0";
  const row = (v, r, t, via, x, time) => ["tests/skills/new-case.js", v, r, t, t === "-" ? "-" : "40", E, via, x, "node", "-", time].join("\t");
  const rows = { timeHard: row("new", "time-hard-limit", "-", "-", E, O + ":HARD:median:5"), timeUnknown: row("append", "exact", O, E, "-", O + ":?:-:0") };
  const r = m.classifyAppendRows(rows[a], { tagsOf: () => b }); const k = (l) => l.map((e) => e.kind).sort().join(",") || "-";
  process.stdout.write("high=" + k(r.high) + " judge=" + k(r.judge)); }'
gate_probe() {
  [ -f "$GATE_JS" ] || { printf 'error'; return 0; }
  (cd "${TMPDIR:-/tmp}" && run_with_timeout 60 node -e "$GATE_PROBE_JS" "$GATE_NODE" "$@") 2>/dev/null || printf 'error'
}
rt_eq() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$2 got=$3"; fi; }
HEAVY_ROW="HEAVY: tests/a.sh tier=%s basis=median samples=5 median=200 host=h shrinks=%s"

case_begin "rt1c-names-check-heavy-tests" "skills/review-tests/SKILL.md"
rt_has "P9a review-tests SKILL.md runs scripts/gate.js" "$GATE_STEP" 'review-tests/scripts/gate\.js'
rt_has "P9a gate.js runs scripts/check-heavy-tests.sh" "$GATE_TEXT" 'check-heavy-tests\.sh'
case_end

case_begin "rt1c-hard-gap-rt5c-without-codex" "skills/review-tests/SKILL.md"
# shellcheck disable=SC2059
rt_eq "P9b a HARD heavy line is a HIGH gap" "high=1 advisory=0" "$(gate_probe heavy "$(printf "$HEAVY_ROW" HARD no)")"
# shellcheck disable=SC2059
rt_eq "P9b a HARD line with shrinks=yes is advisory only" "high=0 advisory=1" "$(gate_probe heavy "$(printf "$HEAVY_ROW" HARD yes)")"
rt_has "P9b the gate's HIGH_COUNT is counted directly in RT-5c" "$GATE_STEP" 'HIGH_COUNT[^.]*RT-5c|RT-5c[^.]*HIGH_COUNT'
rt_has "P9b the gate's HIGH rows stay out of the codex input" "$GATE_STEP$GATE_TEXT" '(not|never|without|no)[^.]*(codex|RT-3)'
case_end

case_begin "rt1c-warn-advisory" "skills/review-tests/SKILL.md"
# shellcheck disable=SC2059
rt_eq "P9c a WARN heavy line is advisory only" "high=0 advisory=1" "$(gate_probe heavy "$(printf "$HEAVY_ROW" WARN no)")"
case_end

case_begin "rt1c-exit-warnings-accepted" "skills/review-tests/SKILL.md"
rt_has "P9d the gate's HIGH exit is WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED" "$GATE_STEP$GATE_TEXT" 'WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED'
case_end

# #3262: the WARNINGS_ACCEPTED exit carries the step=/kind= accept reason (the ask rule's dialog is the
# approval); the #3249 dialog CLI and answer=<seq> are retired, and no free-text reason form remains.
case_begin "rules-exit-names-the-accept-reason-form" "skills/review-tests/SKILL.md"
SKILL_ALL="$(cat "$SKILL")"
rt_has "P9g the WARNINGS_ACCEPTED exit is emitted with step=review_tests kind=review-tests-warnings" "$SKILL_ALL" 'WARNINGS_ACCEPTED: step=review_tests kind=review-tests-warnings'
if printf '%s\n' "$SKILL_ALL" | grep -qE 'accept-approval-dialog|answer=<seq>'; then fail "P9g the retired dialog CLI / answer=<seq> form is gone" "found accept-approval-dialog or answer=<seq>"
else pass "P9g the retired dialog CLI / answer=<seq> form is gone"; fi
if printf '%s\n' "$SKILL_ALL" | grep -qF 'WARNINGS_ACCEPTED: {reason}'; then fail "P9g no free-text {reason} form remains" "found WARNINGS_ACCEPTED: {reason}"
else pass "P9g no free-text {reason} form remains"; fi
case_end

case_begin "rt1a-time-hard-limit-tag" "skills/review-tests/SKILL.md"
rt_eq "P9e the gate returns a dup-group-keep:time-hard-limit tag over a time-hard-limit row as a claim to judge" \
  "high=- judge=dup-group-keep" "$(gate_probe append timeHard 'TL2, dup-group-keep:time-hard-limit')"
rt_has "P9e append-vs-new.md backs the tag only by reason time-hard-limit" \
  "$(cat "$ROOT/skills/_shared/test-design/append-vs-new.md")" 'time-hard-limit[^.]*claim[^.]*time-hard-limit'
case_end

case_begin "rt1a-tier-unknown-unverifiable" "skills/review-tests/SKILL.md"
rt_eq "P9f the gate reports tier ? as unverifiable and never as a gap" \
  "high=- judge=time-unverifiable" "$(gate_probe append timeUnknown 'TL2')"
case_end

# P10 (#1993 S6/S9): RT-3 exit 10 row and a foreground-only fallback.
RT3="$(rt_block RT-3)"

case_begin "rt3-exit-10-row" "skills/review-tests/SKILL.md"
rt_has "P10a RT-3 has an exit 10 row" "$RT3" '^- exit 10'
case_end

case_begin "fallback-foreground-not-background" "skills/review-tests/SKILL.md"
rt_has "P10b the exit 3 fallback says foreground" "$RT3" '[Ff]oreground'
rt_has "P10b the exit 3 fallback forbids run_in_background" "$RT3" '(not|never|no)[^.]*run_in_background|run_in_background[^.]*(forbidden|prohibited|never)'
case_end

echo ""
echo "=== Results: $PASS passed, $FAIL failed ==="
[ "$FAIL" -eq 0 ]
