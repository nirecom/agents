#!/usr/bin/env bash
# tests/tests/feature-2561-root-decoy-launcher-run-harness.sh
# Tests: bin/lib/run-all-launch.sh, tests/lib/harness.sh
# Tags: tests, root-decoy, run-all, harness, security, scope:issue-specific, tl2
# TL3 gap (what this test does NOT catch):
# - a full 15-lane run: only one or two fixture tests go through tests/run-all.sh here
# - tests that never source the harness and are started without the launcher
# Closest-to-action mitigation: the full run of this issue's final step, compared with its baseline.
# Split from feature-2561-root-decoy-launcher.sh for the test-time budget: the run-all test ids,
# the old-tree hit, the hit report and the harness cases (no pin driver, no swallowed stub-hit fixture).

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMP_ROOT="$(np "$(make_tmp)")"
[[ -n "$TMP_ROOT" && -d "$TMP_ROOT" ]] || { echo "cannot create a temp root" >&2; exit 1; }
readonly TMP_ROOT
trap 'rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT"
# #2687: the load sampler always runs, so every run-all child gets an idle stub probe, never the real one.
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/load-sample2-fixture.sh"
ls2_idle_probe "$TMP_ROOT/idle-probe"
export TEST_LANES_LOAD_PROBE_CMD="$LS2_IDLE_PROBE"

ROOT_N="$(np "$SCRIPT_CHECKOUT_ROOT")"
readonly ROOT_N
readonly CACHE="$TMP_ROOT/cache dir"
readonly REAL_CFG="$TMP_ROOT/pretend real"
readonly FIX="$TMP_ROOT/fixture tests"
readonly BUILDER="$ROOT_N/tests/lib/root-decoy-build.js"
mkdir -p "$CACHE" "$REAL_CFG" "$FIX" "$TMP_ROOT/work three" "$TMP_ROOT/neutral" "$TMP_ROOT/home" || exit 1
# No process started here reads the developer's home (Node on Windows reads USERPROFILE).
export HOME="$TMP_ROOT/home" USERPROFILE="$TMP_ROOT/home"
printf 'RUN_TL3=off\nRUN_TL4=on\nROOT_DECOY_MARKER=pretend-real\n' >"$REAL_CFG/.env"

expect_eq() { if [[ "$2" == "$3" ]]; then pass "$1"; else fail "$1" "want=$3 got=$2"; fi; }
expect_ne() { if [[ "$2" != "$3" ]]; then pass "$1"; else fail "$1" "both sides are $2"; fi; }
expect_has() { case "$2" in *"$3"*) pass "$1" ;; *) fail "$1" "missing: $3 in: $2" ;; esac; }
expect_lacks() { case "$2" in *"$3"*) fail "$1" "unexpected: $3 in: $2" ;; *) pass "$1" ;; esac; }
field() { printf '%s\n' "$1" | sed -n "s/^$2=//p" | head -n 1; }
nlow() { np "$1" | tr 'A-Z\\' 'a-z/'; }
marker_of() { cat "$1/.env" 2>/dev/null || true; }

TAB="$(printf '\t')"
readonly TAB
# Without the list every per-name loop below would pass with zero rounds, so stop here.
RETIRED_LIST="$(node "$BUILDER" --print-retired-env-names)" || { echo "cannot read the retired environment names" >&2; exit 1; }
RETIRED_NAMES=()
while IFS= read -r name; do
  name="${name%$'\r'}"
  [[ -n "$name" ]] && RETIRED_NAMES+=("$name")
done <<<"$RETIRED_LIST"
[[ "${#RETIRED_NAMES[@]}" -ge 1 ]] || { echo "the retired environment name list is empty" >&2; exit 1; }
UNSET_ARGS=(-u ROOT_DECOY_DIR -u ROOT_DECOY_REAL_AGENTS_MAIN_ROOT -u ROOT_DECOY_TEST_ID -u RUN_TL3 -u RUN_TL4 -u TEST_RUN_ROOT -u TEST_HOST_TMPDIR -u COMMAND_GUARD_DIR)
for name in ${RETIRED_NAMES[@]+"${RETIRED_NAMES[@]}"}; do UNSET_ARGS+=(-u "$name"); done
# launched <command...> — a 120 s run from a neutral directory in the state a developer shell
# has before any decoy exists: the main root names the pretend-real settings, the host temp
# (decoy cache base) is a temp dir, and no decoy, run root or retired variable is inherited.
launched() {
  (cd "$TMP_ROOT/neutral" && env "${UNSET_ARGS[@]}" TEST_HOST_TMPDIR="$CACHE" RUN_ALL_CACHE_DIR="$CACHE" RUN_ALL_PROGRESS=off AGENTS_MAIN_ROOT="$REAL_CFG" bash "$RWT" 120 "$@")
}

