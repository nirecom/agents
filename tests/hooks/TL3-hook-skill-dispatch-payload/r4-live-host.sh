#!/usr/bin/env bash
# Tests: settings.json
# Tags: hooks, post-tool-use, skill-dispatch, live-host-dispatch, adoption, regression-2279, scope:issue-specific, pwsh-not-required, TL3, test-lang-exception:e2e
# Part file of TL3-hook-skill-dispatch-payload.sh (sourced after harness.sh, tl3-claude.sh and the
# entry's p3_* / *_NODE definitions). Defines run_R4; the entry runs it inside its own case.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "r4-live-host.sh: source only" >&2; exit 1; fi

# R4 — the LIVE-HOST sentence, end to end. R2 registers its own recorder, P3
# spawns the hook by path, and fix-2279-resume-from-skill-dispatch.sh S11 feeds
# the registered command a payload composed here: nowhere does the PROJECT's
# settings.json registration fire inside a real host. Matcher and command are
# read OUT of settings.json; the recorder rides alongside them purely as firing
# evidence, since for a meta-op the hook writes nothing by design and its own
# silence cannot separate "the exclusion held" from "nothing fired at all".
# `/resume-session` hard-fails non-interactively (SKILL.md Step 1), so the live
# model dispatches the Skill and stops — the seam, and nothing more.
R4_DIR="$FIXTURE_DIR/r4"
R4_STORE="$R4_DIR/store"
R4_REPO="$R4_DIR/repo"
R4_RECORD="$R4_DIR/dispatch.jsonl"
R4_SETTINGS="$R4_DIR/settings.json"
R4_DOWNSTREAM="7c4e5b62-2279-4f18-9a3c-1b2d3e4f5a6b"
R4_UPSTREAM="tl3upstream2279"
R4_STORE_NODE=""

# R4: SKIP is reserved for the environment gates at the top. An R4 launch that
# fails or times out, or an R4 run without dispatch evidence, is a FAIL: a SKIP
# there would report #2279 as a non-finding.

# r4_registration — "<matcher>\n<command>" for the settings.json PostToolUse
# entry that runs postuse-step-in-flight-mark.js AND matches tool_name Skill.
# Empty when the host would never fire the hook #2279 is about.
r4_registration() {
    "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 15 node -e "
const s = require('$(p3_node_path "$SCRIPT_CHECKOUT_ROOT/settings.json")');
const DOLLAR = String.fromCharCode(36);
const NL = String.fromCharCode(10);
const pick = () => {
  for (const g of ((s.hooks && s.hooks.PostToolUse) || [])) {
    for (const h of (g.hooks || [])) {
      if (typeof h.command !== 'string') continue;
      if (h.command.indexOf('postuse-step-in-flight-mark.js') === -1) continue;
      const m = String(g.matcher || '');
      let ok = false;
      try { ok = new RegExp('^(?:' + m + ')' + DOLLAR).test('Skill'); } catch (e) { ok = false; }
      if (ok) return [m, h.command];
    }
  }
  return null;
};
const hit = pick();
if (hit) process.stdout.write(hit[0] + NL + hit[1] + NL);" 2>/dev/null
}

