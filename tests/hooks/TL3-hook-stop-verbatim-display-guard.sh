#!/usr/bin/env bash
# Tests: hooks/stop-verbatim-display-guard.js
# Tags: TL3, run-e2e, hooks, stop-hook, verbatim-display, scope:issue-specific, pwsh-not-required, test-lang-exception:e2e
# In a real session, a turn that ends without the registered body is blocked with that body, and the model then
# shows it. The check reads the transcript Claude Code itself writes, in its real form and at its real time.
# The guard runs through its deployed entry, hooks/stop-ranked-blockers.js, as settings.json registers it.
# TL3 gap (what even this file does NOT catch): the entry running next to the other registered Stop hooks, a long
# body, and a body shown in the same message as a tool call.
# The day-to-day runners are tests/hooks/feature-3382-display-guard.js and feature-3382-ranked-blockers.js.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

if [ ! -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ]; then
    echo "SKIP: bin/get-config-var not found or not executable" >&2; exit 77
fi
if "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off; then
    echo "SKIP: requires RUN_TL3=on in .env" >&2; exit 77
fi
if ! command -v claude >/dev/null 2>&1; then
    echo "SKIP: claude CLI not found" >&2; exit 77
fi

readonly BASE="$(mktemp -d)"
trap 'rm -rf "$BASE"' EXIT
export WORKFLOW_STATE_DIR="$BASE/workflow" WORKFLOW_PLANS_DIR="$BASE/plans"
REPO="$BASE/repo"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR" "$REPO/.claude"
unset CLAUDECODE CLAUDE_CODE_SESSION_ID
export CONV_LANG=english
# shellcheck source=tests/lib/tl3-claude.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude.sh"
# shellcheck source=tests/lib/tl3-fixture-home.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-fixture-home.sh"
{ tl3_cfg_init "$BASE" && tl3_cfg_apply; } || { echo "FAIL: tl3_cfg_init could not build the fixture Claude settings home" >&2; exit 1; }

node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
ROOT_N="$(node_path "$SCRIPT_CHECKOUT_ROOT")"

git -C "${REPO:?}" init -q -b main
git -C "${REPO:?}" config core.hooksPath /dev/null
tl3_cfg_trust "$REPO"
printf '{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "node \\"%s\\"", "timeout": 15 }] }] } }\n' \
    "$ROOT_N/hooks/stop-ranked-blockers.js" > "$REPO/.claude/settings.json"

BODY="## Closing note
- The amber lantern fixture line."
# A session whose steps are all closed, so only the unshown body can block the Stop.
SID="$(node -e 'process.stdout.write(require(process.argv[1] + "/tests/lib/verbatim-display-fixture.js").newSession("tl3", { from: null }))' "$ROOT_N")"
[ -n "$SID" ] || { echo "FAIL: the session fixture was not built" >&2; exit 1; }

turn() { # <prompt> <claude session args...>
    local prompt="$1" rc=0; shift
    ( cd "${REPO:?}" && tl3_claude --timeout 180 -- -p "$prompt" "$@" --output-format json ) >"$BASE/turn.out" 2>&1 || rc=$?
    if [ "$rc" -eq 0 ]; then pass "$CASE: claude exited 0"; else fail "$CASE: claude exited $rc" "$(tail -c 600 "$BASE/turn.out")"; fi
}
# observe -> blocks=<number of stop-block feedback entries>, shown=<assistant texts with the body after the first of them>
observe() {
    node -e '
const fs = require("fs");
const [file, body] = process.argv.slice(1);
const entries = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const blockAt = entries.map((e, i) => (e.type !== "assistant" && JSON.stringify(e).includes("[stop-block:") ? i : -1)).filter((i) => i >= 0);
const text = (e) => (Array.isArray(e.message && e.message.content) ? e.message.content : []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
const shown = entries.filter((e, i) => blockAt.length > 0 && i > blockAt[0] && e.type === "assistant" && text(e).replace(/\r/g, "").includes(body));
console.log(`blocks=${blockAt.length}\nshown=${shown.length}`);
' "$(node_path "$(tl3_cfg_transcript "$SID")")" "$BODY"
}
field() { printf '%s\n' "$SEEN" | tr -d '\r' | sed -n "s/^$1=//p"; }

CASE="nothing registered"
turn 'Output the exact text: READY' --session-id "$SID"
SEEN="$(observe)"
if [ "$(field blocks)" = 0 ]; then pass "$CASE: the Stop is not blocked"; else fail "$CASE: the Stop is not blocked" "$SEEN"; fi

node -e 'const V = require(process.argv[1] + "/tests/lib/verbatim-display-fixture.js"); V.placeEntry(process.argv[2], V.REPORT, process.argv[3]);' "$ROOT_N" "$SID" "$BODY" \
    || fail "the body is registered" "placeEntry failed"

CASE="body left out"
turn 'Output the exact text: DONE' --resume "$SID"
SEEN="$(observe)"
if [ "$(field blocks)" -ge 1 ] 2>/dev/null; then pass "$CASE: the Stop is blocked"; else fail "$CASE: the Stop is blocked" "$SEEN"; fi
if [ "$(field shown)" -ge 1 ] 2>/dev/null; then pass "$CASE: the model shows the body after the block"; else fail "$CASE: the model shows the body after the block" "$SEEN"; fi
SHOWN_AT="$(node -e 'const V = require(process.argv[1] + "/tests/lib/verbatim-display-fixture.js"); process.stdout.write(String(V.readRegistry(process.argv[2], V.REPORT).entries[0].shown_at || ""));' "$ROOT_N" "$SID")"
if [ -n "$SHOWN_AT" ]; then pass "$CASE: the next Stop records it as shown"; else fail "$CASE: the next Stop records it as shown" "shown_at is empty"; fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