cat >"$TMP_ROOT/harness-driver.sh" <<'DRIVER'
source "$1/tests/lib/harness.sh" || exit 90
printf 'MAIN=%s\nDIR=%s\nREAL=%s\n' "${AGENTS_MAIN_ROOT:-}" "${ROOT_DECOY_DIR:-}" "${ROOT_DECOY_REAL_AGENTS_MAIN_ROOT:-}"
for n in "${@:2}"; do printf 'OLD:%s=%s\n' "$n" "${!n:-}"; done
bash -c 'printf "CHILD=%s\n" "${AGENTS_MAIN_ROOT:-}"'
DRIVER
cat >"$TMP_ROOT/report-driver.sh" <<'DRIVER'
source "$1/bin/lib/run-all-launch.sh" || exit 90
run_all_pin_test_env "$2" || exit 92
main_hits="$ROOT_DECOY_DIR/main/hits"; old_hits="$ROOT_DECOY_DIR/old/hits"
mkdir -p "$main_hits" "$old_hits" || exit 93
printf 'stub=other/run.js\ntest_id=run-other-1:tests/foo.sh\n' >"$main_hits/case-other.hit"
printf 'stub=stale/no-id.js\ntest_id=\n' >"$main_hits/case-stale.hit"
touch -t 200101010000 "$main_hits/case-stale.hit" || exit 94
sleep 1
printf 'stub=fresh/no-id.js\ntest_id=\n' >"$main_hits/case-fresh.hit"
printf 'stub=mine/own.js\ntest_id=%s:tests/x.sh\n' "$_RUN_ALL_DECOY_RUN" >"$old_hits/case-mine.hit"
printf 'RUN=%s\n' "$_RUN_ALL_DECOY_RUN"
run_all_hit_report 2>"$3"
printf 'REPORT_RC=%s\n' "$?"
for f in "$main_hits/case-other.hit" "$main_hits/case-stale.hit" "$main_hits/case-fresh.hit" "$old_hits/case-mine.hit"; do
  if [[ -e "$f" ]]; then printf 'KEPT:%s\n' "${f##*/}"; else printf 'GONE:%s\n' "${f##*/}"; fi
done
run_all_hit_report 2>>"$3"
printf 'SECOND_RC=%s\n' "$?"
rm -f "$main_hits"/case-*.hit "$old_hits"/case-*.hit
DRIVER
# The fixture header is composed here so that this file carries one such header line only.
FIX_HEAD="$(printf '#!/usr/bin/env bash\n# %s: none' Tests)"
readonly FIX_HEAD
# write_fixture <path> — the header above, then stdin as the body.
write_fixture() { { printf '%s\n' "$FIX_HEAD"; cat; } >"$1"; }
write_fixture "$FIX/clean-one.sh" <<'FIXTURE'
echo "ID-ONE=<${ROOT_DECOY_TEST_ID:-}>"
echo "MARKER-ONE=<$(cat "${AGENTS_MAIN_ROOT:-/nonexistent}/.env" 2>/dev/null | tr '\n' ' ')>"
exit 0
FIXTURE
write_fixture "$FIX/clean-two.sh" <<'FIXTURE'
echo "ID-TWO=<${ROOT_DECOY_TEST_ID:-}>"
exit 0
FIXTURE
# RD_OLD_NAME carries a retired name, so the fixture reaches the old tree without spelling one.
write_fixture "$FIX/swallowed-old-hit.sh" <<'FIXTURE'
echo "ID-OLD=<${ROOT_DECOY_TEST_ID:-}>"
old_name="${RD_OLD_NAME:-}"
old_root=""
[[ -n "$old_name" ]] && old_root="${!old_name:-}"
echo "OLD-ROOT-SET=<${old_root:+yes}>"
if grep -q '^ROOT_DECOY_MARKER=old$' "${old_root:-/nonexistent}/.env" 2>/dev/null; then
  node "$old_root/hooks/lib/load-env.js" >/dev/null 2>&1 || true