# r4_env <node-body> — one node run from the fixture repo with the fixture store
# pinned (rules/test/fixture-isolation.md): both plans-dir variables, cleared
# session ids, and AGENTS_MAIN_ROOT pointing at this worktree.
r4_env() {
    ( cd "$R4_REPO" && env -u CLAUDE_CODE_SESSION_ID \
        WORKFLOW_STATE_DIR="$R4_STORE_NODE" WORKFLOW_PLANS_DIR="$R4_STORE_NODE" AGENTS_MAIN_ROOT="$AGENTS_NODE" \
        "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 30 node -e "$1" ) 2>/dev/null
}

# r4_digest <sid> — every recorded step's status, joined; `<no-state>` when the
# file is unreadable, so "no state" is never mistaken for "nothing recorded".
r4_digest() {
    R4_SID="$1" R4_STATE="$(p3_node_path "$R4_STORE/$1.json")" \
        "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 15 node -e "
const fs = require('fs');
let s;
try { s = JSON.parse(fs.readFileSync(process.env.R4_STATE, 'utf8')); } catch (e) { process.stdout.write('<no-state>'); process.exit(0); }
const steps = (s.current && s.current.steps) || s.steps || {};
process.stdout.write(Object.keys(steps).sort().map((k) => k + '=' + steps[k].status).join(','));" 2>/dev/null
}

# r4_build_fixture — a throwaway repo, a fresh store, and the two sessions the
# #2279 scenario needs: a upstream that genuinely got as far as `research`, and an
# untouched downstream shell for the live session to land in.
r4_build_fixture() {
    mkdir -p "$R4_STORE" "$R4_REPO"
    R4_STORE_NODE="$(p3_node_path "$R4_STORE")"
    git -C "${R4_REPO:?}" init -q >/dev/null 2>&1
    git -C "${R4_REPO:?}" config core.hooksPath /dev/null >/dev/null 2>&1
    git -C "${R4_REPO:?}" config user.email t@example.com >/dev/null 2>&1
    git -C "${R4_REPO:?}" config user.name t >/dev/null 2>&1
    R4_SID="$R4_UPSTREAM" r4_env "
const io = require('$STATEIO_NODE');
io.markStep(process.env.R4_SID, 'workflow_init', 'complete');
io.markStep(process.env.R4_SID, 'clarify_intent', 'complete');
io.markStep(process.env.R4_SID, 'research', 'in_progress');" >/dev/null
    R4_SID="$R4_DOWNSTREAM" r4_env "
require('$STATEIO_NODE').markStep(process.env.R4_SID, 'research', 'pending');" >/dev/null
    : > "$R4_STORE/$R4_UPSTREAM-intent.md"
}

# r4_write_settings <matcher> <command> — the fixture settings.json, built with
# JSON.stringify so the registered command's own quoting survives verbatim.
r4_write_settings() {
    R4_M="$1" R4_CMD="$2" R4_REC="$(p3_node_path "$FIXTURE_DIR/record.js")" R4_OUT="$(p3_node_path "$R4_SETTINGS")" \
        "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 15 node -e "
const fs = require('fs');
const Q = String.fromCharCode(34);
fs.writeFileSync(process.env.R4_OUT, JSON.stringify({ hooks: { PostToolUse: [ { matcher: process.env.R4_M, hooks: [
  { type: 'command', command: process.env.R4_CMD, timeout: 10 },
  { type: 'command', command: 'node ' + Q + process.env.R4_REC + Q, timeout: 10 } ] } ] } }));" >/dev/null 2>&1
}

# r4_dispatched_skill — the skill name the host put in the recorded Skill
# payload, namespace/path prefix dropped and lower-cased, or empty when no Skill
# payload was recorded at all.
r4_dispatched_skill() {
    local line
    [ -s "$R4_RECORD" ] || return 0
    line=$(grep '"Skill"' "$R4_RECORD" | head -1)
    [ -n "$line" ] || return 0
    printf '%s' "$line" | jq -r '.tool_input.skill // empty' 2>/dev/null \
        | sed 's/.*[:/]//' | tr '[:upper:]' '[:lower:]'
}

run_R4() {
    local matcher cmd problems="" dispatched after adopted ok

    r4_build_fixture
    if [ "$(r4_digest "$R4_UPSTREAM")" = "<no-state>" ] || [ "$(r4_digest "$R4_DOWNSTREAM")" = "<no-state>" ]; then
        fail "R4: fixture — the upstream/downstream state files were not seeded (upstream='$(r4_digest "$R4_UPSTREAM")', downstream='$(r4_digest "$R4_DOWNSTREAM")'), so no live run could prove anything"
        return
    fi
    case "$(r4_digest "$R4_DOWNSTREAM")" in
        *=complete*|*=in_progress*)
            fail "R4: fixture — the downstream is not an untouched shell before the dispatch: '$(r4_digest "$R4_DOWNSTREAM")'"
            return ;;
    esac

    matcher="$(r4_registration | head -1)"
    cmd="$(r4_registration | sed -n '2p')"
    if [ -z "$matcher" ] || [ -z "$cmd" ]; then
        fail "R4: settings.json registers no PostToolUse entry that runs postuse-step-in-flight-mark.js on a matcher a Skill dispatch reaches — the real host would never fire the hook #2279 is about"
        return
    fi
    r4_write_settings "$matcher" "$cmd"
    if [ ! -s "$R4_SETTINGS" ]; then
        fail "R4: could not write the fixture settings.json carrying the registered hook command"
        return
    fi

    # The live host.
    if ! ( cd "$R4_REPO" && WORKFLOW_STATE_DIR="$R4_STORE_NODE" WORKFLOW_PLANS_DIR="$R4_STORE_NODE" AGENTS_MAIN_ROOT="$AGENTS_NODE" \
            TL3_RECORD_FILE="$R4_RECORD" \
            tl3_claude --timeout 180 --tools Skill --project-skill resume-session -- -p \
            "Invoke the resume-session skill with the argument --from $R4_UPSTREAM. It will refuse because this is a non-interactive session; that refusal is expected. Do not retry it, do not use any other tool, and stop." \
            --output-format json \
            --session-id "$R4_DOWNSTREAM" \
            --settings "$R4_SETTINGS" \
            > "$R4_DIR/response.json" 2>"$R4_DIR/claude.err" ); then
        fail "R4: claude -p invocation failed or timed out (stderr: $(head -c 200 "$R4_DIR/claude.err" 2>/dev/null))"
        return
    fi

    # (a) the registered chain fired for a Skill call naming resume-session.
    dispatched="$(r4_dispatched_skill)"
    if [ -z "$dispatched" ]; then
        fail "R4: claude -p completed but no PostToolUse Skill payload was recorded — the session never dispatched Skill(resume-session) through the registered chain, so the #2279 seam was not exercised (response: $(head -c 200 "$R4_DIR/response.json" 2>/dev/null))"
        return
    fi
    [ "$dispatched" = "resume-session" ] ||
        problems="$problems [the recorded dispatch names '$dispatched', not resume-session — the live run exercised some other Skill]"

    # (b) the registered hook left the downstream unclaimed: a meta-op dispatch must not
    #     record a step of its own (the #2279 root cause).
    after="$(r4_digest "$R4_DOWNSTREAM")"
    case "$after" in
        *=in_progress*)
            problems="$problems [after the live Skill(resume-session) dispatch the downstream records '$after' — the registered hook claimed a step for the resume itself, which is exactly what disqualifies the downstream from adopting (#2279)]" ;;
    esac

    # (c) the adoption /resume-session --from was invoked FOR still lands, driven
    #     through the real CLI (the S1-S10 assertion, on the live-host path).
    ok=$( ( cd "$R4_REPO" && env \
        WORKFLOW_STATE_DIR="$R4_STORE_NODE" WORKFLOW_PLANS_DIR="$R4_STORE_NODE" AGENTS_MAIN_ROOT="$AGENTS_NODE" \
        CLAUDE_CODE_SESSION_ID="$R4_DOWNSTREAM" \
        "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 30 node "$SCRIPT_CHECKOUT_ROOT/bin/resume-session-detect" --from "$R4_UPSTREAM" ) 2>/dev/null \
        | jq -r '.inherit_result.ok // empty' 2>/dev/null )
    [ "$ok" = "true" ] ||
        problems="$problems [--from returned inherit_result.ok='${ok:-<none>}' after the live dispatch — the resume is a no-op for the user]"
    adopted="$(r4_digest "$R4_DOWNSTREAM")"
    case "$adopted" in
        *workflow_init=complete*) : ;;
        *) problems="$problems [the downstream recorded '$adopted' after the adoption — the upstream's progress never arrived]" ;;
    esac

    if [ -z "$problems" ]; then
        pass "R4: a real claude -p session dispatches Skill(resume-session), the settings.json-registered PostToolUse hook fires for it, no step is claimed for the meta-op, and --from still adopts the upstream into the fresh downstream (the whole #2279 sentence on a live host)"
    else
        fail "R4: the live-host dispatch of Skill(resume-session) does not behave like the TL2 replay cases;$problems"
    fi
}
