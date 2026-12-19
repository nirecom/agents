#!/usr/bin/env bash
# tests/bin/feature-3015-baseline-timeout-record-base.sh
# Tests: bin/lib/run-tests-baseline-classify.sh, bin/lib/run-tests-baseline-timeout.sh, bin/lib/run-tests-baseline-rename.sh
# Tags: run-tests, baseline, timeout, ledger, cache, rename, classify, scope:issue-specific, pwsh-not-required, TL2, dup-group-keep:time-hard-limit
# #3015 base side and ledger stage, split out of feature-3015-baseline-timeout-record.sh because the
# duration ledger judged that file HARD (test-time row); run-all runs this file as its own test entry.
# A base timeout at the full requested timeout is recorded as `und:timeout-at-base-after-<N>s` and
# reused by the ledger stage when N >= requested; a branch timeout means no branch records.
# TL3 gap: a real test that sleeps past 300s is not run; the stub stands in for the launcher's timeout.
# Case bodies: feature-3015-baseline-timeout-record/base.sh; setup: _lib.sh, driver.sh.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
TR_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3015-baseline-timeout-record"
# shellcheck source=./feature-3015-baseline-timeout-record/_lib.sh
. "$TR_DIR/_lib.sh"
# shellcheck source=./feature-3015-baseline-timeout-record/base.sh
. "$TR_DIR/base.sh"

TR_REPO="$TMPROOT/repo"
tr_repo "$TR_REPO"

case_begin "base-timeout-recorded-only-when-full-length" "bin/lib/run-tests-baseline-classify.sh"
tr_base_timeout
case_end

case_begin "base-timeout-recorded-at-lang-cap" "bin/lib/run-tests-baseline-classify.sh"
tr_base_lang_cap
case_end

case_begin "base-timeout-round-trip-hits-same-base-misses-other" "bin/lib/run-tests-baseline-classify.sh"
tr_base_timeout_round_trip
case_end

case_begin "ledger-stage-reuses-base-timeout-at-or-above-requested" "bin/lib/run-tests-baseline-classify.sh"
tr_ledger_hit
case_end

case_begin "ledger-malformed-timeout-rows-are-misses" "bin/lib/run-tests-baseline-classify.sh"
tr_ledger_malformed
case_end

case_begin "ledger-stage-newest-row-wins-over-a-timeout" "bin/lib/run-tests-baseline-classify.sh"
tr_ledger_newest
case_end

case_begin "ledger-stage-never-inherits-a-timeout-row" "bin/lib/run-tests-baseline-classify.sh"
tr_ledger_no_inherit
case_end

case_begin "ledger-stage-looks-up-the-rename-source" "bin/lib/run-tests-baseline-classify.sh"
tr_ledger_rename
case_end

case_begin "branch-timeout-means-no-branch-records" "bin/lib/run-tests-baseline-classify.sh"
tr_no_branch_records
case_end

case_begin "branch-timeout-skips-inheritance" "bin/lib/run-tests-baseline-classify.sh"
tr_no_inherit_on_branch_timeout
case_end

case_begin "base-fail-guard-only-ledger-kind" "bin/lib/run-tests-baseline-classify.sh"
tr_base_fail_guard_only_kind
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
