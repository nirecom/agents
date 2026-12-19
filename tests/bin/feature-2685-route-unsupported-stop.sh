#!/usr/bin/env bash
# tests/bin/feature-2685-route-unsupported-stop.sh
# Tests: bin/find-tests-for-source.sh, bin/lib/test-route-destination.sh, bin/lib/test-route-destination/language.sh
# Tags: TL2, bin, test-route, test-language-registry, scope:issue-specific, dup-group-keep:time-hard-limit
# #2685 S5: a query holding an unsupported code path (directories expanded) gets no destination:
# verdict skipped, reason unsupported-language:<paths>, every list column `-`, languages = the
# supported union plus `unsupported`, shapes `-`, exit 0. The stop outranks no-candidate and
# runtime-unavailable; a non-code query and the other rows of the same run are judged as before.
# TL3 gap (what this test does NOT catch):
# - /write-tests and /review-tests asking the user on a live stop row
# Mitigation: tests/skills/feature-2685-write-tests-stop-contract.sh pins that wiring.
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPBASE="$(make_tmp)"
readonly TMPBASE
trap 'rm -rf "$TMPBASE"' EXIT
harness_isolate "$TMPBASE/iso"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPBASE/transcripts"
export RUN_ALL_CACHE_DIR="$TMPBASE/run-all-cache"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset CLAUDE_CODE_SESSION_ID CLAUDE_PROJECT_DIR GIT_DIR GIT_WORK_TREE TEST_LANES_HELD TEST_LANES \
  FIND_TESTS_CORPUS_CACHE TEST_LANES_TTL TEST_LANES_HEARTBEAT TEST_LANES_WAIT_INTERVAL \
  TEST_LANES_WAIT_CAP TEST_MAX_LANES_PER_HOST RUN_ALL_LANES_LIB
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
unset TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_PER_RUN TEST_MAX_JOBS_MAINTENANCE
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
# The real .env must never reach the retired-key check of a fixture run-all.
export RUN_ALL_RETIRED_KEYS_CMD=true

HELPER="$SCRIPT_CHECKOUT_ROOT/bin/find-tests-for-source.sh"
# shellcheck source=../../bin/lib/test-dup-group.sh
. "$SCRIPT_CHECKOUT_ROOT/bin/lib/test-dup-group.sh"
# shellcheck source=../lib/tool-shim-path.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/tool-shim-path.sh"

NEUTRAL_CWD="$TMPBASE/neutral"
REPO="$TMPBASE/repo"
mkdir -p "$NEUTRAL_CWD"
harness_git_init "$REPO"
git -C "$REPO" config user.email t@example.com
git -C "$REPO" config user.name t
git -C "$REPO" config core.autocrlf false
T="tests/bin"

# fx <path> <line>... — a fixture file. mk <name-under-tests/bin> <tests-csv> — a test file.
fx() {
  mkdir -p "$(dirname "$REPO/$1")"
  printf '%s\n' "${@:2}" >"$REPO/$1"
}
mk() {
  case "$1" in
    *.js) fx "$T/$1" "// Tests: $2" "// Tags: scope:common" 'console.log("fixture");' ;;
    *.ps1) fx "$T/$1" "# Tests: $2" "# Tags: scope:common" "# fixture" ;;
    *) fx "$T/$1" '#!/usr/bin/env bash' "# Tests: $2" "# Tags: scope:common" "echo fixture" ;;
  esac
}
fx src/a.js 'module.exports = 1;'
fx src/a.rb 'puts 1'
fx src/lone.rb 'puts 1'
fx src/b.sh 'echo b'
fx src/r.ps1 'Write-Output 1'
fx src/r.rb 'puts 1'
fx bin/rubytool '#!/usr/bin/env ruby' 'puts 1'
fx lib/jsdir/a.js 'module.exports = 1;'
fx lib/jsdir/b.js 'module.exports = 2;'
fx lib/rbdir/a.js 'module.exports = 1;'
fx lib/rbdir/x.rb 'puts 1'
fx 'lib/odd/we,ird.rb' 'puts 1'
fx lib/mixdir/a.js 'module.exports = 1;'
fx lib/mixdir/b.sh 'echo b'
fx docs/u.md '# u'
mk a.js "src/a.js, src/a.rb, bin/rubytool"
mk a.sh "src/a.js, src/a.rb, bin/rubytool"
mk jsdir.js "lib/jsdir"
mk jsdir.sh "lib/jsdir"
mk rbdir.js "lib/rbdir"
mk odd.sh "lib/odd"
# One test per language for the mixed dir; the 3-line JS test ranks before the 4-line bash one.
mk mixdir.sh "lib/mixdir"
mk mixdir.js "lib/mixdir"
mk doc.sh "docs/u.md"
mk b.sh "src/b.sh"
mk r.Tests.ps1 "src/r.ps1, src/r.rb"
git -C "$REPO" add -A
git -C "$REPO" commit -q -m fixture

