#!/bin/bash
# codex.sh - Install Codex CLI via npm

if [ -z "${C_RESET+x}" ]; then
    if [ -t 1 ]; then
        C_GREEN='\033[0;32m'; C_YELLOW='\033[0;33m'; C_GRAY='\033[0;90m'; C_RESET='\033[0m'
    else
        C_GREEN=''; C_YELLOW=''; C_GRAY=''; C_RESET=''
    fi
fi

NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
. "$NVM_DIR/nvm.sh"

# True when the codex on PATH lives in another nvm Node version than the node on PATH.
_codex_in_other_nvm_version() {
    local codex_path node_path codex_dir node_dir versions_dir
    codex_path="$(command -v codex 2>/dev/null)" || return 1
    node_path="$(command -v node 2>/dev/null)" || return 1
    codex_dir="$(cd -P "$(dirname "$codex_path")" 2>/dev/null && pwd -P)" || return 1
    node_dir="$(cd -P "$(dirname "$node_path")" 2>/dev/null && pwd -P)" || return 1
    versions_dir="$(cd -P "$NVM_DIR/versions/node" 2>/dev/null && pwd -P)" || return 1
    case "$codex_dir/" in
        "$versions_dir"/*) ;;
        *) return 1 ;;
    esac
    [ "$codex_dir" != "$node_dir" ]
}

if type codex >/dev/null 2>&1 && ! _codex_in_other_nvm_version; then
    printf "${C_GRAY}Codex is already installed.${C_RESET}\n"
    if ! bash "$(dirname "${BASH_SOURCE[0]}")/../lib/wait-cc-exit.sh"; then
        printf "Claude Code still running — skipping update.\n" >&2
        exit 0
    fi
    codex update || printf "${C_YELLOW}codex update failed (exit code: %s); retry manually: codex update${C_RESET}\n" "$?" >&2
    exit 0
fi

if command -v codex >/dev/null 2>&1; then
    printf "${C_GRAY}Codex found in another Node version (%s); installing it for the current Node.${C_RESET}\n" "$(command -v codex)"
fi
echo "Installing Codex..."
if npm install -g @openai/codex; then
    printf "${C_GREEN}Codex installed.${C_RESET}\n"
else
    printf "${C_YELLOW}Codex installation failed (exit code: %s). Re-run to retry.${C_RESET}\n" "$?" >&2
fi
exit 0
