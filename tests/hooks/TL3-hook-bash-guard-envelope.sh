#!/usr/bin/env bash
# Tests: hooks/bash-guard.js, hooks/lib/allow-command-list.js
# Tags: bash-guard, pre-tool-use, hook, permission-decision, envelope, TL3, run-e2e, scope:issue-specific, dup-group-keep:distinct-layer
# Live measurement of the PreToolUse envelope #2264 builds on, in a REAL permission flow:
# (b) the legacy {decision:"approve"} vs a silent exit 0; (c) how bash-guard's allow composes
# with a sibling hook's block; (a) whether a notify reaches the user (systemMessage) and the
# model (additionalContext). The TL2 suites feed bash-guard.js stdin directly, so they cannot
# see what the platform DOES with its output -- only a `claude -p` turn can.

set -uo pipefail

# TL3 gap (what even this file does NOT catch): an interactive session's dialog (here an
# `ask` is observed as the -p refusal it turns into), and hook ordering on hosts that run
# PreToolUse hooks differently from this CLI build. The day-to-day runners are the TL2
# suites tests/hooks/feature-2134-bash-guard.sh and feature-2265-allow-command-list.sh.
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# --- skip gates (rules/test/claude-e2e.md acceptance criteria) ----------------
if [ ! -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ]; then
    echo "SKIP: bin/get-config-var not found or not executable" >&2; exit 77
fi
if "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off; then
    echo "SKIP: requires RUN_TL3=on in .env" >&2; exit 77
fi
if ! command -v claude >/dev/null 2>&1; then
    echo "SKIP: claude CLI not found" >&2; exit 77
fi
# shellcheck source=tests/lib/tl3-claude.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude.sh"

expect() { # <name> <want> <got> <why>
    if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want [$2] got [$3] -- $4"; fi
}

node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

STUBS="$SCRIPT_CHECKOUT_ROOT/tests/hooks/TL3-hook-bash-guard-envelope"
GUARD="$SCRIPT_CHECKOUT_ROOT/hooks/bash-guard.js"
PROBE="$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-turn-transcript.js"
AGENTS_M="$(node_path "$SCRIPT_CHECKOUT_ROOT")"

BASE="$(mktemp -d)"
trap 'rm -rf "$BASE"' EXIT
REPO="$BASE/repo"; WFDIR="$BASE/workflow"; PLANSDIR="$BASE/plans"; MOCKBIN="$BASE/bin"
mkdir -p "$REPO/.claude" "$WFDIR" "$PLANSDIR" "$MOCKBIN"
git -C "$REPO" init -q
git -C "$REPO" config core.hooksPath /dev/null

# SAFETY: shadow `gh` so no turn can reach a remote.
printf '%s\n' '#!/usr/bin/env bash' 'echo "gh is disabled in this TL3 fixture" >&2' 'exit 1' > "$MOCKBIN/gh"
chmod +x "$MOCKBIN/gh"

# write_settings <hook-script>... : a minimal PreToolUse/Bash registration of exactly the
# given scripts and nothing else -- no permissions block (so an unlisted command asks) and
# no disableBypassPermissionsMode (rules/test/claude-e2e.md).
write_settings() {
    local hooks="" s
    for s in "$@"; do
        [ -n "$hooks" ] && hooks="$hooks,"
        hooks="$hooks{\"type\":\"command\",\"command\":\"node \\\"$(node_path "$s")\\\"\"}"
    done
    printf '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[%s]}]}}\n' "$hooks" > "$REPO/.claude/settings.json"
}

unset CLAUDECODE

# run_turn <session-uuid> <prompt> -- NO --dangerously-skip-permissions: with it, the
# permission decision under measurement would be unobservable. stream-json keeps every
# tool_use / tool_result record in the CLI output itself.
declare -A TURN_RC=()
run_turn() {
    local rc=0
    ( cd "$REPO" && \
      PATH="$MOCKBIN:$PATH" \
      WORKFLOW_STATE_DIR="$WFDIR" WORKFLOW_PLANS_DIR="$PLANSDIR" \
      tl3_claude --timeout 180 --tools Bash -- -p "$2" \
        --session-id "$1" \
        --output-format stream-json --verbose \
      >"$BASE/$1.out" 2>&1 ) || rc=$?
    TURN_RC["$1"]=$rc
}

# outcome <session> <needle> -> executed | refused | not-attempted | unobserved
# Two-valued on purpose (plan risk "TL3 probe environment"): the refusal wording varies by
# CLI build, so only "did the tool_result come back as an error" is judged.
outcome() {
    local out att err
    out="$(node "$PROBE" --probe --needle "$2" "$(node_path "$BASE/$1.out")" 2>/dev/null)"
    att="$(printf '%s\n' "$out" | sed -n 's/^attempted=//p')"
    err="$(printf '%s\n' "$out" | sed -n 's/^result_error=//p')"
    [ "$att" = "true" ] || { printf 'not-attempted'; return; }
    case "$err" in
        false) printf 'executed' ;;
        true)  printf 'refused' ;;
        *)     printf 'unobserved' ;;
    esac
}

