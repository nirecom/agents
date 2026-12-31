#!/usr/bin/env bash
# tests/skills/feature-2063-prefill-comments-contract/hostile-paths.sh
# Tests: skills/workflow-init/SKILL.md, bin/workflow/render-issue-comments
# Tags: workflow-init, issue-comments, tl2, scope:issue-specific

# W9, W9b, W12 (#2063, security): the checkpoint path and the $AGENTS_MAIN_ROOT the printed command resolves the CLI through are values, never fragments of shell — one row per hostile shape a user-owned path may legitimately contain, plus the apostrophe handed over as argv data.

# TL3 gap: whether the agent performs the printed steps is not observable — only
# the command it is told to run is. Mitigated at WORKFLOW_USER_VERIFIED
# preflight via bin/check-verification-gate.sh category: skill-orchestration.

set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_lib.sh"

# --- W9 (security): the checkpoint path is a value, never a fragment of shell ---
# The plans dir is user-owned (`C:\Users\First Last\...` is ordinary), so the path is
# attacker-adjacent input.
markers_found() {  # any side effect a hostile path talked the shell into performing
    find "$TMPD" -name 'PWNED*' 2>/dev/null | head -5 | tr '\n' ' '
}

INJ_ROOT="$TMPD/inj"
INJ_CWD="$TMPD/injcwd"
mkdir -p "$INJ_ROOT" "$INJ_CWD"

# One row per hostile shape a path may legitimately contain, `name~dirname`. The driver
# gets the path as data and must print a command that renders it, so the subject is the
# driver's own quoting. The heredoc is quoted: $( ) and backticks arrive literal.
W9_RAN=0
while IFS='~' read -r W9_NAME W9_DIR; do
    [ -n "${W9_NAME:-}" ] || continue
    W9_PATH="$INJ_ROOT/$W9_DIR"
    if ! mkdir -p "$W9_PATH" 2>/dev/null || [ ! -d "$W9_PATH" ]; then
        echo "SKIP: W9/$W9_NAME: Skipped-Because: this filesystem refuses a directory named [$W9_DIR], so the shape cannot be staged here"
        continue
    fi
    cp "$TMPD/ckpt.json" "$W9_PATH/ckpt.json"
    run_path_b "$(nodepath "$W9_PATH/ckpt.json")"
    W9_CMD="$(b1_cmd)"
    if [ -z "$W9_CMD" ]; then
        fail "W9/$W9_NAME: the driver printed no render command: err='$(head -c 160 "$TMPD/driver.err")'"
        continue
    fi
    W9_OUT="$(cd "$INJ_CWD" && bash -c "$W9_CMD" 2>"$TMPD/w9.err")"
    W9_RC=$?
    W9_RAN=$((W9_RAN + 1))
    assert_eq "W9/$W9_NAME: a valid checkpoint under this path exits 0" "0" "$W9_RC"
    case "$W9_OUT" in
        '## Issue comments'*'first prefill remark'*) pass "W9/$W9_NAME: the rendered section is intact" ;;
        *) fail "W9/$W9_NAME: stdout is not the comments section: '$(printf '%s' "$W9_OUT" | head -c 120)' err='$(head -c 160 "$TMPD/w9.err")'" ;;
    esac
done <<'TABLE'
spaces~plans dir with spaces
dollar-substitution~plans$(touch PWNED-DOLLAR)dir
backticks~plans`touch PWNED-TICK`dir
semicolon~plans;touch PWNED-SEMI;dir
ampersand~plans&touch PWNED-AMP&dir
redirect~plans dir > PWNED-REDIR
append-redirect~plans dir >> PWNED-APPEND
pipe-to-command~plans dir | touch PWNED-PIPE
subshell-parens~plans(touch PWNED-PAREN)dir
double-quote~plans"dir
backslash-escape~plans\$(touch PWNED-ESC)dir
single-quote~plans'dir
single-quote-breakout~plans'$(touch PWNED-APOS)'dir
TABLE

# --- W9b: the CLI itself opens an apostrophe path handed over as argv data --------
# Separates a CLI that cannot open the path from a driver that cannot quote it.
W9B_CLI="$__LIB_SCRIPT_CHECKOUT_ROOT/bin/workflow/render-issue-comments"
W9B_PATH="$INJ_ROOT/plans'dir"
if ! mkdir -p "$W9B_PATH" 2>/dev/null || [ ! -d "$W9B_PATH" ]; then
    echo "SKIP: W9b/apostrophe-argv: Skipped-Because: this filesystem refuses a directory named [plans'dir], so the shape cannot be staged here"
