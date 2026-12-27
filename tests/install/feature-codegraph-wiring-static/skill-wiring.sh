# shellcheck shell=bash
# Tests: skills/worktree-start/SKILL.md, skills/worktree-end/scripts/cleanup-cascade.md, bin/sweep-worktrees.sh, bin/sweep-worktrees/orphan-dirs.sh
# Tags: codegraph, wiring, static, skill-orchestration, table-driven, TL2, pwsh-not-required, scope:common
# W5 — step ordering inside the skill documents. Same failure shape as W4-a: a step
# placed after the step it must precede reads fine and behaves wrong.

echo "=== W5: skill step and section ordering ==="

while IFS='|' read -r name rel early late why; do
    name="$(trim "$name")"; [ -z "$name" ] && continue
    case "$name" in \#*) continue ;; esac
    assert_before "$name" "$(trim "$rel")" "$(trim "$early")" "$(trim "$late")" "$(trim "$why")"
done <<'W5_TABLE'
W5-01 | skills/worktree-start/SKILL.md | WS-7a | WS-8. | The index must be built before EnterWorktree, which can raise a confirmation dialog.
W5-02 | skills/worktree-end/scripts/cleanup-cascade.md | ## WE-10c | ## WE-11 | The daemon holds the index DB open; on Windows that file lock makes the WE-11 worktree removal fail with EPERM.
W5_TABLE

# W6 — the deletion paths must each stop only THEIR OWN worktree's daemon. An
# unqualified call (no --path) reopens the C2 misfire surface from the other side:
# sweep processes several worktrees in one run, so <root>-old style siblings coexist.
echo "=== W6: sweep deletion paths pass --path ==="

while IFS='|' read -r name rel; do
    name="$(trim "$name")"; [ -z "$name" ] && continue
    case "$name" in \#*) continue ;; esac
    rel="$(trim "$rel")"
    abs="$SCRIPT_CHECKOUT_ROOT/$rel"
    if [ ! -f "$abs" ]; then
        fail "$name: $rel is absent" "this file is edited, not created, by ST-14"
        continue
    fi
    n_all="$(grep -cF -e 'codegraph-lifecycle.js' "$abs" || true)"
    n_ok="$(grep -F -e 'codegraph-lifecycle.js' "$abs" | grep -F -e ' stop ' | grep -cF -e '--path' || true)"
    if [ "${n_all:-0}" -eq 0 ]; then
        fail "$name: $rel never invokes codegraph-lifecycle.js" "the deletion path leaves the index daemon holding the worktree"
    elif [ "${n_ok:-0}" -eq "${n_all:-0}" ]; then
        pass "$name: all ${n_ok} codegraph-lifecycle.js call(s) in $rel are 'stop ... --path'"
    else
        fail "$name: $rel has ${n_all} codegraph-lifecycle.js call(s) but only ${n_ok} carry both 'stop' and '--path'" \
             "an unqualified stop can match a sibling worktree's daemon"
    fi
done <<'W6_TABLE'
W6-01 | bin/sweep-worktrees.sh
W6-02 | bin/sweep-worktrees/orphan-dirs.sh
W6_TABLE
