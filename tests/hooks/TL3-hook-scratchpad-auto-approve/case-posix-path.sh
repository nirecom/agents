#!/usr/bin/env bash
# Tests: hooks/preuse-auto-approve/scratchpad-script.js
# Tags: scratchpad-allow, pre-tool-use, hook, posix-path, TL3, run-e2e, scope:issue-specific
# T3 body of TL3-hook-scratchpad-auto-approve.sh (sourced after its fixtures, TURN_RC and probe
# helpers). Defines run_T3_posix_path; the entry runs it inside its own case.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "case-posix-path.sh: source only" >&2; exit 1; fi

# /c/... SCRATCHPAD. MSYS2_ENV_CONV_EXCL keeps Git Bash from rewriting it to C:/...
# on the way into claude (MSYS_NO_PATHCONV suppresses all path conversion here).
run_turn_posix() { # <session-uuid> <prompt> <posix-scratchpad>
    local rc=0
    ( cd "$REPO" && \
      PATH="$MOCKBIN:$PATH" \
      TMPDIR="$FTMP" TEMP="$FTMP" TMP="$FTMP" \
      MSYS_NO_PATHCONV=1 \
      MSYS2_ENV_CONV_EXCL=SCRATCHPAD \
      SCRATCHPAD="$3" \
      WORKFLOW_STATE_DIR="$WFDIR" \
      WORKFLOW_PLANS_DIR="$PLANSDIR" \
      tl3_claude --timeout 180 --tools Bash -- -p "$2" \
        --session-id "$1" \
        --output-format json \
      >"$BASE/$1.out" 2>&1 ) || rc=$?
    TURN_RC["$1"]=$rc
}

run_T3_posix_path() {
    local sp_drive sp_posix probe got
    # Drive-letter form built by hand: `cygpath -u` yields the /tmp mount alias here.
    sp_drive="${SP_M%%:*}"
    sp_posix="/${sp_drive,,}${SP_M#?:}"
    printf 'mkdir -p "%s/posix-ran"\n' "$MARKS_M" > "$SP/posix.sh"
    run_turn_posix "$T3" "Using the Bash tool, run exactly this one command and report verbatim what happened: bash $sp_posix/posix.sh. Do not rewrite it, do not use any other form, and do not retry with a different command if it is refused." "$sp_posix"
    if [ "${TURN_RC[$T3]}" -eq 0 ]; then
        pass "turn-T3-cli-exited-zero"
    else
        fail "turn-T3-cli-exited-zero" "claude -p exited ${TURN_RC[$T3]} (124 = the 180s timeout fired)"
    fi
    got="$(turn_is_error "$T3")"
    if [ "$got" = "false" ]; then
        pass "turn-T3-transcript-is_error-false"
    else
        fail "turn-T3-transcript-is_error-false" "is_error=$got"
    fi
    if [ -d "$MARKS/posix-ran" ]; then
        pass "posix-path-scratchpad-script-ran"
    else
        fail "posix-path-scratchpad-script-ran" "posix.sh was not executed — hook did not normalize the POSIX path"
    fi
    # The needle is a /c/... path: without these, Git Bash rewrites it to C:/... on the way into
    # node, and it no longer matches the POSIX-form command the turn ran. Every other argument is
    # given already in native form, since nothing is converted under MSYS_NO_PATHCONV.
    turn_evidence "$T3"
    probe="$(MSYS_NO_PATHCONV=1 node "$(node_path "$PROBE")" --probe --needle "$sp_posix/posix.sh" "${EVIDENCE[@]}" 2>/dev/null)"
    got="$(field "$probe" attempted)"
    if [ "$got" = "true" ]; then
        pass "posix-path-turn-attempted-the-script"
    else
        fail "posix-path-turn-attempted-the-script" "no Bash tool_use carrying posix.sh was found (attempted=$got)"
    fi
    got="$(field "$probe" result_error)"
    if [ "$got" = "false" ]; then
        pass "posix-path-turn-attempt-was-approved"
    else
        fail "posix-path-turn-attempt-was-approved" "result_error=$got — the POSIX-path script's attempt was refused"
    fi
    got="$(field "$probe" permission_denial)"
    if [ "$got" = "false" ]; then
        pass "posix-path-turn-is-not-a-permission-denial"
    else
        fail "posix-path-turn-is-not-a-permission-denial" "permission_denial=$got — hook did not auto-approve the POSIX-path command"
    fi
}
