# tests/hooks/fix-1133-1148-approval-gate/00-setup.sh — sourced by ../fix-1133-1148-approval-gate.sh.
# Needs TMPDIR_BASE.

# Keep HOME and git's global config in temp so no hook or bin writes the global git ignore (#2662).
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/git-global-redirect.sh"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/home-userprofile-pin.sh"
redirect_git_global "$TMPDIR_BASE/git-global"
mkdir -p "$TMPDIR_BASE/home"
pin_home_and_userprofile "$TMPDIR_BASE/home"

# setup_repo : create a throwaway git repo with one commit; echoes its path.
# Used by the #1148 docs-evidence ordering case (group 07).
setup_repo() {
  local repo="$TMPDIR_BASE/repo-$RANDOM"
  mkdir -p "$repo"
  git -C "$repo" init -q
  git -C "$repo" config core.hooksPath /dev/null
  git -C "$repo" config user.email "test@example.com"
  git -C "$repo" config user.name "Test"
  echo "init" > "$repo/README.md"
  git -C "$repo" add README.md
  git -C "$repo" commit -q --no-verify -m "initial"
  echo "$repo"
}
