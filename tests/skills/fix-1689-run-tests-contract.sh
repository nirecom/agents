#!/usr/bin/env bash
# lang-check: ignore -- rows intentionally accept English/Japanese for the same regex needle (see below).
# tests/skills/fix-1689-run-tests-contract.sh
# Tests: skills/run-tests/scripts/diff-scope-driver.js, skills/run-tests/scripts/next-action.js
# Tags: run-tests, merge-base, recovery, scope:issue-specific, pwsh-not-required, TL2, baseline, test-lang-exception:text-only

# Pins the run-tests drivers' contract: the diff-scope driver's range choice and git invocations
# (#1638, #1779, #2148), and next-action.js's settle / baseline branches (#1689, #2431, #2517).
# Rows assert load-bearing tokens in the driver sources and the drivers' own output.

# TL3 gap: whether a model actually follows the RUN= lines, or whether the named commands
# work in a real repo, is not checked here -- see WORKFLOW_USER_VERIFIED preflight
# (bin/check-verification-gate.sh category: skill-orchestration).

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
# Harness only for case_begin/case_end markers; its counter guard keeps PASS/FAIL above.
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# `--` before the pattern: several patterns below start with a flag literal (`--explain`,
# `--format base`), which grep would otherwise parse as its own option.
expect_match() { # <row> <desc> <ere> <text>
  if printf '%s' "$4" | grep -qiE -- "$3"; then pass "$1: $2"; else fail "$1: $2 -- nothing matches /$3/"; fi
}

expect_no_match() { # <row> <desc> <ere> <text>
  if printf '%s' "$4" | grep -qiE -- "$3"; then fail "$1: $2 -- /$3/ is still present"; else pass "$1: $2"; fi
}

NEXT_ACTION_JS="$SCRIPT_CHECKOUT_ROOT/skills/run-tests/scripts/next-action.js"
DIFF_DRIVER_JS="$SCRIPT_CHECKOUT_ROOT/skills/run-tests/scripts/diff-scope-driver.js"
script_text() { [ -f "$1" ] && tr '\n' ' ' <"$1"; }
NA_TEXT="$(script_text "$NEXT_ACTION_JS")"
DD_TEXT="$(script_text "$DIFF_DRIVER_JS")"
# Tokens of one command may sit in a JS array (`"--format", "kv"`): quotes and commas separate too.
SEP="[\"',[:space:]]+"
# A no-match on a missing script would pass for free, so absence fails the row.
expect_script_no_match() { # <row> <desc> <ere> <file> <text>
  if [ -f "$4" ]; then expect_no_match "$1" "$2" "$3" "$5"; else fail "$1: $2 -- $4 does not exist"; fi
}
TMP_ROOT="$(make_tmp)"
readonly TMP_ROOT
trap 'rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT/iso"
unset CLAUDE_CODE_SESSION_ID
mkdir -p "$TMP_ROOT/cwd"
na_out() { [ -f "$NEXT_ACTION_JS" ] && (cd "$TMP_ROOT/cwd" && node "$NEXT_ACTION_JS" "$@" 2>&1); }
choose_range() { # <json fields> ; prints the range chooseRange picks, "" when the driver is absent
  [ -f "$DIFF_DRIVER_JS" ] || return 0
  node -e 'const d=require(process.argv[1]);process.stdout.write(d.chooseRange(JSON.parse(process.argv[2])).range)' "$DIFF_DRIVER_JS" "$1" 2>&1
}

case_begin "diff-scope-driver-range-contract" "skills/run-tests/scripts/diff-scope-driver.js"

# #1779: Tier 1/Tier 2 must resolve the SAME range, via --format kv (not the old bare --format
# base, which reads as HEAD on a zero-commit branch and silently reviews nothing).
if [ -f "$DIFF_DRIVER_JS" ]; then pass "S10ptr2: the diff-scope driver exists"; else fail "S10ptr2: $DIFF_DRIVER_JS does not exist"; fi
expect_match "S10" "the driver asks the resolver for the kv block, not just a base" \
  "--format${SEP}kv" "$DD_TEXT"
