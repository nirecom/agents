#!/usr/bin/env bash
# tests/bin/feature-2411-route-language-columns.sh
# Tests: bin/find-tests-for-source.sh, bin/lib/test-route-destination/language.sh
# Tags: TL2, bin, test-route, test-language-registry, scope:issue-specific, dup-group-keep:time-hard-limit
# --with-language on the --sources form: column 9 (the language set of the query) and column 10
# (the new file name shape per language) (#2411). The --test-file form is in
# feature-2411-route-language-columns-test-file.sh, columns 1-8 under the flag in the
# -columns-compat*.sh files, the --with-time column in the -columns-time*.sh files.
# TL3 gap: /write-tests and /review-tests reading the two new columns in a live run
# (mitigation: tests/bin/feature-2075-append-destination-skill-static.sh).
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPBASE="$(make_tmp)"
readonly TMPBASE
trap 'rm -rf "$TMPBASE"' EXIT
harness_isolate "$TMPBASE/iso"
# shellcheck source=feature-2411-route-language/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2411-route-language/common.sh"
# shellcheck source=feature-2411-route-language/columns-lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2411-route-language/columns-lib.sh"

Q_WITH=1
run_q --sources "${SRC_Q[@]}"; F_SRC="$Q_OUT"; F_SRC_RC="$Q_RC"
Q_WITH=0

case_begin "language-of-each-source" "bin/lib/test-route-destination/language.sh"
assert_eq "--sources rc=$F_SRC_RC" "--sources rc=0"
for _i in "${!MAP_SRC[@]}"; do
  _what="${MAP_SRC[$_i]}${MAP_NOTE[$_i]}"
  _r="$(row "$F_SRC" $((MAP_AT_SRC + _i)))"
  assert_eq "--sources $_what -> $(col "$_r" 9)" "--sources $_what -> ${MAP_LANG[$_i]}"
  # #2685 S5: an unsupported code path stops the query; non-code and missing paths do not.
  if [ "${MAP_STOP[$_i]}" = 1 ]; then
    assert_eq "--sources $_what -> $(col "$_r" 2)/$(col "$_r" 3)/$(col "$_r" 4)" \
      "--sources $_what -> skipped/unsupported-language:${MAP_SRC[$_i]}/-"
  else
    _vr="$(col "$_r" 2)/$(col "$_r" 3)"
    if [ -z "$_r" ] || [ "${_vr#skipped/}" != "$_vr" ] || [ "${_vr#*/unsupported-language:}" != "$_vr" ]; then
      fail "--sources $_what" "a stop or no row: [$_vr]"
    else
      pass "--sources $_what: no unsupported-language stop ($_vr)"
    fi
  fi
done
case_end

case_begin "with-language-adds-columns-nine-and-ten" "bin/find-tests-for-source.sh"
for _i in "${!SRC_Q[@]}"; do
  lang_columns "--sources ${SRC_Q[$_i]}" "$(row "$F_SRC" "$_i")" "${SRC_LANG[$_i]}"
done
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
