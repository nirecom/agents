#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-input-batch.sh (rules/coding/file-split.md).
# Case E7 (TL2): a batched --test-file call equals the concatenation of single calls.
# E8, the --sources form, lives in edge-batch-sources-cases.sh.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# shellcheck source=_batch-fixture.sh
. "$GROUP_DIR/_batch-fixture.sh"

case_ran E7
e78_check E7 --test-file "tests/bin/a.sh" "tests/_archive/old.sh" "tests/bin/dup.sh" \
    "tests/bin/late.sh" "tests/bin/malformed.sh" "tests/bin/nohdr.sh" \
    "tests/bin/missing.sh" "tests/hooks/we,ird.sh" "tests/bin/b.sh"

grp_done "edge-batch-cases.sh"