fi
exit 0
FIXTURE

RUN_OUT="$(launched bash "$ROOT_N/tests/run-all.sh" --lanes 1 "$FIX/clean-one.sh" "$FIX/clean-two.sh" 2>&1)"
RUN_RC=$?
ID_ONE="$(printf '%s\n' "$RUN_OUT" | sed -n 's/^ID-ONE=<\(.*\)>$/\1/p')"
ID_TWO="$(printf '%s\n' "$RUN_OUT" | sed -n 's/^ID-TWO=<\(.*\)>$/\1/p')"

case_begin "run-all-gives-each-test-its-own-test-id" "bin/lib/run-all-launch.sh"
expect_eq "a run without hits passes" "$RUN_RC" "0"
expect_has "both fixture tests ran" "$RUN_OUT" "RUN_CONTRACT: PASS=2 FAIL=0 SKIP=0 EXECUTED=2"
expect_ne "the first test receives a test id" "$ID_ONE" ""
expect_ne "the second test receives a test id" "$ID_TWO" ""
expect_ne "the two test ids differ" "$ID_ONE" "$ID_TWO"
expect_has "a launched test sees the decoy as its main root" "$RUN_OUT" "MARKER-ONE=<ROOT_DECOY_MARKER=main"
case_end

OLD_OUT="$(launched env RD_OLD_NAME="${RETIRED_NAMES[0]}" bash "$ROOT_N/tests/run-all.sh" --lanes 1 "$FIX/swallowed-old-hit.sh" 2>&1)"
OLD_RC=$?
ID_OLD="$(printf '%s\n' "$OLD_OUT" | sed -n 's/^ID-OLD=<\(.*\)>$/\1/p')"

case_begin "run-all-fails-the-run-when-an-old-tree-stub-was-reached" "bin/lib/run-all-launch.sh"
expect_has "the test that exited 0 but reached the old stub is its own failure (#2669)" "$OLD_OUT" "FAIL: $FIX/swallowed-old-hit.sh (exit 0)"
expect_has "the retired name reached the test" "$OLD_OUT" "OLD-ROOT-SET=<yes>"
expect_ne "a swallowed hit in the old tree fails the whole run" "$OLD_RC" "0"
expect_has "the run contract counts the old-tree hit as the test's one failure" "$OLD_OUT" "RUN_CONTRACT: PASS=0 FAIL=1 SKIP=0 "
expect_ne "the test that reached the old stub has a test id" "$ID_OLD" ""
expect_has "the report names the old tree, the stub and the test id" "$OLD_OUT" "root decoy hit: old/hooks/lib/load-env.js$TAB${ID_OLD:-<no test id>}"
case_end

REPORT_ERR="$TMP_ROOT/report.err"
REPORT_OUT="$(launched bash "$TMP_ROOT/report-driver.sh" "$ROOT_N" "$TMP_ROOT/work three" "$REPORT_ERR" 2>&1)"
REPORT_TEXT="$(cat "$REPORT_ERR" 2>/dev/null || true)"
REPORT_RUN="$(field "$REPORT_OUT" RUN)"

case_begin "hit-report-counts-only-this-run-and-fresh-unnamed-records" "bin/lib/run-all-launch.sh"
expect_ne "the run has a token" "$REPORT_RUN" ""
expect_ne "two hits fail the combined report" "$(field "$REPORT_OUT" REPORT_RC)" "0"
expect_ne "the combined report ran" "$(field "$REPORT_OUT" REPORT_RC)" "127"
expect_has "the count covers exactly the two records" "$REPORT_TEXT" "] 2 root decoy hit(s)"
expect_has "this run's record is reported with its test id" "$REPORT_TEXT" "root decoy hit: old/mine/own.js$TAB${REPORT_RUN:-<no run>}:tests/x.sh"
expect_has "a fresh record without a test id is reported" "$REPORT_TEXT" "root decoy hit: main/fresh/no-id.js$TAB(no test id)"
expect_lacks "a record of another run is ignored" "$REPORT_TEXT" "other/run.js"
expect_lacks "a record without a test id from before the pin is ignored" "$REPORT_TEXT" "stale/no-id.js"
expect_has "this run's record is removed after the report" "$REPORT_OUT" "GONE:case-mine.hit"
expect_has "another run's record is left for that run" "$REPORT_OUT" "KEPT:case-other.hit"
expect_has "the stale unnamed record is left alone" "$REPORT_OUT" "KEPT:case-stale.hit"
expect_has "the fresh unnamed record is left alone" "$REPORT_OUT" "KEPT:case-fresh.hit"
expect_eq "a second report in the same run is silent" "$(field "$REPORT_OUT" SECOND_RC)" "0"
expect_eq "the hits are reported once" "$(printf '%s\n' "$REPORT_TEXT" | grep -c -F -- 'root decoy hit:' || true)" "2"
case_end

