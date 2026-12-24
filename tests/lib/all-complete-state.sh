#!/bin/bash
# tests/lib/all-complete-state.sh — sourced helper: v1 state JSON with every step settled.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "all-complete-state.sh: source only" >&2; exit 1; fi

. "$(dirname "${BASH_SOURCE[0]}")/glossary-check-record.sh"

# stage_app_js_reviewed <repo> <sid>: stages a source file, then records the glossary evidence
# the commit gate reads, bound to that index.
stage_app_js_reviewed() {
    echo "source" > "${1:?}/app.js"
    git -C "${1:?}" add app.js
    glossary_check_record "$2" "$1"
}

# All steps complete (new schema includes clarify_intent and branching_complete)
ALL_COMPLETE_JSON() {
    local sid="${1:-test-session}"
    cat <<EOF
{
  "version": 1,
  "session_id": "$sid",
  "created_at": "2026-04-11T10:00:00.000Z",
  "steps": {
    "clarify_intent":    {"status": "complete", "updated_at": "2026-04-11T10:00:30.000Z"},
    "research":          {"status": "complete", "updated_at": "2026-04-11T10:01:00.000Z"},
    "outline":           {"status": "complete", "updated_at": "2026-04-11T10:02:00.000Z"},
    "detail":            {"status": "complete", "updated_at": "2026-04-11T10:02:15.000Z"},
    "branching_complete":{"status": "complete", "updated_at": "2026-04-11T10:02:30.000Z"},
    "write_tests":       {"status": "complete", "updated_at": "2026-04-11T10:03:00.000Z"},
    "review_tests":      {"status": "skipped", "updated_at": "2026-04-11T10:03:30.000Z"},
    "run_tests":         {"status": "complete", "updated_at": "2026-04-11T10:04:00.000Z"},
    "review_security":   {"status": "complete", "updated_at": "2026-04-11T10:04:30.000Z"},
    "docs":              {"status": "complete", "updated_at": "2026-04-11T10:06:00.000Z"},
    "user_verification": {"status": "complete", "updated_at": "2026-04-11T10:07:00.000Z"},
    "cleanup":           {"status": "skipped",  "updated_at": "2026-04-11T10:08:00.000Z"}
  }
}
EOF
}
