#!/usr/bin/env bash
# Tests: bin/lib/check-migration-blocks.js, bin/lib/check-migration-blocks/retired-tokens.txt
# Tags: retired-tokens, residue, migration-blocks, static-check, bin, scope:issue-specific, layer:TL2, test-lang-exception:e2e
# #2687 C4: the jobs-to-lanes migration of the retired-token registry, run as --all over fixture
# repos that carry the real registry, and over this checkout as the backstop of the pre-commit gate.
# This file writes the old short flag as a fixture; the registry allow-lists it for that.
# TL3 gap (what this test does NOT catch):
# - the installed pre-commit hook calling the checker with --staged; a real commit proves that wiring.
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
T="$(np "$(make_tmp)")"
readonly T
harness_isolate "$T/iso"
trap 'rm -rf "$T"' EXIT
CHECKER="$SCRIPT_CHECKOUT_ROOT/bin/lib/check-migration-blocks.js"
REGISTRY_REL="bin/lib/check-migration-blocks/retired-tokens.txt"
MIG=jobs-to-lanes
SEQ=0

# new_repo — a fixture repo holding the real registry; sets REPO.
new_repo() {
  SEQ=$((SEQ + 1))
  REPO="$T/r$SEQ"
  harness_git_init "$REPO"
  git -C "$REPO" config core.autocrlf false
  mkdir -p "$REPO/$(dirname "$REGISTRY_REL")"
  cp "$SCRIPT_CHECKOUT_ROOT/$REGISTRY_REL" "$REPO/$REGISTRY_REL"
}

# put <rel> <line>... — write the lines to REPO/<rel> and track the file.
put() {
  local rel="$1"; shift
  mkdir -p "$(dirname "$REPO/$rel")"
  printf '%s\n' "$@" > "$REPO/$rel"
  git -C "$REPO" add -A
}

# run_checker [<root>] — the checker in --all mode; sets GATE_OUT / GATE_RC.
run_checker() {
  GATE_RC=0
  GATE_OUT="$(cd "$T" && run_with_timeout 150 node "$CHECKER" --all "${1:-$REPO}" 2>&1)" || GATE_RC=$?
}

# expect_rc <name> <rc> — GATE_RC is <rc>.
expect_rc() {
  if [ "$GATE_RC" = "$2" ]; then pass "$1"; else fail "$1" "want rc=$2 got rc=$GATE_RC out=$(printf '%q' "$GATE_OUT")"; fi
}

# expect_says <name> <text> — GATE_OUT contains <text>.
expect_says() {
  if [[ "$GATE_OUT" == *"$2"* ]]; then pass "$1"; else fail "$1" "missing '$2' in out=$(printf '%q' "$GATE_OUT")"; fi
}

case_begin "registry-declares-the-migration" "bin/lib/check-migration-blocks/retired-tokens.txt"
# Without the migration every fixture case below would pass for nothing.
if grep -qE "^# migration $MIG " "$SCRIPT_CHECKOUT_ROOT/$REGISTRY_REL"; then
  pass "the registry declares $MIG"
else
  fail "the registry declares $MIG" "no '# migration $MIG' line in $REGISTRY_REL"
fi
case_end

case_begin "resource-words-fail-outside-the-allow-list" "bin/lib/check-migration-blocks.js"
while IFS='|' read -r name line; do
  new_repo
  put hooks/new-tool.sh '#!/usr/bin/env bash' "$line"
  run_checker
  expect_rc "resource word: $name fails" 1
  expect_says "resource word: $name names the migration" "$MIG"
  expect_says "resource word: $name names the file and line" "hooks/new-tool.sh:2"
done <<'ROWS'
a short flag|bash tests/run-all.sh -j 2
ROWS
# The old identifiers (variables, record keys) come from the registry: an allow line never covers
# word tokens, so a literal here would be a real-tree hit.
words=()
while read -r _ _ mig word; do
  if [ "$mig" = "$MIG" ]; then words+=("$word"); fi
done < <(grep -E "^# word $MIG " "$SCRIPT_CHECKOUT_ROOT/$REGISTRY_REL" | tr -d '\r')
if [ "${#words[@]}" -gt 0 ]; then pass "old identifiers: the registry lists some"; else fail "old identifiers: the registry lists some" "no '# word $MIG' line"; fi
new_repo
put hooks/old-names.sh "${words[@]/%/=3}"
run_checker
expect_rc "old identifiers: the run fails" 1
for i in "${!words[@]}"; do
  expect_says "old identifier ${words[$i]} is reported at its line" "hooks/old-names.sh:$((i + 1)): error: retired token '${words[$i]}' of migration $MIG"
done
case_end

case_begin "other-sense-phrases-pass" "bin/lib/check-migration-blocks.js"
# The word `job` itself is not in the registry, neither in a line nor in a file path.
new_repo
put hooks/other-sense.sh '#!/usr/bin/env bash' 'JOB_PID=$!' '# stop it with shell job control' '# the cron job runs at three'
put bin/run-jobs.sh '#!/usr/bin/env bash' 'echo clean'
run_checker
expect_rc "other sense: a job pid, job control, a cron job and a job file path pass" 0
case_end

case_begin "allow-listed-file-passes" "bin/lib/check-migration-blocks.js"
new_repo
put tests/lib/command-guard/resolve-target.js 'const flag = "-j";' 'const n = 2; // git -j 2'
put tests/lib/command-guard/neighbour.js 'const flag = "-j";' 'const n = 2; // git -j 2'
run_checker
expect_rc "allow list: the run fails on the neighbour only" 1
expect_says "allow list: control, the same lines outside the allow list are reported" "tests/lib/command-guard/neighbour.js"
if [[ "$GATE_OUT" == *"command-guard/resolve-target.js"* ]]; then
  fail "allow list: the allow-listed file is not reported" "out=$(printf '%q' "$GATE_OUT")"
else
  pass "allow list: the allow-listed file is not reported"
fi
case_end

case_begin "real-tree-has-no-residue" "bin/lib/check-migration-blocks.js"
run_checker "$SCRIPT_CHECKOUT_ROOT"
hits="$(printf '%s\n' "$GATE_OUT" | grep -F "$MIG" || true)"
if [ -z "$hits" ]; then pass "self: this checkout has no $MIG hit"; else fail "self: this checkout has no $MIG hit" "$hits"; fi
expect_rc "self: the checker passes over this checkout" 0
case_end

echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[[ "$FAIL" -eq 0 ]]