HARNESS_OUT="$(cd "$TMP_ROOT/neutral" && env "${UNSET_ARGS[@]}" -u AGENTS_MAIN_ROOT TEST_HOST_TMPDIR="$TMP_ROOT/harness cache" bash "$RWT" 120 bash "$TMP_ROOT/harness-driver.sh" "$ROOT_N" ${RETIRED_NAMES[@]+"${RETIRED_NAMES[@]}"} 2>&1)"
HARNESS_DIR="$(field "$HARNESS_OUT" DIR)"

case_begin "harness-alone-builds-and-exports-the-decoy" "tests/lib/harness.sh"
expect_has "a standalone test gets a decoy under the host temp cache base" "$(nlow "$HARNESS_DIR")" "$(nlow "$TMP_ROOT/harness cache")/agents-test-cache-"
expect_eq "its main root is the decoy main tree" "$(field "$HARNESS_OUT" MAIN)" "${HARNESS_DIR:-<no decoy>}/main"
expect_eq "the main tree carries the main marker" "$(marker_of "$HARNESS_DIR/main")" "ROOT_DECOY_MARKER=main"
expect_has "the main root is exported to child processes" "$HARNESS_OUT" "CHILD=${HARNESS_DIR:-<no decoy>}/main"
for name in ${RETIRED_NAMES[@]+"${RETIRED_NAMES[@]}"}; do
  expect_has "the harness points $name at the old tree" "$HARNESS_OUT" "OLD:$name=${HARNESS_DIR:-<no decoy>}/old"
done
case_end

case_begin "harness-reuses-the-decoy-the-launcher-provided" "tests/lib/harness.sh"
GIVEN="$TMP_ROOT/given decoy"
run_with_timeout 120 node "$BUILDER" --out "$GIVEN"
expect_eq "a decoy can be built for the launcher role" "$?" "0"
GIVEN_OUT="$(cd "$TMP_ROOT/neutral" && env "${UNSET_ARGS[@]}" ROOT_DECOY_DIR="$GIVEN" ROOT_DECOY_REAL_AGENTS_MAIN_ROOT="$REAL_CFG" AGENTS_MAIN_ROOT="$GIVEN/main" TEST_HOST_TMPDIR="$TMP_ROOT/unused cache" bash "$RWT" 120 bash "$TMP_ROOT/harness-driver.sh" "$ROOT_N" ${RETIRED_NAMES[@]+"${RETIRED_NAMES[@]}"} 2>&1)"
expect_eq "the provided decoy is kept" "$(field "$GIVEN_OUT" DIR)" "$GIVEN"
expect_eq "the main root stays on the provided decoy" "$(field "$GIVEN_OUT" MAIN)" "$GIVEN/main"
expect_eq "the launcher-recorded real value is kept" "$(field "$GIVEN_OUT" REAL)" "$REAL_CFG"
for name in ${RETIRED_NAMES[@]+"${RETIRED_NAMES[@]}"}; do
  expect_has "the harness points $name at the provided old tree" "$GIVEN_OUT" "OLD:$name=$GIVEN/old"
done
expect_eq "no second decoy is built" "$(find "$TMP_ROOT/unused cache" -path '*/root-decoy/*' -prune 2>/dev/null | wc -l | tr -d ' ')" "0"
case_end

echo ""
echo "Results: PASS=$PASS  FAIL=$FAIL  SKIP=$SKIP"
[[ "$FAIL" -eq 0 ]]
