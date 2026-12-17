# tests/install/prompt-bash-node-calling-convention/rt0-calling-convention.sh
# Tests: skills/review-tests/SKILL.md
# Tags: prompt, permissions, calling-convention, ssot, scope:common, pwsh-not-required, TL2
# T48: where RT-0's session-id and worktree-path resolution lives. Sourced by the suite
# dispatcher, which owns PASS/FAIL/ROWS, assert_eq and TMPROOT.

RT0_SKILL_REL="skills/review-tests/SKILL.md"
RT0_SKILL="$SCRIPT_CHECKOUT_ROOT/$RT0_SKILL_REL"
RT0_GATE_REL="skills/review-tests/scripts/gate.js"
RT0_GATE="$SCRIPT_CHECKOUT_ROOT/$RT0_GATE_REL"
RT0_DIR=""
RT0_REGION=""

# #3275 commit 5: gate.js runs RT-0's two resolver calls itself. The model no longer issues them,
# so the #2201/#2262 clauses on how the model spells them (two standalone commands, no argument,
# no env prefix, no chaining, `bash` in execution position) have no SKILL.md prose left to read;
# they retire with their probes. What remains: SKILL.md runs gate.js, and gate.js resolves the
# session and the worktree with child processes that no shell can chain or prefix.

# The SKILL.md step that runs gate.js, label line up to the next RT- step.
rt0_region() { # <skill-md> <out-file>
    awk '/^RT-[0-9]+[a-z]?\./ { if (b ~ /scripts\/gate\.js/) printf "%s", b; b = "" }
         { b = b $0 "\n" } END { if (b ~ /scripts\/gate\.js/) printf "%s", b }' "$1" > "$2" 2>/dev/null
}

t48_setup() {
    RT0_DIR="$TMPROOT/t48"
    mkdir -p "$RT0_DIR"
    RT0_REGION="$RT0_DIR/rt0-region.txt"
    rt0_region "$RT0_SKILL" "$RT0_REGION"
}

rt0_region_probe() { # <found|names-tool> -> yes|no|sentinel
    [ -f "$RT0_SKILL" ] || { printf '<MISSING:%s>' "$RT0_SKILL_REL"; return; }
    case "$1" in
        found)      [ -s "$RT0_REGION" ] && { printf 'yes'; return; } ;;
        names-tool) grep -Fq "$RT0_GATE_REL" "$RT0_REGION" 2>/dev/null && { printf 'yes'; return; } ;;
    esac
    printf 'no'
}

t48_region_table() {
    local id label
    while IFS='|' read -r id label; do
        [ -n "$id" ] || continue
        ROWS=$((ROWS + 1))
        assert_eq "T48[region-$id]: $label" "yes" "$(rt0_region_probe "$id")"
    done <<'T48_REGION_CASES'
found|a step of $RT0_SKILL_REL runs scripts/gate.js -- the pointer that replaced RT-0's prose
names-tool|the extracted step names skills/review-tests/scripts/gate.js by its repo path
T48_REGION_CASES
}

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

t48_setup
t48_region_table
t48_gate_table