expect_match "S10b" "and reads base_is_head, so a zero-commit branch is detectable at all" \
  'base_is_head' "$DD_TEXT"
expect_match "S10c" "the degraded change set includes untracked files" \
  "ls-files${SEP}--others" "$DD_TEXT"
expect_match "S10d" "and when the field is absent the driver settles it locally" \
  'rev-parse' "$DD_TEXT"
expect_match "S10d2" "absence is never read as false: equal shas still pick the working tree" \
  '^working-tree$' "$(choose_range '{"baseSha":"a","headSha":"a"}')"
expect_script_no_match "S10e2" "the driver carries no bare --format base form" "--format${SEP}base" "$DIFF_DRIVER_JS" "$DD_TEXT"
expect_match "S10f" "and reads untracked content through the no-index form" \
  'no-index' "$DD_TEXT"

# Tracked half of the degraded range, pinned in both halves Tier 2 needs: file names (for the
# `# Tests:` overlap check) and diff body (for `# Tags:` subsystem matching).
expect_match "S10g" "the driver takes the tracked file names from git diff HEAD, not a bare git diff" \
  "diff${SEP}HEAD${SEP}--name-only|diff${SEP}--name-only${SEP}HEAD" "$DD_TEXT"
expect_match "S10h" "and diffs the tracked working tree against HEAD for the body as well" \
  "[\"']diff[\"']${SEP}[\"']HEAD[\"']|git diff HEAD" "$DD_TEXT"

# S10b-S10h assert token presence; the rows below assert the MAPPING (verdict bound to its range),
# since presence alone lets the choice go wrong and reproduce #1779. chooseRange now owns it.
expect_match "S10k" "the driver binds the true verdict to the working-tree range" \
  '^working-tree$' "$(choose_range '{"baseIsHead":"true","baseSha":"a","headSha":"b"}')"
expect_match "S10l" "and the false verdict to the committed <base>...HEAD range" \
  '^committed$' "$(choose_range '{"baseIsHead":"false","baseSha":"a","headSha":"a"}')"
expect_match "S10m" "and an absent field to comparing the shas itself" \
  '^committed$' "$(choose_range '{"baseIsHead":"-","baseSha":"a","headSha":"b"}')"

# `--exclude-standard` is easy to drop as noise; without it `ls-files --others` reports every
# gitignored path (node_modules, build output) and Tier 2 reads their contents into context.
expect_match "S10n" "the untracked enumeration excludes gitignored paths by flag, not by hope" \
  "ls-files${SEP}--others${SEP}--exclude-standard|ls-files${SEP}--exclude-standard${SEP}--others" "$DD_TEXT"

# OWASP ASVS V8: the untracked set on a zero-commit branch is the least-vetted set in the repo
# (fresh .env, pasted tokens), and --exclude-standard does not guard it.
expect_match "S10o" "the driver names credential-shaped content as a hazard of the degraded range" \
  'secret|credential|api[_ -]?key|private key|\.env' "$DD_TEXT"

if [ -f "$DIFF_DRIVER_JS" ] && node -e 'const d=require(process.argv[1]);process.exit(d.isCredentialShaped(".env")&&!d.isCredentialShaped("src/app.js")?0:1)' "$DIFF_DRIVER_JS" 2>/dev/null; then
  pass "S10p: the driver flags a .env file for exclusion and passes a source file"
else
  fail "S10p: isCredentialShaped does not flag .env / pass src/app.js (or the driver is missing)"
fi

expect_script_no_match "S10q2" "the guard does not become a blanket ban on untracked content" \
  '(never|do not|don.t|must not)[[:space:]]+(read|open|include)[^.]{0,40}untracked|skip[[:space:]]+all[[:space:]]+untracked' "$DIFF_DRIVER_JS" "$DD_TEXT"

# The degraded range enumerates filenames: argument injection (CWE-88). S10r NUL-delimits
# enumeration, S10s terminates options before a path reaches git, S10t names the hazard.
expect_match "S10r" "the driver enumerates untracked paths NUL-delimited, so a newline in a name cannot split it" \
  'ls-files.{0,80}(-z|--null)|NUL[- ]?(delimit|separat|terminat|byte)|zero[- ]?byte' "$DD_TEXT"