# run_q <query>... — one --with-language run. Sets Q_RC Q_OUT Q_ERR. Q_PATH replaces PATH.
Q_PATH=""
run_q() {
  local -a args=(--root "$REPO" --with-language)
  local q
  for q in "$@"; do args+=(--sources "$q"); done
  Q_RC=0
  (
    cd "$NEUTRAL_CWD" || exit 99
    [ -n "$Q_PATH" ] && PATH="$Q_PATH"
    bash "$RWT" 100 bash "$HELPER" "${args[@]}"
  ) >"$TMPBASE/q.out" 2>"$TMPBASE/q.err" || Q_RC=$?
  Q_OUT="$(cat "$TMPBASE/q.out")"
  Q_ERR="$(cat "$TMPBASE/q.err")"
}
row() { printf '%s\n' "$1" | sed -n "$(($2 + 1))p"; }
col() { printf '%s\n' "$1" | cut -f "$2"; }

# stop_paths <reason> — the unescaped paths after unsupported-language:, sorted, `|`-joined.
stop_paths() {
  local -a ps=()
  case "$1" in unsupported-language:?*) ;; *) printf 'not-a-stop[%s]' "$1"; return 0 ;; esac
  tdg_split_escaped_csv "${1#unsupported-language:}" ps 2>/dev/null
  printf '%s\n' "${ps[@]}" | LC_ALL=C sort | paste -sd'|' -
}
# expect_stop <label> <row> <sorted |-joined paths> <languages>
expect_stop() {
  local r="$2"
  assert_eq "$1 fields=$(printf '%s\n' "$r" | awk -F'\t' '{print NF}')" "$1 fields=10"
  assert_eq "$1 verdict=$(col "$r" 2) paths=$(stop_paths "$(col "$r" 3)")" "$1 verdict=skipped paths=$3"
  assert_eq "$1 cols4-8=$(col "$r" 4-8 | tr '\t' ' ')" "$1 cols4-8=- - - - -"
  assert_eq "$1 languages=$(col "$r" 9) shapes=$(col "$r" 10)" "$1 languages=$4 shapes=-"
}

Q=("src/a.js,src/a.rb" "src/a.js,src/a.rb,bin/rubytool" lib/jsdir lib/rbdir src/lone.rb docs/u.md lib/odd src/b.sh lib/mixdir)
run_q "${Q[@]}"; M_OUT="$Q_OUT"; M_RC="$Q_RC"; M_ERR="$Q_ERR"
BASE_PATH="$(tsp_base_path "$TMPBASE/shim-base" pwsh uv 2>"$TMPBASE/shim.err")" || BASE_PATH=""
R_OUT=""; R_RC="no-base-path: $(cat "$TMPBASE/shim.err")"
if [ -n "$BASE_PATH" ]; then
  Q_PATH="$BASE_PATH"
  run_q "src/r.ps1,src/r.rb" src/r.ps1; R_OUT="$Q_OUT"; R_RC="$Q_RC"
  Q_PATH=""
fi

case_begin "mixed-query-stops-naming-only-the-unsupported-path" "bin/lib/test-route-destination.sh"
assert_eq "run rc=$M_RC err=$M_ERR rows=$(printf '%s\n' "$M_OUT" | grep -c .)" "run rc=0 err= rows=${#Q[@]}"
expect_stop "src/a.js,src/a.rb" "$(row "$M_OUT" 0)" "src/a.rb" "js,unsupported"
case_end

