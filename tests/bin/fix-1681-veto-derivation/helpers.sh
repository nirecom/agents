# tests/bin/fix-1681-veto-derivation/helpers.sh — sourced by ../fix-1681-veto-derivation.sh.
# Needs SCRIPT_CHECKOUT_ROOT and TMPDIR_BASE.

# session-start.js writes the global git ignore: keep HOME and git's global config in temp (#2662).
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/git-global-redirect.sh"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/home-userprofile-pin.sh"
redirect_git_global "$TMPDIR_BASE/git-global"
mkdir -p "$TMPDIR_BASE/home"
pin_home_and_userprofile "$TMPDIR_BASE/home"

to_node_path() { echo "$1" | sed 's|^/\([a-zA-Z]\)/|\1:/|'; }

setup_repo() {
    local repo="$TMPDIR_BASE/repo-$RANDOM-$$"
    mkdir -p "$repo"
    git -C "$repo" init -q
    git -C "$repo" config user.email "test@example.com"
    git -C "$repo" config user.name "Test"
    git -C "$repo" config core.hooksPath ""
    echo "init" > "$repo/README.md"
    git -C "$repo" add README.md
    git -C "$repo" commit -q -m "initial" --no-verify
    echo "$repo"
}
