#!/bin/bash
# tests/lib/session-state-fixture.sh — sourced helper, the bash twin of session-state-fixture.js.
# session_state_json <sid> [flags]: prints a version 1 session state that passes the commit gate
# (flags: see the CLI line of session-state-fixture.js). On failure: non-zero and an empty stdout.
# gate_blocked_steps <gate-reply>: prints the steps a commit-gate block names, as "a, b"; empty
# when the reply is no step block.
# The root comes from this file, never $AGENTS_MAIN_ROOT (a decoy under tests/lib/harness.sh).

SESSION_STATE_FIXTURE_JS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/session-state-fixture.js"
if command -v cygpath >/dev/null 2>&1; then
    SESSION_STATE_FIXTURE_JS="$(cygpath -m "$SESSION_STATE_FIXTURE_JS")"
fi

session_state_json() {
    node "$SESSION_STATE_FIXTURE_JS" "$@"
}

# Steps begun but not done: the three steps the v1 reader reads as complete when a state has no
# entry for them stay complete, because a pending workflow_init means "not begun" and is approved.
session_state_pending_json() {
    local sid="$1"
    shift
    session_state_json "$sid" --pending --step workflow_init=complete \
        --step clarify_intent=complete --step branching_complete=complete "$@"
}

gate_blocked_steps() {
    printf '%s' "$1" | sed -n \
        -e 's/.*steps are not complete: \([a-z_, ]*\).*/\1/p' \
        -e 's/.*docs-only commit — only \([a-z_]*\) is required.*/\1/p'
}
