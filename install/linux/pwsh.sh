#!/bin/bash
# pwsh.sh - Install PowerShell (pwsh) and Pester 5

# Color fallback (no dotfiles dependency — standalone-safe pattern from claude-code.sh)
if [ -z "${C_RESET+x}" ]; then
    if [ -t 1 ]; then
        C_GREEN='\033[0;32m'; C_YELLOW='\033[0;33m'; C_GRAY='\033[0;90m'; C_RESET='\033[0m'
    else
        C_GREEN=''; C_YELLOW=''; C_GRAY=''; C_RESET=''
    fi
fi

_install_pester() {
    if pwsh -NoProfile -Command 'if (Get-Module -ListAvailable Pester | Where-Object { $_.Version -ge "5.0" }) { exit 0 } else { exit 1 }' 2>/dev/null; then
        printf "${C_GRAY}Pester 5 is already installed.${C_RESET}\n"
        return 0
    fi
    echo "Installing Pester 5..."
    if pwsh -NoProfile -Command 'Install-Module Pester -Force -Scope CurrentUser -SkipPublisherCheck'; then
        printf "${C_GREEN}Pester 5 installed.${C_RESET}\n"
    else
        printf "${C_YELLOW}Pester installation failed. Run manually: pwsh -Command 'Install-Module Pester -Scope CurrentUser'${C_RESET}\n" >&2
    fi
}

# _run_install_logged <cmd...> — runs the package manager, showing its output and teeing it to a log.
# On failure prints the log's tail and path to stderr and keeps the log; on success removes it.
# Falls back to a plain run (no log) when mktemp fails.
_run_install_logged() {
    local log rc
    # No suffix after the Xs: BSD mktemp (macOS) only substitutes trailing ones.
    if ! log="$(mktemp "${TMPDIR:-/tmp}/pwsh-install.XXXXXX" 2>/dev/null)"; then
        "$@"
        return
    fi
    # Both branches read PIPESTATUS so the rc is the package manager's, with or without pipefail/set -e.
    if "$@" 2>&1 | tee "$log"; then rc="${PIPESTATUS[0]}"; else rc="${PIPESTATUS[0]}"; fi
    if [[ "$rc" -eq 0 ]]; then
        rm -f "$log"
        return 0
    fi
    printf "${C_YELLOW}Last 40 lines of the install output (full log kept at %s):${C_RESET}\n" "$log" >&2
    tail -n 40 "$log" >&2
    return "$rc"
}

if command -v pwsh &>/dev/null; then
    printf "${C_GRAY}pwsh is already installed: $(pwsh --version)${C_RESET}\n"
    _install_pester
    exit 0
fi

echo "Installing pwsh..."
case "$(uname -s)" in
    Darwin)
        if ! _run_install_logged brew install powershell; then
            if command -v pwsh &>/dev/null; then
                printf "${C_GRAY}pwsh already present (installer returned non-zero).${C_RESET}\n"
            else
                printf "${C_YELLOW}pwsh installation failed. Run 'brew install powershell' manually and check its output: https://learn.microsoft.com/en-us/powershell/scripting/install/installing-powershell-on-macos${C_RESET}\n" >&2
                printf "${C_YELLOW}Then re-run install.sh.${C_RESET}\n" >&2
                exit 1
            fi
        fi
        ;;
    *)
        if ! _run_install_logged sudo apt-get install -y powershell; then
            if command -v pwsh &>/dev/null; then
                printf "${C_GRAY}pwsh already present (installer returned non-zero).${C_RESET}\n"
            else
                printf "${C_YELLOW}pwsh installation failed. Add the Microsoft repository first, then run 'sudo apt-get install -y powershell' manually: https://learn.microsoft.com/en-us/powershell/scripting/install/install-ubuntu${C_RESET}\n" >&2
                printf "${C_YELLOW}Then re-run install.sh.${C_RESET}\n" >&2
                exit 1
            fi
        fi
        ;;
esac

printf "${C_GREEN}pwsh installed: $(pwsh --version)${C_RESET}\n"
_install_pester
