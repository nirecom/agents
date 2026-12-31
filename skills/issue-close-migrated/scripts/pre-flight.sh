#!/bin/bash
# skills/issue-close-migrated/scripts/pre-flight.sh N TYPE INTO
# Validates the issues before close-not-planned.sh runs.
# Exit 0: OK. Exit 1: pre-condition not met. Exit 3: INTO is refused as the target.
set -euo pipefail

N="${1:?issue number required}"
TYPE="${2:?type required}"
INTO="${3:-}"

# shellcheck source=../../../bin/github-issues/lib/not-planned-close.sh
source "$(dirname "${BASH_SOURCE[0]}")/../../../bin/github-issues/lib/not-planned-close.sh"

npc_check "$TYPE" "$N" "$INTO"
