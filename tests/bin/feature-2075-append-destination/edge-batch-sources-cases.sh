#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-input-batch-sources.sh (rules/coding/file-split.md).
# Case E8 (TL2): a batched --sources call equals the concatenation of single calls.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# shellcheck source=_batch-fixture.sh
. "$GROUP_DIR/_batch-fixture.sh"

case_ran E8
e78_check E8 --sources "src/x.sh" "src/q.sh" "src/x.sh,src/y.sh" "src/z.sh" "./src/x.sh"

grp_done "edge-batch-sources-cases.sh"