case_begin "every-unsupported-path-is-in-the-reason" "bin/lib/test-route-destination.sh"
expect_stop "src/a.js,src/a.rb,bin/rubytool" "$(row "$M_OUT" 1)" "bin/rubytool|src/a.rb" "js,unsupported"
case_end

case_begin "directory-token-expands-to-its-languages" "bin/lib/test-route-destination.sh"
_r="$(row "$M_OUT" 2)"
assert_eq "lib/jsdir -> $(col "$_r" 2)/$(col "$_r" 3)/$(col "$_r" 4) languages=$(col "$_r" 9)" \
  "lib/jsdir -> append/exact/$T/jsdir.js languages=js"
assert_eq "lib/jsdir shapes=$(col "$_r" 10)" "lib/jsdir shapes=<name>.js"
case_end

case_begin "directory-holding-unsupported-code-stops" "bin/lib/test-route-destination.sh"
expect_stop "lib/rbdir" "$(row "$M_OUT" 3)" "lib/rbdir/x.rb" "js,unsupported"
case_end

case_begin "stop-outranks-no-candidate" "bin/lib/test-route-destination.sh"
expect_stop "src/lone.rb (no tests)" "$(row "$M_OUT" 4)" "src/lone.rb" "unsupported"
case_end

case_begin "stop-outranks-runtime-unavailable" "bin/lib/test-route-destination.sh"
assert_eq "no-pwsh run rc=$R_RC" "no-pwsh run rc=0"
# The languages column still names pester (a supported id whose runtime is absent).
expect_stop "no pwsh: src/r.ps1,src/r.rb" "$(row "$R_OUT" 0)" "src/r.rb" "pester,unsupported"
_r="$(row "$R_OUT" 1)"
assert_eq "no pwsh: src/r.ps1 -> $(col "$_r" 2)/$(col "$_r" 3)" "no pwsh: src/r.ps1 -> new/runtime-unavailable"
case_end

case_begin "non-code-query-and-other-rows-unchanged" "bin/find-tests-for-source.sh"
_r="$(row "$M_OUT" 5)"
assert_eq "docs/u.md -> $(col "$_r" 2)/$(col "$_r" 3)/$(col "$_r" 4) languages=$(col "$_r" 9) shapes=$(col "$_r" 10)" \
  "docs/u.md -> append/exact/$T/doc.sh languages=unsupported shapes=-"
_r="$(row "$M_OUT" 7)"
assert_eq "src/b.sh after stop rows -> $(col "$_r" 2)/$(col "$_r" 3)/$(col "$_r" 4) languages=$(col "$_r" 9)" \
  "src/b.sh after stop rows -> append/exact/$T/b.sh languages=bash"
assert_eq "field counts=$(printf '%s\n' "$M_OUT" | awk -F'\t' '{print NF}' | sort -u | paste -sd, -)" "field counts=10"
case_end

case_begin "multi-language-query-does-not-stop" "bin/find-tests-for-source.sh"
# #2685 S5: lang_columns joins every language; the filter keeps both languages' candidates.
_r="$(row "$M_OUT" 8)"
assert_eq "lib/mixdir -> $(col "$_r" 2)/$(col "$_r" 3)/$(col "$_r" 4)" "lib/mixdir -> append/exact/$T/mixdir.js"
assert_eq "lib/mixdir languages=$(col "$_r" 9) shapes=$(col "$_r" 10)" "lib/mixdir languages=bash,js shapes=<name>.sh,<name>.js"
_c="$(col "$_r" 6)"
case "$_c" in
  *"$T/mixdir.js"*"$T/mixdir.sh"*) pass "lib/mixdir: candidates keep the js and the bash test" ;;
  *) fail "lib/mixdir candidates" "both languages' tests expected in [$_c]" ;;
esac
case_end

case_begin "stop-reason-paths-are-escaped" "bin/lib/test-route-destination.sh"
_r="$(row "$M_OUT" 6)"
assert_eq "lib/odd reason=$(col "$_r" 3)" "lib/odd reason=unsupported-language:lib/odd/we\\,ird.rb"
expect_stop "lib/odd" "$_r" "lib/odd/we,ird.rb" "unsupported"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
