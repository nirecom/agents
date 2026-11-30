#!/usr/bin/env bash
# Tests: install/linux/global-gitignore.sh, install/win/global-gitignore.ps1
# Tags: feature-3138, feature-3166, installer, gitignore, in-repo-base, idempotency, symmetry, delegation, test-lang-exception:symmetry, scope:issue-specific, TL2, pwsh-not-required
# TL3 gap: no installer runs against a real profile; the pwsh run is in
# tests/install/feature-parallel-sessions-worktree-installer-ignore.Tests.ps1.
#
# #3166: the block lives once in hooks/lib/repo-ignore/managed-block.js and both installers call
# bin/global-ignore-apply (test-lang-exception:symmetry: one bash file reads a sh and a ps1 source).

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

set -euo pipefail

readonly TMP_ROOT="$(make_tmp)"
trap 'rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT/iso"
unset CLAUDE_CODE_SESSION_ID WORKTREE_BASE_DIR
export GIT_CONFIG_GLOBAL="$TMP_ROOT/global.gitconfig" GIT_CONFIG_SYSTEM="$TMP_ROOT/system.gitconfig"
: >"$GIT_CONFIG_GLOBAL"
: >"$GIT_CONFIG_SYSTEM"

SH_INSTALLER="$SCRIPT_CHECKOUT_ROOT/install/linux/global-gitignore.sh"
PS_INSTALLER="$SCRIPT_CHECKOUT_ROOT/install/win/global-gitignore.ps1"
MANAGED_BLOCK="$SCRIPT_CHECKOUT_ROOT/hooks/lib/repo-ignore/managed-block.js"
BEGIN_MARK="# --- BEGIN agents-managed ---"
END_MARK="# --- END agents-managed ---"
NEW_LINE=".claude/worktrees/"

count_exact() { printf '%s\n' "$1" | grep -cxF -- "$2" || true; }

case_begin "installers-delegate-to-the-cli-without-a-block-literal" "install/win/global-gitignore.ps1"
for inst in "$SH_INSTALLER" "$PS_INSTALLER"; do
  side="$(basename "$inst")"
  if grep -qF -- "$NEW_LINE" "$inst"; then fail "$side/no-base-literal" "$inst still defines $NEW_LINE"; else pass "$side/no-base-literal"; fi
  if grep -qF -- "BEGIN agents-managed" "$inst"; then fail "$side/no-marker-literal" "$inst still defines the BEGIN marker"; else pass "$side/no-marker-literal"; fi
  if grep -qF -- "global-ignore-apply" "$inst"; then pass "$side/calls-cli"; else fail "$side/calls-cli" "$inst does not call bin/global-ignore-apply"; fi
done
case_end

case_begin "block-ignores-the-in-repo-worktree-base" "hooks/lib/repo-ignore/managed-block.js"
BLOCK_LINES="$(node -e 'process.stdout.write(require(process.argv[1]).BLOCK_LINES.join("\n"))' "$MANAGED_BLOCK" 2>/dev/null || true)"
if [[ -n "$BLOCK_LINES" ]]; then pass "block-lines-read"; else fail "block-lines-read" "NOT YET IMPLEMENTED: no BLOCK_LINES from $MANAGED_BLOCK"; fi
assert_eq "$(printf '%s\n' "$BLOCK_LINES" | head -n 1)" "$BEGIN_MARK"
assert_eq "$(printf '%s\n' "$BLOCK_LINES" | tail -n 1)" "$END_MARK"
assert_eq "$(count_exact "$BLOCK_LINES" "$NEW_LINE")" "1"
if printf '%s\n' "$BLOCK_LINES" | grep -q '^# \.claude/worktrees/ (in-repo worktree base'; then
  pass "comment-line"
else
  fail "comment-line" "no '# .claude/worktrees/ (in-repo worktree base...' line: $BLOCK_LINES"
fi
assert_eq "$(count_exact "$BLOCK_LINES" ".codegraph/")" "1"
assert_eq "$(count_exact "$BLOCK_LINES" "WORKTREE_NOTES.md")" "1"
case_end

