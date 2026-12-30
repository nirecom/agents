#!/bin/bash
# session-env.sh - Persist AGENTS_MAIN_ROOT and a stable node folder in PATH for desktop and login sessions (#3380)
# Usage: ./session-env.sh [--home <dir>] [--login-shell <path>]   (defaults: $HOME, the registered login shell)
# The values live only in <home>/.config/environment.d/99-zz-agents.conf, which systemd reads itself. The name sorts
# after 99-environment.conf (/etc/environment on Ubuntu), which would replace PATH. A marked block in the login
# files of sh, dash, bash, ksh and zsh reads the same file; a re-run replaces values there, never the block.
# nvm has no version-independent folder, so <home>/.agents/node/bin links to its default.
# Everything is resolved before the first write. macOS: nothing is persisted. Windows: install/win/session-env.ps1.

set -euo pipefail

SCRIPT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=install/linux/lib/stable-node.sh
. "$SCRIPT_ROOT/install/linux/lib/stable-node.sh"
# shellcheck source=bin/lib/main-worktree.sh
. "$SCRIPT_ROOT/bin/lib/main-worktree.sh"

usage() { echo "Usage: $0 [--home <dir>] [--login-shell <path>]" >&2; exit 2; }
die() { echo "session-env: $*" >&2; exit 1; }

HOME_DIR=""
LOGIN_SHELL=""
while [[ $# -gt 0 ]]; do
    [[ $# -ge 2 && -n "$2" ]] || usage
    case "$1" in
        --home) HOME_DIR="$2" ;;
        --login-shell) LOGIN_SHELL="$2" ;;
        *) usage ;;
    esac
    shift 2
done
HOME_DIR="${HOME_DIR:-${HOME:?HOME is not set}}"

if [[ "$(uname -s)" == "Darwin" ]]; then
    echo "macOS: the session environment is not persisted; sessions started from a terminal get it from the shell profile."
    exit 0
fi

if [[ -z "$LOGIN_SHELL" ]]; then
    LOGIN_SHELL="$(getent passwd "$(id -un)" 2>/dev/null | cut -d: -f7 || true)"
    LOGIN_SHELL="${LOGIN_SHELL:-${SHELL:-}}"
fi

MAIN_CHECKOUT="$(main_worktree_of "$SCRIPT_ROOT")" || die "cannot find the main checkout of $SCRIPT_ROOT; nothing was changed."

NVM_ROOT="${NVM_DIR:-$HOME_DIR/.nvm}"
NODE=""
if [[ -z "${FNM_DIR:-}" ]] || under_dir "$(command -v node || true)" "$NVM_ROOT"; then
    NODE="$(nvm_default_node "$NVM_ROOT")"
fi
NODE="$(stable_node "$NODE")" || die "no usable node; nothing was changed."
NODE_DIR="$(dirname "$NODE")"
NODE_LINK=""
if under_dir "$NODE" "$NVM_ROOT"; then
    NODE_LINK="$HOME_DIR/.agents/node/bin"
    if [[ -e "$NODE_LINK" && ! -L "$NODE_LINK" ]]; then die "$NODE_LINK exists and is not a symlink; nothing was changed."; fi
fi
PATH_DIR="${NODE_LINK:-$NODE_DIR}"

# sh and systemd read the value file by different escape rules, so a value needing an escape is refused.
for value in "$MAIN_CHECKOUT" "$PATH_DIR"; do
    if [[ "$value" == *[\"\\\$\`[:cntrl:]]* ]]; then die "'$value' holds a character the value file cannot store; nothing was changed."; fi
done
if [[ "$PATH_DIR" != /* || "$PATH_DIR" == *:* ]]; then die "'$PATH_DIR' cannot be a PATH entry; nothing was changed."; fi

if [[ -n "$NODE_LINK" ]]; then
    mkdir -p "$(dirname "$NODE_LINK")"
    ln -sfn "$NODE_DIR" "$NODE_LINK"
fi
CONF="$HOME_DIR/.config/environment.d/99-zz-agents.conf"
mkdir -p "$(dirname "$CONF")"
# shellcheck disable=SC2016
printf 'AGENTS_MAIN_ROOT="%s"\nPATH="$PATH:%s"\n' "$MAIN_CHECKOUT" "$PATH_DIR" >"$CONF"
echo "Recorded: $CONF"

MARKER="# --- BEGIN agents session environment ---"
# add_block <file> — appends the block once; it puts back a root already set and a PATH already holding the folder.
add_block() {
    if grep -qF "$MARKER" "$1" 2>/dev/null; then return 0; fi
    printf '\n%s\n' "$MARKER" >>"$1"
    cat >>"$1" <<'EOF'
if [ -r "$HOME/.config/environment.d/99-zz-agents.conf" ]; then
    _agents_root="${AGENTS_MAIN_ROOT:-}"
    _agents_path="$PATH"
    set -a
    . "$HOME/.config/environment.d/99-zz-agents.conf"
    set +a
    [ -z "$_agents_root" ] || export AGENTS_MAIN_ROOT="$_agents_root"
    case ":$_agents_path:" in
        *":${PATH#"$_agents_path:"}:"*) PATH="$_agents_path" ;;
    esac
    unset _agents_root _agents_path
fi
# --- END agents session environment ---
EOF
    echo "Added the session environment block to $1"
}

case "${LOGIN_SHELL##*/}" in
    sh | dash | ksh) add_block "$HOME_DIR/.profile" ;;
    bash)
        add_block "$HOME_DIR/.profile"
        # bash skips ~/.profile when one of these exists; creating one would hide it.
        for name in .bash_profile .bash_login; do
            if [[ -f "$HOME_DIR/$name" ]]; then add_block "$HOME_DIR/$name"; fi
        done
        ;;
    zsh)
        add_block "$HOME_DIR/.profile"
        add_block "$HOME_DIR/.zprofile"
        ;;
    *)
        cat >&2 <<EOF
WARNING: login shell '${LOGIN_SHELL:-unknown}' is not supported: a desktop that systemd does not manage will not get these values.
Set them in that shell's login configuration:
  AGENTS_MAIN_ROOT = $MAIN_CHECKOUT
  add to PATH      = $PATH_DIR
EOF
        ;;
esac
