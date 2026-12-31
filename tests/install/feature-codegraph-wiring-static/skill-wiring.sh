# shellcheck shell=bash
# Tests: bin/sweep-worktrees.sh, bin/sweep-worktrees/orphan-dirs.sh
# Tags: codegraph, wiring, static, skill-orchestration, table-driven, TL2, pwsh-not-required, scope:common
# The daemon stop before the WE-11 removal: tests/skills/feature-3331-drivers-release-worktree-end.js.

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
