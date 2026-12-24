#!/usr/bin/env bash
# tests/lib/seed-confirm-approval.sh — sourced helper.
# seed_approval <sid> <step>: what a user CONFIRM sentinel leaves behind (the plan approval),
# plus the glossary_check record the APPROVED verdict also needs (#3090).
# Caller defines PLANS_DIR, WORKFLOW_DIR, FIXTURE_REPO and run_with_timeout.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "seed-confirm-approval.sh: source only" >&2; exit 1; fi

# shellcheck source=glossary-check-record.sh
. "$(dirname "${BASH_SOURCE[0]}")/glossary-check-record.sh"

seed_approval() {
  local sid="$1" step="$2"
  local artifact="$PLANS_DIR/${sid}-${step}.md"
  [ -f "$artifact" ] || printf 'plan\n' > "$artifact"
  run_with_timeout node -e "
    const fs = require('fs'), crypto = require('crypto');
    const [stateFile, artifact, step] = process.argv.slice(1);
    const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    s.plan_approvals = s.plan_approvals || {};
    s.plan_approvals[step] = {
      source: 'confirm-sentinel',
      reason: 'seeded by test fixture',
      artifact_sha256: crypto.createHash('sha256').update(fs.readFileSync(artifact)).digest('hex'),
      artifact_hash_status: 'verified',
      recorded_at: '2026-06-20T10:00:00.000Z'
    };
    fs.writeFileSync(stateFile, JSON.stringify(s, null, 2));
  " "$WORKFLOW_DIR/${sid}.json" "$artifact" "$step" </dev/null
  glossary_check_record "$sid" "$FIXTURE_REPO" "$step"
}
