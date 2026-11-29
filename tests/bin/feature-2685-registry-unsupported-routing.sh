#!/usr/bin/env bash
# tests/bin/feature-2685-registry-unsupported-routing.sh
# Tests: bin/lib/test-language-registry.sh, bin/lib/test-route-destination/language.sh
# Tags: TL2, bin, test-route, test-language-registry, scope:issue-specific
# #2685 S2/S5: the unsupportedCodeLanguages globs of the loaded registry table are the ones
# routing uses: a fixture table whose only glob is *.zzq puts *.zzq paths (directory tokens
# expanded) into TRL_UNSUPPORTED_PATHS and leaves the real table's *.awk out; the real table
# does the reverse, and a reload in the same shell switches the routing with it.
# TL3 gap (what this test does NOT catch):
# - /write-tests and /review-tests stopping on such a row in a live session
# Mitigation: tests/skills/feature-2685-write-tests-stop-contract.sh pins that wiring.
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

if ! command -v node >/dev/null 2>&1; then
  echo "SKIP: node not available"
  exit 77
fi

TMPBASE="$(make_tmp)"
readonly TMPBASE
trap 'rm -rf "$TMPBASE"' EXIT
harness_isolate "$TMPBASE/iso"
unset CLAUDE_CODE_SESSION_ID CLAUDE_PROJECT_DIR GIT_DIR GIT_WORK_TREE

# shellcheck source=test-language-registry/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/test-language-registry/_lib.sh"
ROUTE_LANG="$SCRIPT_CHECKOUT_ROOT/bin/lib/test-route-destination/language.sh"

FX_TABLE="$TMPBASE/unsupported-zzq.json"
fx_table_edit "$TABLE" "$FX_TABLE" 't.unsupportedCodeLanguages = [{ id: "zzq-fixture", sourcePatterns: ["*.zzq"] }];'

# No file carries a shebang, so only a registry glob can make a path unsupported.
REPO="$TMPBASE/repo"
harness_git_init "$REPO"
git -C "$REPO" config user.email t@example.com
git -C "$REPO" config user.name t
git -C "$REPO" config core.autocrlf false
mkdir -p "$REPO/src" "$REPO/lib/zdir"
printf 'x\n' >"$REPO/src/a.zzq"
printf 'x\n' >"$REPO/src/b.qqz"
printf 'BEGIN { print 1 }\n' >"$REPO/src/c.awk"
printf 'x\n' >"$REPO/lib/zdir/x.zzq"
printf 'module.exports = 1;\n' >"$REPO/lib/zdir/y.js"
git -C "$REPO" add -A
git -C "$REPO" commit -q -m fixture
QUERY=$'src/a.zzq\nsrc/b.qqz\nsrc/c.awk\nlib/zdir'

# The probe: a fresh bash sources the loader and the routing library, then per table argument
# (`real` = the default table) loads it and runs the query, printing [sorted |-joined paths].
PROBE="$TMPBASE/route-probe.sh"
cat >"$PROBE" <<'PROBE_EOF'
set -u
. "$1/bin/lib/test-language-registry.sh" || exit 97
. "$2" || exit 98
export TRD_ROOT="$3"
q="$4"
shift 4
for t in "$@"; do
  if [[ "$t" == real ]]; then tlr_load || exit 96; else tlr_load "$t" || exit 96; fi
  trl_query_languages "$q" || exit 95
  printf '[%s]' "$(printf '%s\n' "$TRL_UNSUPPORTED_PATHS" | LC_ALL=C sort | paste -sd'|' -)"
done
PROBE_EOF

# route_unsupported <table-or-real>... — the probe's output, then " rc=<exit>".
route_unsupported() {
  local a rc=0
  local -a tables=()
  for a in "$@"; do
    if [[ "$a" == real ]]; then tables+=(real); else tables+=("$(np "$a")"); fi
  done
  run_with_timeout 180 bash "$PROBE" "$SCRIPT_CHECKOUT_ROOT" "$ROUTE_LANG" "$REPO" "$QUERY" "${tables[@]}" 2>"$TMPBASE/route.err" || rc=$?
  echo " rc=$rc"
}

case_begin "fixture-glob-reaches-routing" "bin/lib/test-route-destination/language.sh"
# The fixture's *.zzq paths (one a file token, one inside a directory token) are unsupported;
# *.qqz (in no table) and *.awk (only in the real table) are not.
got="$(route_unsupported "$FX_TABLE")"
assert_eq "fixture table: $got err=$(head -n 2 "$TMPBASE/route.err")" "fixture table: [lib/zdir/x.zzq|src/a.zzq] rc=0 err="
case_end

case_begin "real-table-glob-is-not-the-fixture-glob" "bin/lib/test-language-registry.sh"
# Control: the same query under the real table names only the *.awk path.
got="$(route_unsupported real)"
assert_eq "real table: $got err=$(head -n 2 "$TMPBASE/route.err")" "real table: [src/c.awk] rc=0 err="
case_end

case_begin "reload-switches-routing-globs" "bin/lib/test-route-destination/language.sh"
# One shell: fixture, real, fixture — each query follows the table loaded last.
got="$(route_unsupported "$FX_TABLE" real "$FX_TABLE")"
assert_eq "reloads: $got" "reloads: [lib/zdir/x.zzq|src/a.zzq][src/c.awk][lib/zdir/x.zzq|src/a.zzq] rc=0"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
