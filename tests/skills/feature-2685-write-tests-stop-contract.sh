#!/usr/bin/env bash
# tests/skills/feature-2685-write-tests-stop-contract.sh
# Tests: skills/write-tests/SKILL.md, skills/review-tests/SKILL.md, skills/_shared/test-design/append-vs-new.md
# Tags: TL2, skills, write-tests, review-tests, scope:issue-specific, dup-group-keep:time-hard-limit
# #2685 S10-S12 prompt wiring: WT-5 / RT read bin/test-language-coverage, stop and ask on an
# unsupported-language reason, query per case group with --add-lines, split-then-append on size
# HARD, and RT raises the CLI rows as HIGH (WARNINGS_ACCEPTED exit). Placement is not pinned.
# TL3 gap (what this test does NOT catch):
# - the model actually stopping and calling AskUserQuestion on a live stop row
# Mitigation: tests/bin/feature-2685-route-unsupported-stop.sh pins the stop row the prompt reads.
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

WT_SKILL="$SCRIPT_CHECKOUT_ROOT/skills/write-tests/SKILL.md"
RT_SKILL="$SCRIPT_CHECKOUT_ROOT/skills/review-tests/SKILL.md"
TD_APPEND="$SCRIPT_CHECKOUT_ROOT/skills/_shared/test-design/append-vs-new.md"

# label_block <file> <start-ere> <stop-ere> — a step body from its label to the next sibling label.
label_block() {
  awk -v s="$2" -v e="$3" '$0 ~ s { on = 1; print; next } on && $0 ~ e { on = 0 } on { print }' "$1" 2>/dev/null
}
# has <label> <ere> <text> — pass when a line of <text> matches <ere>.
has() {
  if printf '%s\n' "$3" | grep -qE -- "$2"; then pass "$1"; else fail "$1" "nothing matched /$2/"; fi
}
# lines_with <text> <ere>... — the lines of <text> matching every <ere>.
lines_with() {
  local out="$1" e
  shift
  for e in "$@"; do out="$(printf '%s\n' "$out" | grep -E -- "$e")"; done
  printf '%s' "$out"
}

for _f in "$WT_SKILL" "$RT_SKILL" "$TD_APPEND"; do
  [ -f "$_f" ] || echo "missing: $_f" >&2
done
WT_TEXT="$(cat "$WT_SKILL" 2>/dev/null)"
RT_TEXT="$(cat "$RT_SKILL" 2>/dev/null)"
TDA_TEXT="$(cat "$TD_APPEND" 2>/dev/null)"
WT5_BLOCK="$(label_block "$WT_SKILL" '^WT-5\.' '^WT-[0-9]')"
# The stop and split details may live in WT-5 itself or in append-vs-new.md, which WT-5 points at.
WT5_OR_TDA="$WT5_BLOCK
$TDA_TEXT"
RT_OR_TDA="$RT_TEXT
$TDA_TEXT"

case_begin "wt5-reads-the-coverage-cli-and-stops-on-unsupported" "skills/write-tests/SKILL.md"
has "WT-5 block exists" '^WT-5\.' "$WT5_BLOCK"
has "WT-5 takes the changed code set from bin/test-language-coverage" 'test-language-coverage' "$WT5_BLOCK"
has "WT-5 names the unsupported-language stop" 'unsupported-language' "$WT5_BLOCK"
has "WT-5 points at append-vs-new.md" 'append-vs-new\.md' "$WT5_BLOCK"
has "the WT-5 stop asks with metadata.source=write-tests.unsupported-language" 'write-tests\.unsupported-language' "$WT5_OR_TDA"
case_end

case_begin "wt5-stop-answers-and-requery" "skills/write-tests/SKILL.md"
# S11: three answers to the stop, then the answered paths leave --sources and the query reruns.
has "answer 1: write the test in a supported language" '[Ww]rite (the |a )?tests? in a supported language' "$WT5_OR_TDA"
has "answer 2: do not test this path" '([Dd]o not|[Dd]on.t) test (this|these|the) paths?' "$WT5_OR_TDA"
has "answer 3: abort" '\<[Aa]bort\>' "$WT5_OR_TDA"
has "answered paths leave --sources before querying again" '.' \
  "$(lines_with "$WT5_OR_TDA" '[Aa]nswer' '([Dd]rop|[Rr]emove|[Ee]xclude|[Tt]ake out|[Oo]mit)' '(--sources|[Qq]uer(y|ies))' '([Rr]e-?quer|[Qq]uery again|[Aa]gain|[Rr]e-?run)')"
case_end

case_begin "rt-no-tests-is-not-high" "skills/review-tests/SKILL.md"
# S12: no-tests is the write_tests gate's concern, so RT does not raise it as HIGH.
has "no-tests is not raised as HIGH" '.' "$(lines_with "$RT_TEXT" 'no-tests' '([Nn]ot|[Nn]ever)' 'HIGH')"
case_end