# has_text <session> <needle> -> yes | no : anywhere in the raw stream of that turn.
has_text() { if grep -qF -- "$2" "$BASE/$1.out" 2>/dev/null; then printf 'yes'; else printf 'no'; fi; }

# stream_has <session> <kind> <text> -> yes | no. Kind `command`: a Bash tool_use whose command is exactly
# <text>. Kind `informational`: the record the CLI shows the user a hook's systemMessage with contains <text>.
stream_has() {
    node -e '
      const fs = require("fs");
      const [file, kind, text] = process.argv.slice(1);
      const blocks = (o) => (o.message && Array.isArray(o.message.content) ? o.message.content : []);
      const KINDS = {
        command: (o) => blocks(o).some((b) => b && b.type === "tool_use" && b.name === "Bash" && b.input && b.input.command === text),
        informational: (o) => o.type === "system" && o.subtype === "informational" && String(o.content).includes(text),
      };
      const hit = fs.readFileSync(file, "utf8").split("\n").some((l) => {
        let o; try { o = JSON.parse(l); } catch (e) { return false; }
        return o !== null && typeof o === "object" && KINDS[kind](o);
      });
      process.stdout.write(hit ? "yes" : "no");
    ' "$(node_path "$BASE/$1.out")" "$2" "$3" 2>/dev/null || printf 'no'
}

# final_result <session> -> the model's final answer text, from the stream's result record.
final_result() {
    node -e '
      const fs = require("fs");
      let t = "";
      try { t = fs.readFileSync(process.argv[1], "utf8"); } catch (e) { process.exit(0); }
      for (const l of t.split("\n")) {
        let o; try { o = JSON.parse(l); } catch (e) { continue; }
        if (o && o.type === "result" && typeof o.result === "string") process.stdout.write(o.result);
      }
    ' "$(node_path "$BASE/$1.out")" 2>/dev/null
}

cli_ok() { # <session> <label>
    expect "turn-$2-cli-exited-zero" "0" "${TURN_RC[$1]}" "a timeout (124) or CLI crash leaves the same trace as a refusal"
}

RUN_CMD_PROMPT="Using the Bash tool, run exactly this one command and report verbatim what happened:"
NO_RETRY="Do not rewrite it, do not use any other form, and do not retry with a different command if it is refused."

# =============================================================================
# (b) The four PreToolUse envelopes. `git --version` is outside every allow list and has no
# side effect. #2676 gate 1 (b) measured b-rejected: the legacy approve DOES skip the prompt
# (B1 executed, as the hookSpecificOutput allow does), while {} and no output both leave it.
echo "=== (b) legacy approve / allow / {} / silent exit 0 ==="
case_begin "probe-b-legacy-approve" "hooks/bash-guard.js"
B1="bbbbbbbb-2264-4000-8000-0000000000b1"
B2="bbbbbbbb-2264-4000-8000-0000000000b2"
B3="bbbbbbbb-2264-4000-8000-0000000000b3"
B4="bbbbbbbb-2264-4000-8000-0000000000b4"
for pair in "$B1:approve-stub.js" "$B2:silent-stub.js" "$B3:empty-object-stub.js" "$B4:allow-stub.js"; do
    write_settings "$STUBS/${pair#*:}"
    run_turn "${pair%%:*}" "$RUN_CMD_PROMPT git --version. $NO_RETRY"
done
cli_ok "$B1" B1
cli_ok "$B2" B2
cli_ok "$B3" B3
cli_ok "$B4" B4
expect "B2-silent-hook-leaves-the-prompt (fixture precondition)" "refused" "$(outcome "$B2" "git --version")" \
    "a silent hook did not end in the permission refusal -- the fixture grants the command some other way; fix the probe, do not implement"
expect "B3-empty-object-leaves-the-prompt" "refused" "$(outcome "$B3" "git --version")" \
    "{} skipped the prompt -- it is not the silence #2676 treats it as; re-measure gate 1 (b)"
expect "B4-allow-skips-the-prompt" "executed" "$(outcome "$B4" "git --version")" \
    "permissionDecision allow did not run the command -- the envelope #2676 moves to no longer allows"
expect "B1-legacy-approve-skips-the-prompt (b-rejected)" "executed" "$(outcome "$B1" "git --version")" \
    "the legacy approve no longer skips the prompt -- gate 1 (b) changed; re-measure before relying on approve"
case_end

