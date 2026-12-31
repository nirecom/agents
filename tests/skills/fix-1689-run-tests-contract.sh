#!/usr/bin/env bash
# lang-check: ignore -- rows intentionally accept English/Japanese for the same regex needle (see below).
# tests/skills/fix-1689-run-tests-contract.sh
# Tests: skills/run-tests/scripts/run-tests-driver/scope.js, skills/run-tests/scripts/run-tests-driver/settle.js
# Tags: run-tests, merge-base, recovery, scope:issue-specific, pwsh-not-required, TL2, baseline, test-lang-exception:text-only

# Pins the run-tests driver source: range choice and git calls (#1638, #1779, #2148), no retired recovery (#2431, #2517).
# Printed branches: tests/skills/feature-3331-drivers-workflow-run-tests.js, feature-3275-run-tests-scripts.js.

# TL3 gap: whether a model actually follows the RUN= lines, or whether the named commands
# work in a real repo, is not checked here -- see WORKFLOW_USER_VERIFIED preflight
# (bin/check-verification-gate.sh category: skill-orchestration).

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
# Harness only for the case markers; its counter guard keeps PASS/FAIL above.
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

SETTLE_JS="$SCRIPT_CHECKOUT_ROOT/skills/run-tests/scripts/run-tests-driver/settle.js"
DIFF_DRIVER_JS="$SCRIPT_CHECKOUT_ROOT/skills/run-tests/scripts/run-tests-driver/scope.js"
script_text() { [ -f "$1" ] && tr '\n' ' ' <"$1"; }
SETTLE_TEXT="$(script_text "$SETTLE_JS")"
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
choose_range() { # <json fields> ; prints the range chooseRange picks, "" when the driver is absent
  [ -f "$DIFF_DRIVER_JS" ] || return 0
  node -e 'const d=require(process.argv[1]);process.stdout.write(d.chooseRange(JSON.parse(process.argv[2])).range)' "$DIFF_DRIVER_JS" "$1" 2>&1
}

case_begin "diff-scope-range-contract" "skills/run-tests/scripts/run-tests-driver/scope.js"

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

case_begin "settle-has-no-retired-recovery" "skills/run-tests/scripts/run-tests-driver/settle.js"
# #2431: bin/run-tests-baseline replaces self-reported recovery.
expect_script_no_match "S2431-a2" "the settlement does not carry the self-reported recovery chain" \
  'surgical[- ]?recovery|same failure reproduces|reproduces on main' "$SETTLE_JS" "$SETTLE_TEXT"
# #2517 entry, #2688: the user grant is retired.
expect_script_no_match "S2517-a2" "the settlement does not name the retired baseline accept sentinel" \
  'WORKFLOW_RUN_TESTS_BASELINE_ACCEPTED' "$SETTLE_JS" "$SETTLE_TEXT"
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
