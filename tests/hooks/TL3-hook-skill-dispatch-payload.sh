#!/usr/bin/env bash
# TL3-hook-skill-dispatch-payload.sh
# Tests: hooks/postuse-step-in-flight-mark.js, settings.json, bin/resume-session-detect
# Tags: hooks, post-tool-use, skill-dispatch, payload-shape, payload-replay, wi-10-lookahead, hook-registration, live-host-dispatch, adoption, regression-2279, scope:issue-specific, pwsh-not-required, TL3, test-lang-exception:e2e

# Every TL1/TL2 case around the WI-10 lookahead feeds the hook a payload this
# repo composed itself. That proves the hook's logic, never the seam: if real
# Claude Code does not put the skill name at `tool_input.skill`, a name-based
# fix reads undefined forever and the suite stays green. This test drives one
# real `claude -p` and records the real PostToolUse payload for a Skill call.
set -uo pipefail

# TL3 gap: this file IS the gap-closer for the day-to-day TL2 runner
# tests/hooks/feature-2013-step-in-flight-automark/d-skill-dispatch.sh. It is
# RUN_TL3-gated and Anthropic-billable, so CI normally skips it; R1 below
# always runs so the field-name agreement is checked on every invocation.
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HOOK_SRC="$SCRIPT_CHECKOUT_ROOT/hooks/postuse-step-in-flight-mark.js"
SKILL_FIELD_PATH='tool_input.skill'
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# isolation (#2512): pin state and plans dirs once for this file
_ISOLATION_TMP_ROOT="$(make_tmp)"; readonly _ISOLATION_TMP_ROOT
trap 'rm -rf "$_ISOLATION_TMP_ROOT"' EXIT
harness_isolate "$_ISOLATION_TMP_ROOT"

finish() {
    echo ""
    echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
    [ "$FAIL" -gt 0 ] && exit 1
    exit 0
}

# R1 (always runs) — the seam this file probes must be the seam the hook reads.
# A TL3 assertion on a field no source consumes is theatre; a hook that reads a
# different spelling than the one asserted below is the #2279 bug in a new
# place. Either way the two must name the same field.
run_R1() {
    local problems=""
    if [ ! -f "$HOOK_SRC" ]; then
        fail "R1: hooks/postuse-step-in-flight-mark.js not found"
        return
    fi
    if ! grep -qE 'tool_input' "$HOOK_SRC"; then
        problems="$problems [the hook never reads tool_input at all]"
    fi
    if ! grep -qE '\.skill\b|\[.skill.\]|skill_name|skillName' "$HOOK_SRC"; then
        problems="$problems [the hook never reads a skill-name field, so it cannot tell Skill(resume-session) from any other Skill dispatch — this is the #2279 root cause]"
    fi
    if [ -z "$problems" ]; then
        pass "R1: the hook reads a skill-name field out of tool_input, matching the $SKILL_FIELD_PATH seam asserted by R2"
    else
        fail "R1: the hook and this test disagree about the dispatch payload;$problems"
    fi
}

case_begin "R1-hook-reads-the-skill-field" "hooks/postuse-step-in-flight-mark.js"
run_R1
case_end

# --- TL3 gates -------------------------------------------------------------
[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] || { skip "R2/P3/R4: bin/get-config-var not executable"; finish; }
if "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off; then
    skip "R2/P3/R4: requires RUN_TL3=on in .env (Anthropic-billable)"
    finish
fi
command -v claude >/dev/null 2>&1 || { skip "R2/P3/R4: claude CLI not found"; finish; }
command -v jq >/dev/null 2>&1 || { skip "R2/P3/R4: jq not found"; finish; }

FIXTURE_DIR="$_ISOLATION_TMP_ROOT/fixture"
mkdir -p "$FIXTURE_DIR/.claude/skills/tl3-payload-probe"
RECORD_FILE="$FIXTURE_DIR/payloads.jsonl"

cat > "$FIXTURE_DIR/.claude/skills/tl3-payload-probe/SKILL.md" <<'EOF'
---
name: tl3-payload-probe
description: Inert probe skill used by a TL3 test to observe the PostToolUse payload shape of a Skill dispatch.
user-invocable: true
---

Output the single word `probe-ok` and stop. Do nothing else.
EOF

cat > "$FIXTURE_DIR/record.js" <<'EOF'
const fs = require('fs');
let raw = '';
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
    try { fs.appendFileSync(process.env.TL3_RECORD_FILE, raw.replace(/\r?\n/g, ' ') + '\n'); } catch (_) {}
    process.exit(0);
});
EOF

