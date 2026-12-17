#!/usr/bin/env bash
# Tests: skills/make-outline-plan/SKILL.md, skills/review-tests/SKILL.md, skills/run-tests/SKILL.md, skills/write-tests/SKILL.md, skills/write-code/SKILL.md, rules/shell-commands.md, CLAUDE.md, skills/make-detail-plan/SKILL.md, skills/review-plan-security/SKILL.md, skills/review-code-security/SKILL.md, skills/deep-research/SKILL.md, skills/_shared/codex-review-loop.md, skills/_shared/codex-review-loop/exit-codes.md
# Tags: TL1, static, prompt-budget, ratchet, feature-3275, scope:issue-specific, test-lang-exception:text-only
# Prompt-size ratchet (#3275): each file's code-point count must not exceed its cap.
# BUDGET_TABLE below is the single source of truth for caps and budgets; lower a cap
# when a file shrinks, never raise it. Counts are UTF-8 code points ([...text].length),
# equal to `wc -m` under a UTF-8 locale (checked by the wc-parity case).
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# path|cap|budget|group
#   cap    — ratchet: the count measured after the #3275 cuts (or lower, after a later cut). Always enforced.
#   budget — final per-file target, enforced; "-" = the file has no target, only its cap.
#   group  — rows sharing a group are summed against GROUP_BUDGETS; "-" = no group.
IFS= read -r -d '' BUDGET_TABLE <<'TABLE'
skills/make-outline-plan/SKILL.md|10792|10800|core5
skills/review-tests/SKILL.md|9799|9800|core5
skills/run-tests/SKILL.md|7838|8800|core5
skills/write-tests/SKILL.md|6478|6600|core5
skills/write-code/SKILL.md|4902|5800|core5
rules/shell-commands.md|4784|4800|-
CLAUDE.md|2789|-|-
skills/make-detail-plan/SKILL.md|12811|-|-
skills/review-plan-security/SKILL.md|3955|-|-
skills/review-code-security/SKILL.md|7087|-|-
skills/deep-research/SKILL.md|1871|-|-
skills/_shared/codex-review-loop.md|15860|-|-
skills/_shared/codex-review-loop/exit-codes.md|12935|-|-
TABLE
BUDGET_TABLE="${BUDGET_TABLE%$'\n'}"

# group|total budget ("-" = no total budget).
GROUP_BUDGETS="core5|43000"

# measure <root> <rel-path>... — prints "<rel-path>|<code points>" per file, or "<rel-path>|MISSING".
measure() {
  local root="$1"
  shift
  local js='const fs = require("fs"), path = require("path"); const [root, ...rels] = process.argv.slice(1); for (const rel of rels) { const abs = path.join(root, rel); console.log(rel + "|" + (fs.existsSync(abs) ? [...fs.readFileSync(abs, "utf8")].length : "MISSING")); }'
  node -e "$js" "$root" "$@"
}

# check_column <table> <root> <column: 2=cap 3=budget> — prints one line per file over its
# limit ("<path>: <n> chars, limit <l>, over by <d>"); exit 1 when any is over or missing.
check_column() {
  local table="$1" root="$2" col="$3" rels=() line rel n limit over=0
  while IFS='|' read -r rel _; do [ -n "$rel" ] && rels+=("$rel"); done <<<"$table"
  local counts
  counts="$(measure "$root" "${rels[@]}")" || return 2
  while IFS='|' read -r rel n; do
    limit="$(awk -F'|' -v r="$rel" -v c="$col" '$1 == r { print $c }' <<<"$table")"
    [ "$limit" = "-" ] && continue
    if [ "$n" = "MISSING" ]; then
      echo "$rel: MISSING"
      over=1
    elif [ "$n" -gt "$limit" ]; then
      echo "$rel: $n chars, limit $limit, over by $((n - limit))"
      over=1
    fi
  done <<<"$counts"
  return "$over"
}

echo "=== feature-3275 prompt budget ratchet ==="

