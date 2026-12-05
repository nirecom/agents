#!/usr/bin/env bash
# tests/bin/feature-2411-route-language-columns-test-file.sh
# Tests: bin/find-tests-for-source.sh, bin/lib/test-route-destination/language.sh
# Tags: TL2, bin, test-route, test-language-registry, scope:issue-specific, dup-group-keep:time-hard-limit
# --with-language on the --test-file form: column 9 (the language set) and column 10 (the new
# file name shape per language) (#2411). The --sources form is in
# feature-2411-route-language-columns.sh.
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
run_q --test-file "${TF_Q[@]}"; F_TF="$Q_OUT"; F_TF_RC="$Q_RC"
Q_WITH=0

case_begin "language-of-each-source" "bin/lib/test-route-destination/language.sh"
assert_eq "--test-file rc=$F_TF_RC" "--test-file rc=0"
for _i in "${!MAP_SRC[@]}"; do
  _what="${MAP_SRC[$_i]}${MAP_NOTE[$_i]}"
  _r="$(row "$F_TF" $((MAP_AT_TF + _i)))"
  assert_eq "--test-file for $_what -> $(col "$_r" 9)" "--test-file for $_what -> ${MAP_LANG[$_i]}"
  # RT-1a asks with --test-file (#2685 S12): a test whose Tests: names the path stops the same way.
  if [ "${MAP_STOP[$_i]}" = 1 ]; then
    assert_eq "--test-file for $_what -> $(col "$_r" 2)/$(col "$_r" 3)/$(col "$_r" 4)" \
      "--test-file for $_what -> skipped/unsupported-language:${MAP_SRC[$_i]}/-"
  fi
done
case_end

case_begin "with-language-adds-columns-nine-and-ten" "bin/find-tests-for-source.sh"
for _i in "${!TF_Q[@]}"; do
  lang_columns "--test-file ${TF_Q[$_i]}" "$(row "$F_TF" "$_i")" "${TF_LANG[$_i]}"
done
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