else
    cp "$TMPD/ckpt.json" "$W9B_PATH/ckpt.json"
    W9B_OUT="$(cd "$INJ_CWD" && node "$W9B_CLI" --checkpoint "$(nodepath "$W9B_PATH/ckpt.json")" --issue "$N" 2>"$TMPD/w9b.err")"
    W9B_RC=$?
    assert_eq "W9b/apostrophe-argv: an apostrophe in the checkpoint path is not itself a failure" "0" "$W9B_RC"
    case "$W9B_OUT" in
        '## Issue comments'*'first prefill remark'*)
            pass "W9b/apostrophe-argv: the section renders in full from behind the apostrophe" ;;
        *)
            fail "W9b/apostrophe-argv: stdout is not the rendered section: '$(printf '%s' "$W9B_OUT" | head -c 160)' err='$(head -c 160 "$TMPD/w9b.err")'" ;;
    esac
fi

# --- W12 (security): the EXECUTABLE half of the command carries a hostile path too --
# The path the CLI is resolved through, $AGENTS_MAIN_ROOT, is user-owned input on the
# same footing: unquoted, it word-splits on the first space, and `$( )` in the directory
# name is the injection shape.
W12_CFG="$TMPD"'/cfg $(touch PWNED-CFG)&;dir'
# The checkpoint stays tame here: exactly one variable changes, so a failure names
# the executable path rather than being shared with the W9 rows above.
run_path_b "$(nodepath "$TMPD/ckpt.json")"
W12_CMD="$(b1_cmd)"
if [ -z "$W12_CMD" ]; then
    fail "W12: the driver printed no render command: err='$(head -c 160 "$TMPD/driver.err")'"
elif ! mkdir -p "$W12_CFG" 2>/dev/null || [ ! -d "$W12_CFG" ]; then
    echo "SKIP: W12: Skipped-Because: this filesystem refuses a directory named [$W12_CFG], so the shape cannot be staged here"
else
    # Relocating the tree only proves something if the command actually resolves the CLI
    # through the variable being relocated; otherwise every assertion below is vacuous.
    # shellcheck disable=SC2016
    case "$W12_CMD" in
        *'$AGENTS_MAIN_ROOT'*)
            pass "W12: the printed command resolves the CLI through \$AGENTS_MAIN_ROOT (the relocation is observable)" ;;
        *)
            fail "W12: the printed command never names AGENTS_MAIN_ROOT, so relocating the tree proves nothing: '$W12_CMD'" ;;
    esac
    script_checkout_fixture_copy "$W12_CFG" bin hooks
    W12_OUT="$(cd "$INJ_CWD" && AGENTS_MAIN_ROOT="$(nodepath "$W12_CFG")" bash -c "$W12_CMD" 2>"$TMPD/w12.err")"
    W12_RC=$?
    assert_eq "W12: the command exits 0 with the CLI under a path with spaces and metacharacters" "0" "$W12_RC"
    case "$W12_OUT" in
        '## Issue comments'*'first prefill remark'*) pass "W12: the rendered section is intact from the relocated tree" ;;
        *) fail "W12: stdout is not the comments section: '$(printf '%s' "$W12_OUT" | head -c 120)' err='$(head -c 160 "$TMPD/w12.err")'" ;;
    esac
    W12_MARKS="$(markers_found)"
    if [ -z "$W12_MARKS" ]; then
        pass "W12: the metacharacters in the executable path produced no side effect"
    else
        fail "W12: the executable path was re-entered by a shell — marker file(s) created: $W12_MARKS"
    fi
fi

# The load-bearing half: no row may have talked a shell into doing anything. With no row
# executed, absence of markers proves nothing, so that is reported as a failure.
if [ "$W9_RAN" -lt 1 ]; then
    fail "W9: no hostile-path row executed — the side-effect assertions are unfalsifiable"
else
    W9_MARKS="$(markers_found)"
    if [ -z "$W9_MARKS" ]; then
        pass "W9: none of the $W9_RAN hostile checkpoint paths produced a side effect under the fixture"
    else
        fail "W9: a hostile checkpoint path executed — marker file(s) created: $W9_MARKS"
    fi
    W9_CWD_LEFTOVERS="$(find "$INJ_CWD" -type f 2>/dev/null | head -5 | tr '\n' ' ')"
    assert_eq "W9: the run directory is still empty — the CLI wrote no stray file" "" "$W9_CWD_LEFTOVERS"
fi

finish