# Minimal settings.json per rules/test/claude-e2e.md — only the recorder hook.
cat > "$FIXTURE_DIR/settings.json" <<EOF
{ "hooks": { "PostToolUse": [ { "matcher": "Skill", "hooks": [ { "type": "command", "command": "node \\"$FIXTURE_DIR/record.js\\"" } ] } ] } }
EOF

unset CLAUDECODE

p3_node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
AGENTS_NODE="$(p3_node_path "$SCRIPT_CHECKOUT_ROOT")"
. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/TL3-hook-skill-dispatch-payload/seed.sh"
# shellcheck source=tests/lib/tl3-claude.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude.sh"

export TL3_RECORD_FILE="$RECORD_FILE"
RESPONSE_FILE="$FIXTURE_DIR/response.json"

# R2 — the real payload for a Skill dispatch must carry the skill's name.
run_R2() {
    local problems="" line name
    if [ ! -s "$RECORD_FILE" ]; then
        skip "R2: the PostToolUse recorder never fired — no Skill tool call was made in this run"
        return
    fi
    line=$(grep '"Skill"' "$RECORD_FILE" | head -1)
    if [ -z "$line" ]; then
        skip "R2: payloads were recorded but none carried tool_name Skill"
        return
    fi
    name=$(printf '%s' "$line" | jq -r '.tool_input.skill // empty' 2>/dev/null)
    if [ -z "$name" ]; then
        problems="$problems [$SKILL_FIELD_PATH is absent or empty; recorded keys: $(printf '%s' "$line" | jq -rc '.tool_input | keys' 2>/dev/null)]"
    elif [ "$name" != "tl3-payload-probe" ]; then
        problems="$problems [$SKILL_FIELD_PATH is '$name', not the dispatched skill name 'tl3-payload-probe']"
    fi
    if [ -z "$problems" ]; then
        pass "R2: a real Claude Code Skill dispatch delivers the skill name at $SKILL_FIELD_PATH, so a name-based lookahead fix has something to read"
    else
        fail "R2: the real PostToolUse payload cannot support a name-based fix;$problems"
    fi
}

case_begin "R2-host-payload-carries-the-skill-name" "hooks/postuse-step-in-flight-mark.js"
# AGENTS_MAIN_ROOT is pinned to this checkout: the inherited decoy root would run its hooks instead.
R2_RC=0
( cd "$FIXTURE_DIR" && AGENTS_MAIN_ROOT="$AGENTS_NODE" tl3_claude --timeout 180 --tools Skill --skills -- -p "Invoke the tl3-payload-probe skill, then stop." \
        --output-format json \
        --session-id "9f2c1d3e-2279-4a7b-9c5d-0e1f2a3b4c5d" \
        --settings "$FIXTURE_DIR/settings.json" \
        > "$RESPONSE_FILE" 2>"$FIXTURE_DIR/claude.err" ) || R2_RC=$?
if tl3_launch_failed "$R2_RC"; then
    fail "R2: the claude launch itself failed (rc=$R2_RC, stderr: $(head -c 200 "$FIXTURE_DIR/claude.err" 2>/dev/null))"
    finish
elif [ "$R2_RC" -ne 0 ]; then
    skip "R2: claude -p invocation failed or timed out (stderr: $(head -c 200 "$FIXTURE_DIR/claude.err" 2>/dev/null))"
    finish
fi
run_R2
case_end

# P3 (detail.md S-9(j)) — REPLAY. R1 proves the hook reads a skill-name field and
# R2 proves the host fills it in; neither drives the hook with what the host
# produced. Every case exercising the #2279 exclusion feeds a payload this repo
# composed itself, so the exclusion could hinge on some incidental property of
# that synthetic shape and stay green forever. Take the captured payload
# byte-for-byte, swap ONLY `tool_input.skill` to `resume-session`, and drive the
# REAL registered hook with it: the downstream's state must come back untouched, so a
# meta-op name cannot claim a step even when it rides a genuine host payload.
P3_DIR="$FIXTURE_DIR/p3"
P3_WF="$(p3_node_path "$P3_DIR/wf")"
P3_TRANSCRIPTS="$(p3_node_path "$P3_DIR/transcripts")"
HOOK_SRC_NODE="$(p3_node_path "$HOOK_SRC")"
STATEIO_NODE="$(p3_node_path "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-state/state-io.js")"