# install_sh <xdg> [path] — one sh installer run with HOME and XDG_CONFIG_HOME pinned to fixture dirs.
install_sh() {
  HOME="$TMP_ROOT/home" XDG_CONFIG_HOME="$1" PATH="${2:-$PATH}" bash "$SH_INSTALLER" >"$TMP_ROOT/inst-out" 2>&1
}
mkdir -p "$TMP_ROOT/home"

case_begin "sh-installer-twice-keeps-one-block" "install/linux/global-gitignore.sh"
XDG="$TMP_ROOT/xdg-fresh"
IGNORE="$XDG/git/ignore"
mkdir -p "$XDG/git"
if install_sh "$XDG"; then pass "fresh/first-run-rc-0"; else fail "fresh/first-run-rc-0" "$(cat "$TMP_ROOT/inst-out")"; fi
FIRST="$(cat "$IGNORE" 2>/dev/null || true)"
if install_sh "$XDG"; then pass "fresh/second-run-rc-0"; else fail "fresh/second-run-rc-0" "$(cat "$TMP_ROOT/inst-out")"; fi
SECOND="$(cat "$IGNORE" 2>/dev/null || true)"
assert_eq "$(count_exact "$SECOND" "$BEGIN_MARK")" "1"
assert_eq "$(count_exact "$SECOND" "$END_MARK")" "1"
assert_eq "$(count_exact "$SECOND" "$NEW_LINE")" "1"
if [[ "$FIRST" == "$SECOND" ]]; then pass "fresh/second-run-unchanged"; else fail "fresh/second-run-unchanged" "first=[$FIRST] second=[$SECOND]"; fi
case_end

case_begin "sh-installer-twice-keeps-user-lines" "install/linux/global-gitignore.sh"
XDG="$TMP_ROOT/xdg-user"
IGNORE="$XDG/git/ignore"
mkdir -p "$XDG/git"
printf '%s\n' "user-before" "$BEGIN_MARK" "stale-line" "$END_MARK" "user-after" >"$IGNORE"
install_sh "$XDG" || fail "user/first-run-rc-0" "$(cat "$TMP_ROOT/inst-out")"
FIRST="$(cat "$IGNORE")"
install_sh "$XDG" || fail "user/second-run-rc-0" "$(cat "$TMP_ROOT/inst-out")"
SECOND="$(cat "$IGNORE")"
assert_eq "$(count_exact "$SECOND" "$NEW_LINE")" "1"
assert_eq "$(count_exact "$SECOND" "stale-line")" "0"
assert_eq "$(count_exact "$SECOND" "user-before")" "1"
assert_eq "$(count_exact "$SECOND" "user-after")" "1"
if [[ "$FIRST" == "$SECOND" ]]; then pass "user/second-run-unchanged"; else fail "user/second-run-unchanged" "first=[$FIRST] second=[$SECOND]"; fi
case_end

# PATH without any directory that holds a node executable.
NO_NODE_PATH=""
IFS=: read -r -a PATH_DIRS <<<"$PATH"
for d in "${PATH_DIRS[@]}"; do
  [[ -z "$d" || -e "$d/node" || -e "$d/node.exe" ]] && continue
  NO_NODE_PATH="${NO_NODE_PATH:+$NO_NODE_PATH:}$d"
done

case_begin "sh-installer-without-node-warns-and-skips" "install/linux/global-gitignore.sh"
if PATH="$NO_NODE_PATH" command -v node >/dev/null 2>&1; then
  skip "no-node/path (could not build a PATH without node)"
else
  XDG="$TMP_ROOT/xdg-nonode"
  mkdir -p "$XDG/git"
  if install_sh "$XDG" "$NO_NODE_PATH"; then pass "no-node/rc-0"; else fail "no-node/rc-0" "$(cat "$TMP_ROOT/inst-out")"; fi
  if grep -qi 'warn' "$TMP_ROOT/inst-out"; then pass "no-node/warns"; else fail "no-node/warns" "no warning: $(cat "$TMP_ROOT/inst-out")"; fi
  if [[ -e "$XDG/git/ignore" ]]; then fail "no-node/skipped" "the global layer was applied without node"; else pass "no-node/skipped"; fi
fi
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
if [[ "$FAIL" -gt 0 ]]; then exit 1; fi
exit 0
