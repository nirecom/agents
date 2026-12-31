#!/usr/bin/env bash
# get-release-approval preflight: the #3229 merge condition, re-checked right before any release route (S10).
# Usage: bash preflight-merge-conditions.sh --session <sid> [--repo <dir>]
# Checks that a bug-fix session (an unknown or missing signal is re-fetched once, then still counts
#   as bug fix) passes bin/workflow/reproduction-evidence check. --repo is accepted for the caller's
#   contract and not consulted.
# Exit 0 when it holds, printing the one `reproduction: ...` result line of a bug-fix session, waived
#   or not (nothing for another session); exit 1 with the one-line reason on stdout otherwise, a
#   result that cannot be shown included; 2 usage error.
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SID=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --session) SID="${2:?--session requires a value}"; shift 2 ;;
    --repo) : "${2:?--repo requires a value}"; shift 2 ;;
    *) printf 'preflight-merge-conditions: unknown argument %s\n' "$1" >&2; exit 2 ;;
  esac
done
[[ "$SID" =~ ^[A-Za-z0-9_-]+$ ]] || { printf 'Usage: preflight-merge-conditions.sh --session <sid> [--repo <dir>]\n' >&2; exit 2; }

STATE_IO="$SCRIPT_CHECKOUT_ROOT/hooks/workflow-state/state-io"
unmet() { printf '%s\n' "$1"; exit 1; }
first_line() { printf '%s\n' "$1" | sed -n '/[^[:space:]]/{p;q;}'; }

# read_fact <signal|bugfix> — one projected fact; READ_ERROR when the state cannot be read.
read_fact() {
  node -e '
    try {
      const s = require(process.argv[1]).readState(process.argv[2]);
      const c = (s && s.current) || s;
      if (!c || !c.steps) { process.stdout.write("READ_ERROR"); process.exit(0); }
      const bc = c.steps.branching_complete || {};
      const out = {
        signal: typeof bc.bugfix_signal === "string" ? bc.bugfix_signal : "none",
        bugfix: c.is_bugfix === false ? "no" : "yes",
      }[process.argv[3]];
      process.stdout.write(String(out));
    } catch (_) { process.stdout.write("READ_ERROR"); }' "$STATE_IO" "$SID" "$1"
}

SIGNAL="$(read_fact signal)"
if [[ "$SIGNAL" != "bugfix" && "$SIGNAL" != "not-bugfix" ]]; then
  node "$SCRIPT_CHECKOUT_ROOT/bin/workflow/bugfix-signal" --session "$SID" >/dev/null 2>&1 || true
fi
[[ "$(read_fact bugfix)" == "no" ]] && exit 0
EXITS="exits: (a) record the post-fix run with \`reproduction-evidence run --session $SID --script <path>\`, or (b) waive it through the reproduction-evidence.waive dialog, then \`reproduction-evidence disclose --session $SID\`"
REPRO_RC=0
REPRO_OUT="$(node "$SCRIPT_CHECKOUT_ROOT/bin/workflow/reproduction-evidence" check --session "$SID" 2>&1)" || REPRO_RC=$?
if [[ "$REPRO_RC" -ne 0 ]]; then
  unmet "bug-fix session: $(first_line "$REPRO_OUT") — $EXITS"
fi
# S9: a script's exit 0 is its own claim, so the user reads the result line before approving.
NOTE_RC=0
NOTE_OUT="$(node "$SCRIPT_CHECKOUT_ROOT/skills/get-release-approval/scripts/reproduction-run-note.js" --session "$SID" 2>&1)" || NOTE_RC=$?
if [[ "$NOTE_RC" -ne 0 ]]; then
  unmet "bug-fix session: the reproduction result cannot be shown ($(first_line "$NOTE_OUT")) — $EXITS"
fi
if [[ -n "$NOTE_OUT" ]]; then
  printf '%s\n' "$NOTE_OUT"
fi
exit 0
