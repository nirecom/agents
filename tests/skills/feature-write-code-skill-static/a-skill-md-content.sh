#!/bin/bash
# Tests: skills/write-code/SKILL.md
# Tags: skill, static, scope:common
# Fragment of tests/skills/feature-write-code-skill-static.sh, sourced after _lib.sh (not
# standalone): what skills/write-code/SKILL.md must and must not contain.

# ---------------------------------------------------------------------------
# a. skills/write-code/SKILL.md exists
# ---------------------------------------------------------------------------
echo "=== a. SKILL.md exists ==="
if require_file "$WRITE_CODE_SKILL"; then
    pass "skills/write-code/SKILL.md exists"
fi

# ---------------------------------------------------------------------------
# d. SKILL.md dispatches complexity-judge subagent
# ---------------------------------------------------------------------------
echo "=== d. SKILL.md dispatches complexity-judge subagent ==="
if require_file "$WRITE_CODE_SKILL"; then
    if has_fixed "complexity-judge" "$WRITE_CODE_SKILL"; then
        pass "SKILL.md contains 'complexity-judge'"
    else
        fail "SKILL.md missing 'complexity-judge'"
    fi
fi

# ---------------------------------------------------------------------------
# e. SKILL.md does NOT contain ENFORCE_WORKTREE
# ---------------------------------------------------------------------------
echo "=== e. SKILL.md does NOT contain ENFORCE_WORKTREE ==="
if require_file "$WRITE_CODE_SKILL"; then
    if has_fixed "ENFORCE_WORKTREE" "$WRITE_CODE_SKILL"; then
        fail "SKILL.md must NOT contain 'ENFORCE_WORKTREE'"
    else
        pass "SKILL.md correctly omits 'ENFORCE_WORKTREE'"
    fi
fi

# ---------------------------------------------------------------------------
# f. SKILL.md does NOT contain diff-presentation phrases
# ---------------------------------------------------------------------------
echo "=== f. SKILL.md does NOT contain diff-presentation phrases ==="
# #3275: the WCD-4 subagent directives (the no-diff prohibition among them) move into
# agents/code-writer.md, so the same prohibition applies there once the agent exists.
for target in "$WRITE_CODE_SKILL" "$REPO_ROOT/agents/code-writer.md"; do
    [ -f "$target" ] || continue
    label="${target#"$REPO_ROOT"/}"
    for phrase in "Present a diff" "chat-level diff" "diff in chat"; do
        if has_fixed "$phrase" "$target"; then
            fail "$label must NOT contain '$phrase'"
        else
            pass "$label correctly omits '$phrase'"
        fi
    done
done
