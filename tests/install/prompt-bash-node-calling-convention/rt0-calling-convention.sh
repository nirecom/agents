# tests/install/prompt-bash-node-calling-convention/rt0-calling-convention.sh
# Tests: skills/review-tests/SKILL.md
# Tags: prompt, permissions, calling-convention, ssot, scope:common, pwsh-not-required, TL2
# T48: where RT-0's session-id and worktree-path resolution lives. Sourced by the suite
# dispatcher, which owns PASS/FAIL/ROWS, assert_eq and TMPROOT.

RT0_GATE_REL="skills/review-tests/scripts/gate.js"
RT0_GATE="$SCRIPT_CHECKOUT_ROOT/$RT0_GATE_REL"

# #3275 commit 5: gate.js runs RT-0's two resolver calls itself. The model no longer issues them,
# so the #2201/#2262 clauses on how the model spells them (two standalone commands, no argument,
# no env prefix, no chaining, `bash` in execution position) have no SKILL.md prose left to read;
# they retire with their probes. What remains: gate.js resolves the session and the worktree with
# child processes that no shell can chain or prefix. #3331: the review-tests driver runs gate.js;
# tests/skills/feature-3331-drivers-review-tests.js pins that call.

# gate.js plus its private gate/ modules; the probes read them as one text.
rt0_gate_probe() { # <clause> -> yes|no|sentinel
    local text f
    [ -f "$RT0_GATE" ] || { printf '<MISSING:%s>' "$RT0_GATE_REL"; return; }
    text="$(for f in "$RT0_GATE" "${RT0_GATE%.js}"/*.js; do [ -f "$f" ] && cat "$f"; done)"
    case "$1" in
        session-id)    printf '%s\n' "$text" | grep -q 'resolve-session-id' && { printf 'yes'; return; } ;;
        worktree-path) printf '%s\n' "$text" | grep -q 'resolve-worktree-path' && { printf 'yes'; return; } ;;
        passes-session) printf '%s\n' "$text" | grep -q -- '--session' && { printf 'yes'; return; } ;;
        nostate)       printf '%s\n' "$text" | grep -q 'NOSTATE' && { printf 'yes'; return; } ;;
        no-shell)      printf '%s\n' "$text" | grep -Eq 'shell: *true|execSync|(^|[^.[:alnum:]_])exec\(' \
                           || { printf 'yes'; return; } ;;
    esac
    printf 'no'
}

t48_gate_table() {
    local id label
    while IFS='|' read -r id label; do
        [ -n "$id" ] || continue
        ROWS=$((ROWS + 1))
        assert_eq "T48[gate-$id]: $label" "yes" "$(rt0_gate_probe "$id")"
    done <<'T48_GATE_CASES'
session-id|gate.js resolves the session id through bin/resolve-session-id, never by re-deriving it
worktree-path|gate.js resolves the linked worktree through bin/resolve-worktree-path (SSOT: hooks/workflow-state/resolve-worktree-path.js)
passes-session|gate.js passes the resolved id on as --session
nostate|gate.js handles the NOSTATE answer of the worktree-path resolver
no-shell|gate.js runs its child processes without a shell, so no call can be chained or env-prefixed
T48_GATE_CASES
}

t48_gate_table
