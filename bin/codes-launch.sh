#!/bin/bash
# codes-launch.sh - Launch VS Code with session sync (push on close).
# Invoked as a separate process from profile-snippet.sh's `codes` wrapper -- every
# call re-reads this file from disk, so edits here (unlike edits to a function
# sourced into an interactive shell) take effect immediately, with no need to
# re-source the profile or open a new shell.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Default to current directory when no argument is given — mirrors `code` bare behaviour.
[ $# -eq 0 ] && set -- "."
target="${1:-.}"
if [[ "$target" == *.code-workspace ]]; then
    name="$(basename "$target" .code-workspace)"
else
    name="$(basename "$(cd "$target" 2>/dev/null && pwd || echo "$target")")"
fi

# The config the launch needs, in [CC_NATIVE] order after SESSION_SYNC. Index 0..5 below.
_CB_NAMES=(SESSION_SYNC ANTHROPIC_DEFAULT_FABLE_MODEL ANTHROPIC_DEFAULT_OPUS_MODEL ANTHROPIC_DEFAULT_SONNET_MODEL ANTHROPIC_DEFAULT_HAIKU_MODEL CLAUDE_CODE_SUBAGENT_MODEL)
_CB_SPECS=(SESSION_SYNC=off "${_CB_NAMES[@]:1}")
# The kinds are hooks/lib/config-flag.js KINDS, the only ones formatConfigBlock emits.
_CB_VAR_RE='^var ([A-Za-z_][A-Za-z0-9_]*) (off|on|unset|unrecognized|failed) =(([A-Za-z0-9._~-]|%[0-9A-Fa-f]{2})*)$'

_cb_index() {
    local i
    for i in "${!_CB_NAMES[@]}"; do
        [ "${_CB_NAMES[$i]}" = "$1" ] && { echo "$i"; return 0; }
    done
    return 1
}

# Block parser state. A block counts only when begin/end are present, the end count matches,
# every expected name appears exactly once and every line holds the grammar.
_cb_reset() {
    _cb_state=none _cb_bad=0 _cb_count=0
    _cb_kinds=("" "" "" "" "" "") _cb_encs=("" "" "" "" "" "") _cb_seen=(0 0 0 0 0 0)
}
# _cb_feed <line> <passthrough 0|1>
_cb_feed() {
    local line="$1" idx
    if [ "$line" = "@@config-block v1 begin" ]; then
        _cb_reset
        _cb_state=open
        return
    fi
    if [ "$_cb_state" = open ]; then
        if [[ "$line" =~ ^@@config-block\ v1\ end\ ([0-9]+)$ ]]; then
            [ "${BASH_REMATCH[1]}" = "$_cb_count" ] || _cb_bad=1
            _cb_state=closed
        elif [[ "$line" =~ $_CB_VAR_RE ]]; then
            _cb_count=$((_cb_count + 1))
            if idx="$(_cb_index "${BASH_REMATCH[1]}")" && [ "${_cb_seen[$idx]}" = 0 ]; then
                _cb_seen[idx]=1
                _cb_kinds[idx]="${BASH_REMATCH[2]}"
                _cb_encs[idx]="${BASH_REMATCH[3]}"
            else
                _cb_bad=1
            fi
        else
            _cb_bad=1
        fi
        return
    fi
    [ "$2" = 1 ] && printf '%s\n' "$line"
}
_cb_valid() {
    [ "$_cb_state" = closed ] && [ "$_cb_bad" = 0 ] && [[ " ${_cb_seen[*]} " != *" 0 "* ]]
}

# One node start: re-apply the VS Code extension's worktree-visibility patch (every extension
# auto-upgrade overwrites it), prune stale stub sessions incrementally, and print the config
# block -- best-effort: a repair failure must never block a `codes` launch.
_cb_reset
if [ -e "$SCRIPT_CHECKOUT_ROOT/bin/vscode-cc-repair" ]; then
    _repair_args=(--prune-stub-sessions --prune-incremental)
    if [[ "$target" != *.code-workspace ]] && [ -d "$target" ]; then
        _repair_args+=(--launch-folder "$(cd "$target" && pwd)")
    fi
    for _s in "${_CB_SPECS[@]}"; do _repair_args+=(--config-var "$_s"); done
    while IFS= read -r _line || [ -n "$_line" ]; do
        _cb_feed "$_line" 1
    done < <(node "$SCRIPT_CHECKOUT_ROOT/bin/vscode-cc-repair" "${_repair_args[@]}")
fi
if ! _cb_valid; then
    _cb_reset
    if [ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ]; then
        _fallback="$("$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --multi "${_CB_SPECS[@]}" 2>/dev/null)" || _fallback=""
        while IFS= read -r _line; do _cb_feed "$_line" 0; done <<< "$_fallback"
    fi
    _cb_valid || _cb_reset
fi

# Values are %XX-encoded UTF-8; the grammar admits no backslash, so %b sees only \xHH escapes.
_pct='%'
_cb_vals=("" "" "" "" "" "")
for _i in 1 2 3 4 5; do
    _enc="${_cb_encs[$_i]}"
    printf -v _v '%b' "${_enc//$_pct/\\x}"
    _cb_vals[_i]="$_v"
    [ -n "$_v" ] && printf '[CC_NATIVE] %s=%s\n' "${_CB_NAMES[$_i]}" "$_v"
done
_ss_on=0
[ "${_cb_kinds[0]}" = on ] && _ss_on=1

# Returns true if any VS Code window is currently open
_any_vscode_window() {
    if [ "$(uname)" = "Darwin" ]; then
        pgrep -f "Visual Studio Code.app/Contents/MacOS" > /dev/null 2>&1
    elif type xdotool >/dev/null 2>&1; then
        xdotool search --name "Visual Studio Code" 2>/dev/null | grep -q .
    elif type wmctrl >/dev/null 2>&1; then
        wmctrl -l 2>/dev/null | grep -q "Visual Studio Code"
    else
        return 1
    fi
}

(
    for _i in 1 2 3 4 5; do
        [ -n "${_cb_vals[$_i]}" ] && export "${_CB_NAMES[$_i]}=${_cb_vals[$_i]}"
    done

    code --new-window "$@"
    if [ "$_ss_on" = "1" ]; then
        "$SCRIPT_CHECKOUT_ROOT/bin/wait-vscode-window.sh" "$name"
        if _any_vscode_window; then
            "$SCRIPT_CHECKOUT_ROOT/bin/session-sync.sh" push --quiet
        else
            "$SCRIPT_CHECKOUT_ROOT/bin/session-sync.sh" push --quiet --toast
        fi
    fi
) &
disown
