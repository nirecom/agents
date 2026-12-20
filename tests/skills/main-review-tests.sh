#!/usr/bin/env bash
# Tests: skills/review-tests/SKILL.md
# Tags: frontmatter, tests, review, accept-answer, scope:common
# Behavioural tests for the review-tests gate (gate.js exports) and the exit 3 launch of
# bin/codex-review-loop-next-action. SKILL.md prose checks were removed (#1452).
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

echo "=== review-tests gate behavioural tests ==="

case_begin "test-reviewer-launch-model" "skills/review-tests/SKILL.md"
# #2100 Step 5, #3275: the exit 3 test-reviewer launch passes the reviewer model of
# resolve-role-model --role reviewer (named through the resolver command or as the resolved value).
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

GATE_JS="$ROOT/skills/review-tests/scripts/gate.js"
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

case_begin "rt1c-hard-gap" "skills/review-tests/SKILL.md"
# shellcheck disable=SC2059
rt_eq "P9b a HARD heavy line is a HIGH gap" "high=1 advisory=0" "$(gate_probe heavy "$(printf "$HEAVY_ROW" HARD no)")"
# shellcheck disable=SC2059
rt_eq "P9b a HARD line with shrinks=yes is advisory only" "high=0 advisory=1" "$(gate_probe heavy "$(printf "$HEAVY_ROW" HARD yes)")"
case_end

case_begin "rt1c-warn-advisory" "skills/review-tests/SKILL.md"
# shellcheck disable=SC2059
rt_eq "P9c a WARN heavy line is advisory only" "high=0 advisory=1" "$(gate_probe heavy "$(printf "$HEAVY_ROW" WARN no)")"
case_end

case_begin "rt1a-time-hard-limit-tag" "skills/review-tests/SKILL.md"
rt_eq "P9e a dup-group-keep:time-hard-limit tag over a time-hard-limit row is a claim to judge" \
  "high=- judge=dup-group-keep" "$(gate_probe append timeHard 'TL2, dup-group-keep:time-hard-limit')"
case_end

case_begin "rt1a-tier-unknown-unverifiable" "skills/review-tests/SKILL.md"
rt_eq "P9f the gate reports tier ? as unverifiable and never as a gap" \
  "high=- judge=time-unverifiable" "$(gate_probe append timeUnknown 'TL2')"
case_end

echo ""
echo "=== Results: $PASS passed, $FAIL failed ==="
[ "$FAIL" -eq 0 ]