expect_match "S10s" "and terminates options before the path reaches git" \
  "no-index${SEP}--[\"',[:space:]]" "$DD_TEXT"
expect_match "S10t" "naming the filenames that make the terminator necessary" \
  'leading[- ](dash|hyphen)|option[- ]?(terminat|injection)|metachar|word[- ]split|newline' "$DD_TEXT"
case_end

case_begin "next-action-settle-and-baseline" "skills/run-tests/scripts/next-action.js"

# #1689 / #3275: the settle branches are next-action.js's RUN= lines.
if [ -f "$NEXT_ACTION_JS" ]; then pass "S12ptr2: next-action.js exists"; else fail "S12ptr2: $NEXT_ACTION_JS does not exist"; fi
expect_match "S12" "a pass settles through the advance CLI (--step run_tests --complete), not the retired MARK_STEP sentinel" \
  '^RUN=.*--advance --step run_tests --complete' "$(na_out --status pass --session sid-1689 --worktree /tmp/wt)"
expect_match "S13" "and a failure prints the pending sentinel" \
  '^RUN=.*<<WORKFLOW_MARK_STEP_run_tests_pending>>' "$(na_out --status fail --session sid-1689 --worktree /tmp/wt)"

expect_match "S14" "next-action.js documents a recovery for failures unrelated to the diff" \
  'unrelated|pre-?existing' "$NA_TEXT"
expect_match "S16" "the evidence is shown in the same turn" \
  'same turn' "$NA_TEXT"
expect_match "S17" "and without the evidence the step stays pending for the user to judge" \
  'pending' "$NA_TEXT"
expect_match "S18" "next-action.js forbids the session-wide OFF sentinel for this purpose" \
  'WORKFLOW_ENFORCE_WORKFLOW_OFF|EMERGENCY[_ ]OFF' "$NA_TEXT"

# #2431: bin/run-tests-baseline replaces self-reported recovery.
expect_script_no_match "S2431-a2" "next-action.js does not carry the self-reported recovery chain" \
  'surgical[- ]?recovery|same failure reproduces|reproduces on main' "$NEXT_ACTION_JS" "$NA_TEXT"

expect_match "S2431-c" "a failing run hands the baseline classification to bin/run-tests-baseline" \
  '^RUN=.*bin/run-tests-baseline' "$(na_out --status fail --session sid-1689 --worktree /tmp/wt)"

expect_match "S2431-d" "next-action.js specifies the 600000 Bash tool timeout for the baseline call" \
  '600000' "$NA_TEXT"

# All four exit codes must be addressed: each prints an ACTION= line for the model.
for _ex in 0:e 1:f 3:g 4:h; do
  expect_match "S2431-${_ex#*:}" "next-action.js handles baseline exit ${_ex%%:*}" \
    '^ACTION=' "$(na_out --baseline-exit "${_ex%%:*}" --session sid-1689 --worktree /tmp/wt)"
done
expect_match "S2431-h2" "and exit 4 sends the user to choose the base as in RNT-1" \
  '^NEXT_HINT=.*(RNT-1|base)' "$(na_out --baseline-exit 4 --session sid-1689 --worktree /tmp/wt)"

# #2517 entry, #2688: the user grant is retired (rest: tests/skills/feature-2544-run-tests-background-procedure.sh)
expect_script_no_match "S2517-a2" "next-action.js does not name the retired baseline accept sentinel" \
  'WORKFLOW_RUN_TESTS_BASELINE_ACCEPTED' "$NEXT_ACTION_JS" "$NA_TEXT"
# Both outcomes must reach the RUN= line that launches the baseline CLI, not only `fail`.
for _st in timeout runner-error; do
  expect_match "S2517-c[$_st]" "a $_st run enters the baseline as well" \
    '^RUN=.*bin/run-tests-baseline' "$(na_out --status "$_st" --session sid-1689 --worktree /tmp/wt)"
done
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