case_begin "wt5-size-hard-is-split-then-append" "skills/write-tests/SKILL.md"
has "WT-5 names split-then-append" 'split-then-append' "$WT5_BLOCK"
has "the per-group query passes --add-lines" '--add-lines' "$WT5_OR_TDA"
case_end

case_begin "rt-asks-on-unsupported-and-raises-coverage-rows" "skills/review-tests/SKILL.md"
has "review-tests names the unsupported-language reason" 'unsupported-language' "$RT_TEXT"
has "review-tests asks with metadata.source=review-tests.unsupported-language" 'review-tests\.unsupported-language' "$RT_OR_TDA"
has "review-tests runs bin/test-language-coverage" 'test-language-coverage' "$RT_TEXT"
has "the coverage rows' exit is WARNINGS_ACCEPTED" '.' "$(lines_with "$RT_TEXT" 'test-language-coverage' 'WARNINGS_ACCEPTED')"
has "the coverage HIGH names uncovered-language" '.' "$(lines_with "$RT_TEXT" 'test-language-coverage' 'uncovered-language')"
case_end

case_begin "append-vs-new-holds-the-group-and-split-detail" "skills/_shared/test-design/append-vs-new.md"
has "append-vs-new.md derives S per case group" '[Cc]ase group' "$TDA_TEXT"
has "append-vs-new.md names --add-lines" '--add-lines' "$TDA_TEXT"
has "append-vs-new.md names split-then-append for size HARD" 'split-then-append' "$TDA_TEXT"
has "append-vs-new.md names the unsupported-language stop" 'unsupported-language' "$TDA_TEXT"
has "append-vs-new.md keeps runtime-unavailable beside it" 'runtime-unavailable' "$TDA_TEXT"
case_end

RT1A_BLOCK="$(label_block "$RT_SKILL" '^RT-1a\.' '^RT-[0-9]')"
RT1D_BLOCK="$(label_block "$RT_SKILL" '^RT-1d\.' '^RT-[0-9]')"

case_begin "append-vs-new-unwritten-target-and-untested-paths" "skills/_shared/test-design/append-vs-new.md"
has "a case target with no member of P enters S as the target itself" '.' \
  "$(lines_with "$TDA_TEXT" '[Cc]ase target with no member of P' 'enters S as the target itself')"
has "P members in no group's S are shown in case-plan-approve as untested; no approval revises the plan" '.' \
  "$(lines_with "$TDA_TEXT" 'members of P in no group.s S' 'write-tests\.case-plan-approve' 'paths left untested' '[Ww]ithout approval, revise the case plan')"
case_end

case_begin "append-vs-new-directory-query-and-language-first" "skills/_shared/test-design/append-vs-new.md"
has "a directory case target is also queried as itself; an append verdict is adopted" '.' \
  "$(lines_with "$TDA_TEXT" '[Ff]or a directory case target' 'query with the directory itself as S' 'adopt that row when its verdict is `append`')"
has "language is decided before destination; append counts only in the chosen language" '.' \
  "$(lines_with "$TDA_TEXT" '[Ll]anguage is decided before destination' '`append` target counts only when it is a file in the chosen language')"
has "an append target in another language re-queries with the same-language S members" '.' \
  "$(lines_with "$TDA_TEXT" '`append` target is not in the chosen language' 'query again with only the S members in that language')"
has "a --test-file append candidate in another language is not a gap" '.' \
  "$(lines_with "$TDA_TEXT" 'review-tests.*--test-file' 'append candidate in a language other than the reviewed file.s is not a gap')"
case_end

case_begin "rt1a-other-language-candidate-is-no-gap" "skills/review-tests/SKILL.md"
has "RT-1a block exists" '^RT-1a\.' "$RT1A_BLOCK"
has "RT-1a raises the viable candidate as HIGH unless its language differs" '.' \
  "$(lines_with "$RT1A_BLOCK" 'is a HIGH gap' 'unless the candidate.s language differs from the file.s')"
case_end

case_begin "rt1d-unsupported-high-and-confirmed-paths-excluded" "skills/review-tests/SKILL.md"
# Both halves are pinned on their own: losing either the HIGH rule or the exclusion fails a line.
has "RT-1d block exists" '^RT-1d\.' "$RT1D_BLOCK"
has "RT-1d: an unsupported row is a HIGH gap" '.' \
  "$(lines_with "$RT1D_BLOCK" 'test-language-coverage' '`unsupported` row is a HIGH gap')"
has "RT-1d: a confirmed \"do not test these paths\" path is never HIGH" '.' \
  "$(lines_with "$RT1D_BLOCK" 'never HIGH here.*nor is a path whose "do not test these paths" answer was confirmed')"
case_end

case_begin "append-vs-new-confirmed-paths-not-rt1d-gap" "skills/_shared/test-design/append-vs-new.md"
has "append-vs-new.md: a confirmed \"do not test these paths\" path is not an RT-1d gap" '.' \
  "$(lines_with "$TDA_TEXT" '"[Dd]o not test these paths" path whose answer review-tests confirmed is not an RT-1d gap')"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