case_begin "per-file-cap-ratchet" "skills/make-outline-plan/SKILL.md"
if report="$(check_column "$BUDGET_TABLE" "$SCRIPT_CHECKOUT_ROOT" 2)"; then
  pass "every file is within its cap"
else
  fail "files over their cap" "$(printf '%s' "$report" | tr '\n' ';')"
fi
case_end

case_begin "per-file-budget-when-set" "skills/make-outline-plan/SKILL.md"
if ! awk -F'|' '$3 != "-" { found = 1 } END { exit !found }' <<<"$BUDGET_TABLE"; then
  skip "no per-file budget set yet"
elif report="$(check_column "$BUDGET_TABLE" "$SCRIPT_CHECKOUT_ROOT" 3)"; then
  pass "every file with a budget is within it"
else
  fail "files over their budget" "$(printf '%s' "$report" | tr '\n' ';')"
fi
case_end

case_begin "group-total-budget-when-set" "skills/make-outline-plan/SKILL.md"
while IFS='|' read -r group gbudget; do
  [ -n "$group" ] || continue
  if [ "$gbudget" = "-" ]; then
    skip "group $group: total budget not set yet"
    continue
  fi
  mapfile -t grels < <(awk -F'|' -v g="$group" '$4 == g { print $1 }' <<<"$BUDGET_TABLE")
  total="$(measure "$SCRIPT_CHECKOUT_ROOT" "${grels[@]}" | awk -F'|' '{ s += $2 } END { print s + 0 }')"
  if [ "$total" -le "$gbudget" ]; then
    pass "group $group total $total <= $gbudget"
  else
    fail "group $group over its total budget" "$total chars, limit $gbudget, over by $((total - gbudget))"
  fi
done <<<"$GROUP_BUDGETS"
case_end

# The over-report must actually fire: a cap one below the real count has to fail and name the file.
case_begin "over-cap-is-reported" "skills/make-outline-plan/SKILL.md"
real="$(measure "$SCRIPT_CHECKOUT_ROOT" CLAUDE.md | cut -d'|' -f2)"
tight="CLAUDE.md|$((real - 1))|-|-"
if report="$(check_column "$tight" "$SCRIPT_CHECKOUT_ROOT" 2)"; then
  fail "a cap below the count was not reported"
elif [ "$report" = "CLAUDE.md: $real chars, limit $((real - 1)), over by 1" ]; then
  pass "over-cap report names the file and the excess"
else
  fail "over-cap report has the wrong shape" "$report"
fi
case_end

case_begin "missing-file-is-reported" "skills/make-outline-plan/SKILL.md"
if report="$(check_column "no/such/file.md|10|-|-" "$SCRIPT_CHECKOUT_ROOT" 2)"; then
  fail "a missing table file was not reported"
elif [ "$report" = "no/such/file.md: MISSING" ]; then
  pass "missing file is reported"
else
  fail "missing-file report has the wrong shape" "$report"
fi
case_end

# The counting rule claims parity with `wc -m`; hold it on every table file where the
# local wc counts code points (a two-byte sample counts as 1 character).
case_begin "node-count-equals-wc-m" "skills/make-outline-plan/SKILL.md"
if [ "$(printf '\303\251' | LC_ALL=C.UTF-8 wc -m 2>/dev/null | tr -d ' ')" != "1" ]; then
  skip "wc -m does not count UTF-8 code points in this environment"
else
  mismatch=""
  while IFS='|' read -r rel n; do
    w="$(LC_ALL=C.UTF-8 wc -m <"$SCRIPT_CHECKOUT_ROOT/$rel" | tr -d ' ')"
    [ "$w" = "$n" ] || mismatch="$mismatch $rel(node=$n wc=$w)"
  done < <(measure "$SCRIPT_CHECKOUT_ROOT" $(cut -d'|' -f1 <<<"$BUDGET_TABLE"))
  if [ -z "$mismatch" ]; then
    pass "node code-point count equals wc -m for every table file"
  else
    fail "node count differs from wc -m" "$mismatch"
  fi
fi
case_end

echo "PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
[ "$FAIL" -eq 0 ]
