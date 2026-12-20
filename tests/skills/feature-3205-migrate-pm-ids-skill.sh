#!/usr/bin/env bash
# tests/skills/feature-3205-migrate-pm-ids-skill.sh
# Tests: hooks/lib/askuser-dialog-levels.json
# Tags: TL2, skills, migrate, scope:issue-specific, issue-3205, pm-id, temporary-migration
# Issue #3205: the residue approval of /migrate-pm-ids goes through AskUserQuestion with
# metadata.source=migrate-pm-ids.residue-approve, so the dialog level registry must carry that id.
# The CLI behavior: tests/hooks/feature-3205-pm-id-migration.js.
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPBASE="$(make_tmp)"
readonly TMPBASE
trap 'rm -rf "${TMPBASE:?}"' EXIT
harness_isolate "$TMPBASE/iso"

LEVELS_JSON="$SCRIPT_CHECKOUT_ROOT/hooks/lib/askuser-dialog-levels.json"

check() { if eval "$2"; then pass "$1"; else fail "$1" "${3:-}"; fi; }

case_begin "B8-dialog-level-registered" "hooks/lib/askuser-dialog-levels.json"
check "askuser-dialog-levels.json registers migrate-pm-ids.residue-approve" 'grep -Eq "\"id\":[[:space:]]*\"migrate-pm-ids\\.residue-approve\"" "$LEVELS_JSON"' "not registered"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [[ "$FAIL" -gt 0 ]]; then
  exit 1
fi
exit 0
