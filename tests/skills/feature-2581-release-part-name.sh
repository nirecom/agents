#!/usr/bin/env bash
# Tests: skills/worktree-start/scripts/derive-worktree-name.sh
# Tags: feature-2581, release-part, worktree-start, naming, scope:issue-specific, TL2, pwsh-not-required
# #2581: --part <n> gives the second and every later release part its own task name and worktree path.
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
DERIVE="$SCRIPT_CHECKOUT_ROOT/skills/worktree-start/scripts/derive-worktree-name.sh"

TMPD="$(make_tmp)"
readonly TMPD
trap 'rm -rf "$TMPD"' EXIT
harness_isolate "$TMPD"
unset CLAUDE_CODE_SESSION_ID
# The name is scanned with the lists of AGENTS_MAIN_ROOT; empty lists and no private repository here.
mkdir -p "$TMPD/agents-main" "$TMPD/widget"
: > "$TMPD/agents-main/.private-info-blocklist"
: > "$TMPD/agents-main/.private-info-allowlist"
export AGENTS_MAIN_ROOT="$TMPD/agents-main"
export PRIVATE_REPO_NAMES_CACHE_SET=1 PRIVATE_REPO_NAMES_CACHE=""
harness_git_init "${TMPD:?}/widget"

check() { # check <name> <want> <got>
    if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$2 got=$3"; fi
}
intent() { printf '# Intent\n\n**Title:** %s\n\n## Issues\n\n- #12: fixture\n' "$1" > "$TMPD/plans/intent.md"; }
# derive <args...>: OUT and RC of one run.
derive() {
    RC=0
    OUT="$(bash "$DERIVE" --intent "$TMPD/plans/intent.md" --repo-dir "$TMPD/widget" "$@" 2>/dev/null)" || RC=$?
}
value() { printf '%s\n' "$OUT" | tr -d '\r' | sed -n "s/^$1=//p"; }

intent "Demo widget split"
derive
check "no-part-keeps-the-name" "12-demo-widget-split" "$(value TASK_NAME)"
while read -r n want; do
    derive --part "$n"
    check "part-$n-exit" 0 "$RC"
    check "part-$n-name" "$want" "$(value TASK_NAME)"
    case "$(value WORKTREE_PATH)" in
        */"$want"/widget) pass "part-$n-path" ;;
        *) fail "part-$n-path" "$(value WORKTREE_PATH)" ;;
    esac
done <<'TABLE'
1 12-demo-widget-split
2 12-demo-widget-split-2
12 12-demo-widget-split-12
TABLE

# The number is not cut off with a long title, so two parts never share a name.
intent "Extraordinarily longwinded descriptions overflowing everywhere"
derive
LONG="$(value TASK_NAME)"
derive --part 3
check "long-title-keeps-the-number" "$LONG-3" "$(value TASK_NAME)"

for bad in 0 x -2 1.5 ""; do
    derive --part "$bad"
    check "refused-'$bad'" "64:" "$RC:$OUT"
done
derive --part
check "refused-without-a-value" "64:" "$RC:$OUT"

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $((FAIL > 0 ? 1 : 0))
