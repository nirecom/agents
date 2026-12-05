#!/usr/bin/env bash
# tests/bin/feature-2411-route-language-runtime.sh
# Tests: bin/lib/test-route-destination.sh
# Tags: TL2, bin, test-route, test-language-registry, scope:issue-specific, dup-group-keep:time-hard-limit
# Issue #2411: a language whose runtime is absent (pwsh) is dropped from the append candidates.
# The python/uv form: feature-2411-route-language-python-no-uv.sh.
# TL3 gap: see feature-2411-route-language.sh.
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
# shellcheck source=feature-2411-route-language/expect-lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2411-route-language/expect-lib.sh"
# shellcheck source=feature-2411-route-language/runtime-lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2411-route-language/runtime-lib.sh"

PWSH_STUB_DIR="$(stub_dir "$TMPBASE/pwsh-stub" pwsh)"
RP_SRC=""; RP_RC=""; R_SRC=""; R_TF=""; R_RC=""; R_ERR=""; R_RAN=0
if [ -n "$BASE_PATH" ]; then
  Q_PATH="$PWSH_STUB_DIR:$BASE_PATH"
  run_q --sources "${RT_SRC_Q[@]}"; RP_SRC="$Q_OUT"; RP_RC="$Q_RC/$Q_ERR"
  Q_PATH="$BASE_PATH"
  run_q --sources "${RT_SRC_Q[@]}"; R_SRC="$Q_OUT"; R_RC="$Q_RC"; R_ERR="$Q_ERR"
  run_q --test-file "${RT_TF_Q[@]}"; R_TF="$Q_OUT"; R_RC="$R_RC/$Q_RC"; R_ERR="$R_ERR$Q_ERR"
  Q_PATH=""
  R_RAN=1
fi

case_begin "runtime-absent-language-is-dropped" "bin/lib/test-route-destination.sh"
if [ "$R_RAN" -ne 1 ]; then
  fail "PATH of tool wrappers" "$BASE_PATH_ERR"
else
  assert_eq "pwsh present: rc/err=$RP_RC" "pwsh present: rc/err=0/"
  assert_eq "no pwsh: rc=$R_RC err=$R_ERR" "no pwsh: rc=0/0 err="
  expect "pwsh present: --sources src/r.ps1" "$(row "$RP_SRC" 0)" append exact "$T/rt.Tests.ps1"
  expect "pwsh present: --sources docs/r.md" "$(row "$RP_SRC" 2)" append exact "$T/rtd.Tests.ps1,$T/rtd.sh,$T/rtd2.sh"
  expect "no pwsh: --sources src/r.ps1" "$(row "$R_SRC" 0)" new runtime-unavailable "-"
  expect "no pwsh: --test-file $T/rt-probe.sh" "$(row "$R_TF" 0)" new runtime-unavailable "-"
  expect "no pwsh: --sources src/rm.sh,src/rm.ps1" "$(row "$R_SRC" 1)" append exact "$T/rtm.sh,$T/rtm2.sh"
  expect "no pwsh: --test-file $T/rtm.sh" "$(row "$R_TF" 1)" append exact "$T/rtm2.sh"
  expect "no pwsh: --sources docs/r.md" "$(row "$R_SRC" 2)" append exact "$T/rtd.sh,$T/rtd2.sh"
  expect "no pwsh: --test-file $T/rtd.sh" "$(row "$R_TF" 2)" append exact "$T/rtd2.sh"
fi
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
