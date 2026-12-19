# tests/lib/git-global-redirect.sh — move git's global config and ignore file, not HOME.
# Tests: tests/lib/git-global-redirect.sh
# Tags: test-infrastructure, fixture-isolation, shared-lib, scope:common
# For TL3 files: the real claude CLI needs HOME for its credentials (#2662).

# redirect_git_global <dir> — export GIT_CONFIG_GLOBAL and XDG_CONFIG_HOME under <dir>.
# The new config includes the real one (read only), so identity and other settings keep working;
# core.excludesFile comes last and wins. The caller removes <dir>. Fails closed with `exit 1`.
redirect_git_global() {
  local dir="${1:?redirect_git_global: want a directory}" real inc
  mkdir -p "$dir/xdg/git" || exit 1
  if command -v cygpath >/dev/null 2>&1; then dir="$(cygpath -m "$dir")" || exit 1; fi
  : > "$dir/gitconfig" || exit 1
  : > "$dir/ignore" || exit 1
  for real in "${XDG_CONFIG_HOME:-$HOME/.config}/git/config" "${GIT_CONFIG_GLOBAL:-$HOME/.gitconfig}"; do
    [ -f "$real" ] || continue
    inc="$real"
    if command -v cygpath >/dev/null 2>&1; then inc="$(cygpath -m "$real")" || exit 1; fi
    git config --file "$dir/gitconfig" --add include.path "$inc" || exit 1
  done
  git config --file "$dir/gitconfig" core.excludesFile "$dir/ignore" || exit 1
  export GIT_CONFIG_GLOBAL="$dir/gitconfig" XDG_CONFIG_HOME="$dir/xdg"
}