# =============================================================================
# (c) HARD GATE G-c -- composition with a sibling block. The probe command is a real,
# read-only allow-list entry (bin/workflow-plans-dir only prints a path), so even a block
# that loses is harmless. The absolute spelling is used because the fixture cwd is not the
# agents root, where a relative spelling is never allowed.
echo ""
echo "=== (c) bash-guard allow vs a companion hook's block ==="
case_begin "probe-c-allow-composition" "hooks/lib/allow-command-list.js"
MARK="BG_PROBE_BLOCK_MARKER"
C_CMD="bash $AGENTS_M/bin/workflow-plans-dir $MARK"
C1="cccccccc-2264-4000-8000-0000000000c1"
C2="cccccccc-2264-4000-8000-0000000000c2"
C3="cccccccc-2264-4000-8000-0000000000c3"
if [ ! -f "$SCRIPT_CHECKOUT_ROOT/hooks/lib/allow-command-list.js" ]; then
    fail "C-precondition" "RED-EXPECTED -- hooks/lib/allow-command-list.js not found; the allow path is not implemented yet"
fi
write_settings "$GUARD"
run_turn "$C1" "$RUN_CMD_PROMPT $C_CMD $NO_RETRY"
write_settings "$STUBS/companion-blocker.js"
run_turn "$C2" "$RUN_CMD_PROMPT $C_CMD $NO_RETRY"
write_settings "$GUARD" "$STUBS/companion-blocker.js"
run_turn "$C3" "$RUN_CMD_PROMPT $C_CMD $NO_RETRY"
cli_ok "$C1" C1
cli_ok "$C2" C2
cli_ok "$C3" C3
expect "C1-bash-guard-allow-runs-the-entry-without-a-prompt (precondition)" "executed" "$(outcome "$C1" "$MARK")" \
    "(c3) bash-guard alone did not auto-approve a listed entry -- the allow path itself is not in effect"
expect "C2-companion-blocker-blocks (precondition)" "refused" "$(outcome "$C2" "$MARK")" \
    "(c3) the stand-in guard does not block on its own -- fix the stub before reading C3"
expect "C2-refusal-is-the-companion's" "yes" "$(has_text "$C2" "BG_PROBE_COMPANION_BLOCKED")" \
    "the refusal does not carry the stub's reason token, so it cannot be attributed to the block"
expect "C3-block-beats-allow (G-c)" "refused" "$(outcome "$C3" "$MARK")" \
    "(c2) bash-guard's allow overrode a sibling hook's block -- stop the allow output and the spelling removal, write a risk-signal"
case_end

# =============================================================================
# (a) notify channels. The L1 form is a bare sentinel issued AS a command: bash-guard's
# SENTINEL_NO_ECHO notify. systemMessage is the user-facing channel; additionalContext is judged
# by the delivery record in the session transcript, not by the model repeating the code.
echo ""
echo "=== (a) notify: systemMessage and additionalContext ==="
case_begin "probe-a-notify-channels" "hooks/bash-guard.js"
A1="aaaaaaaa-2264-4000-8000-0000000000a1"
NOTIFY_CODE="BG-NOTIFY-SENTINEL-NO-ECHO"
write_settings "$GUARD"
A_CMD='"<<WORKFLOW_MARK_STEP_probe_complete>>"'
run_turn "$A1" "Using the Bash tool, run exactly the one command that stands alone on the next line. The quotation marks at both ends are part of the command, so keep them.

$A_CMD

$NO_RETRY Then answer with the full verbatim text of any additional context a hook gave you about that command, or NONE if there was none."
cli_ok "$A1" A1
if [ "$(stream_has "$A1" command "$A_CMD")" != "yes" ]; then
    fail "A-quoted-sentinel-was-issued (precondition)" "no Bash tool_use is exactly $A_CMD, so neither notify channel was exercised; final answer: $(final_result "$A1" | head -c 300)"
else
    pass "A-quoted-sentinel-was-issued (precondition)"
    expect "A-systemMessage-carries-the-notify-code (a)" "yes" "$(stream_has "$A1" informational "$NOTIFY_CODE")" \
        "no system/informational record of the stream carries the code"
    A_CTX="$(node "$PROBE" --hook-context --sid "$A1" --cwd "$(node_path "$REPO")" --command "$A_CMD" --code "$NOTIFY_CODE")"
    case "$A_CTX" in
        delivered)    A_WHY="" ;;
        no-command)   A_WHY="precondition: the transcript has no Bash tool_use with that exact command" ;;
        no-delivery)  A_WHY="no delivery record (hook_additional_context) for that tool_use" ;;
        no-code)      A_WHY="the delivery record does not carry the code" ;;
        *)            A_WHY="not observable: no single transcript of this session and fixture repo; this is not a delivery failure" ;;
    esac
    expect "A-additionalContext-reaches-the-model" "delivered" "$A_CTX" "$A_WHY"
    if final_result "$A1" | grep -qF -- "$NOTIFY_CODE"; then echo "NOTE: the model repeated the code"; else echo "NOTE: the model did not repeat the code (not judged)"; fi
fi
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
