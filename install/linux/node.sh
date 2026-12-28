#!/bin/bash
# node.sh - Install Node.js LTS through nvm when npm is not available; otherwise change nothing.
# Called by install.sh, by external installers, or on its own; the path and exit codes are a contract.
# Runs as a child process: the caller must source nvm.sh again, if it exists, before it uses npm.
# Exit 0 does not imply nvm.sh exists: npm may come from another package manager.

# Color fallback (standalone-safe, same pattern as jq.sh)
if [ -z "${C_RESET+x}" ]; then
    if [ -t 1 ]; then
        C_GREEN='\033[0;32m'; C_YELLOW='\033[0;33m'; C_GRAY='\033[0;90m'; C_RESET='\033[0m'
    else
        C_GREEN=''; C_YELLOW=''; C_GRAY=''; C_RESET=''
    fi
fi

NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ -s "$NVM_DIR/nvm.sh" ]; then
    . "$NVM_DIR/nvm.sh"
fi

if command -v npm >/dev/null 2>&1; then
    printf "${C_GRAY}npm is already available: %s${C_RESET}\n" "$(command -v npm)"
    exit 0
fi

NODE_MANUAL_CMD="nvm install --lts && nvm alias default 'lts/*'"

if [ ! -s "$NVM_DIR/nvm.sh" ]; then
    printf "${C_YELLOW}nvm not found at %s; Node.js was not installed. Install nvm first, then run: %s${C_RESET}\n" "$NVM_DIR" "$NODE_MANUAL_CMD" >&2
    exit 1
fi

echo "Installing Node.js LTS..."
if ! nvm install --lts </dev/null || ! nvm alias default 'lts/*'; then
    printf "${C_YELLOW}Node.js LTS installation failed. Run: %s${C_RESET}\n" "$NODE_MANUAL_CMD" >&2
    exit 1
fi

printf "${C_GREEN}Node.js LTS installed: %s${C_RESET}\n" "$(node --version)"