# Fixture isolation (rules/test/fixture-isolation.md): the two dirs are pinned as
# a pair, the inherited CLAUDE_CODE_SESSION_ID is cleared,
# and CLAUDE_TRANSCRIPT_BASE_DIR points at an empty dir — the captured payload
# carries the real session's transcript_path, and no resolution stage may be
# allowed to follow it back to a live session.
p3_env() {
    env -u CLAUDE_CODE_SESSION_ID \
        WORKFLOW_STATE_DIR="$P3_WF" WORKFLOW_PLANS_DIR="$P3_WF" AGENTS_MAIN_ROOT="$AGENTS_NODE" \
        CLAUDE_TRANSCRIPT_BASE_DIR="$P3_TRANSCRIPTS" \
        "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 25 "$@"
}

# p3_replay <payload-file> — the real hook, fed on stdin the way Claude Code does, from the
# seeded fixture repo (payload cwd rewritten to it): the workflow gates resolve the repo from cwd.
p3_replay() { jq -c --arg c "$P3_REPO_NODE" '.cwd = $c' "$1" | ( cd "$P3_REPO" && p3_env node "$HOOK_SRC_NODE" ) >/dev/null 2>&1; }

# p3_digest <sid> — every step's status, joined. Comparing the WHOLE map catches
# a replay that marked some other step as well as one that marked the step it was
# supposed to leave alone.
p3_digest() {
    P3_STATE="$(p3_node_path "$P3_WF/$1.json")" p3_env node -e "
const fs = require('fs');
let s;
try { s = JSON.parse(fs.readFileSync(process.env.P3_STATE, 'utf8')); } catch (e) { process.stdout.write('<no-state>'); process.exit(0); }
const steps = (s.current && s.current.steps) || s.steps || {};
process.stdout.write(Object.keys(steps).sort().map((k) => k + '=' + steps[k].status).join(','));" 2>/dev/null
}

run_P3() {
    local line sid problems="" before after control
    if [ ! -s "$RECORD_FILE" ]; then
        skip "P3: no recorded payload to replay (R2 captured nothing)"
        return
    fi
    line=$(grep '"Skill"' "$RECORD_FILE" | head -1)
    if [ -z "$line" ]; then
        skip "P3: no recorded payload carried tool_name Skill"
        return
    fi
    sid=$(printf '%s' "$line" | jq -r '.session_id // empty' 2>/dev/null)
    if [ -z "$sid" ]; then
        skip "P3: the recorded payload carries no session_id to replay against"
        return
    fi

    # A downstream whose current effective step IS an in-flight candidate (`research`)
    # and which satisfies the workflow gates; seed.sh owns the fixture.
    p3_seed_state "$sid"

    before=$(p3_digest "$sid")
    if [ "$before" = "<no-state>" ] || [ -z "$before" ]; then
        skip "P3: could not seed the downstream fixture state (digest '$before')"
        return
    fi

    # Only the skill name changes; every other byte is the host's.
    printf '%s' "$line" | jq -c '.tool_input.skill = "resume-session"' > "$P3_DIR/swapped.json" 2>/dev/null
    if [ ! -s "$P3_DIR/swapped.json" ]; then
        skip "P3: could not rewrite tool_input.skill in the captured payload"
        return
    fi
    p3_replay "$P3_DIR/swapped.json"
    after=$(p3_digest "$sid")
    [ "$after" = "$before" ] || problems="$problems [replaying the host payload as Skill(resume-session) changed the downstream state: '$before' -> '$after']"

    # Non-vacuity control: the SAME payload, unswapped, must still mark. If it
    # does not, the replay never reached the marking path and the assertion above
    # is theatre rather than the #2279 exclusion.
    printf '%s' "$line" > "$P3_DIR/original.json"
    p3_replay "$P3_DIR/original.json"
    control=$(p3_digest "$sid")
    case "$control" in
        *research=in_progress*) : ;;
        *) problems="$problems [control: the unswapped host payload marked nothing either (digest '$control'), so the replay never reached the marking path]" ;;
    esac

    if [ -z "$problems" ]; then
        pass "P3: replaying the REAL captured payload with tool_input.skill swapped to resume-session leaves the downstream's workflow state untouched, while the same payload unswapped still marks — the meta-op exclusion holds on the host's own payload shape"
    else
        fail "P3: the replay of a host-produced payload did not behave like the synthetic cases;$problems"
    fi
}

case_begin "P3-replay-of-the-host-payload" "hooks/postuse-step-in-flight-mark.js"
run_P3
case_end

# R4 — the project's own settings.json registration, fired by a real host.
. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/TL3-hook-skill-dispatch-payload/r4-live-host.sh"
case_begin "R4-registered-hook-on-a-live-host" "settings.json"
run_R4
case_end
finish
