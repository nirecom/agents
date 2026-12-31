#!/bin/bash
# Agents framework installer for Linux/macOS
# Usage: ./install.sh

set -euo pipefail

# Colors (only when stdout is a terminal)
if [ -t 1 ]; then
    C_CYAN='\033[0;36m'; C_GREEN='\033[0;32m'; C_YELLOW='\033[0;33m'
    C_GRAY='\033[0;90m'; C_BOLD='\033[1m'; C_RESET='\033[0m'
else
    C_CYAN=''; C_GREEN=''; C_YELLOW=''; C_GRAY=''; C_BOLD=''; C_RESET=''
fi
export C_CYAN C_GREEN C_YELLOW C_GRAY C_BOLD C_RESET
export HOMEBREW_NO_INTERACTIVE=1

_uname_s="$(uname -s)"
if [[ "$_uname_s" == MINGW* || "$_uname_s" == MSYS* || "$_uname_s" == CYGWIN* ]]; then
    printf "${C_YELLOW}Windows shell environment detected (%s). Use install.ps1 instead.${C_RESET}\n" "$_uname_s"
    exit 1
fi
unset _uname_s

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

FAILED_STEPS=()
LAST_STEP_RC=0
# run_step <name> <path> — runs an optional step; a failure is recorded, not fatal, so later steps still run.
run_step() {
    local name="$1" path="$2" rc=0
    echo ""
    printf -- "${C_BOLD}--- %s ---${C_RESET}\n" "$name"
    "$path" || rc=$?
    LAST_STEP_RC=$rc
    if [ "$rc" -ne 0 ]; then
        printf "${C_YELLOW}%s failed (exit code: %s).${C_RESET}\n" "$name" "$rc" >&2
        FAILED_STEPS+=("$name")
    fi
}

_default_bin=""
# Runs the step once more against the default Node; the installer's own PATH is restored after.
run_step_on_default() {
    [ -n "$_default_bin" ] || return 0
    PATH="$_default_bin:$PATH" run_step "$1 (default Node)" "$2"
}

# nvm is not errexit/nounset-clean, and a fake or partial nvm.sh may define no function.
_nvm_query() {
    [ "$(type -t nvm)" = "function" ] || return 0
    ( set +euo pipefail; nvm "$@" 2>/dev/null ) || true
}

NIGHTLY_STATUS="not run (install.sh stopped before this step)"
SUMMARY_PRINTED=false
# A required step failing under set -e skips the final report; the nightly status must still be shown.
_report_nightly_on_early_exit() {
    if [ "$SUMMARY_PRINTED" != "true" ]; then
        echo ""
        echo "Nightly jobs schedule: $NIGHTLY_STATUS"
    fi
}
trap '_report_nightly_on_early_exit' EXIT

printf "${C_CYAN}=== agents installer ===${C_RESET}\n"

echo ""
printf -- "${C_BOLD}--- Checking Node.js (nvm) ---${C_RESET}\n"
NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ ! -s "$NVM_DIR/nvm.sh" ]; then
    printf "${C_YELLOW}nvm not found. Installing nvm...${C_RESET}\n"
    curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.4/install.sh | bash -s -- --skip-shell
    echo ""
    echo "Restart your terminal and re-run install.sh."
    exit 1
fi
# nvm.sh can return non-zero (e.g. default points to a missing version); the npm checks decide instead.
. "$NVM_DIR/nvm.sh" || true
if ! type npm >/dev/null 2>&1; then
    "$SCRIPT_CHECKOUT_ROOT/install/linux/node.sh"
    . "$NVM_DIR/nvm.sh" || true
fi
if ! type npm >/dev/null 2>&1; then
    printf "${C_YELLOW}Error: nvm is installed but npm not found. Run: nvm install --lts${C_RESET}\n" >&2
    exit 1
fi

# Wait for Claude Code once; the children's wait helper answers from WAIT_CC_RESULT.
unset WAIT_CC_RESULT
echo ""
printf -- "${C_BOLD}--- Waiting for Claude Code to exit ---${C_RESET}\n"
if bash "${SCRIPT_CHECKOUT_ROOT}/install/lib/wait-cc-exit.sh"; then WAIT_CC_RESULT=clear; else WAIT_CC_RESULT=timeout; fi
export WAIT_CC_RESULT

echo ""
printf -- "${C_BOLD}--- Creating symlinks ---${C_RESET}\n"
"$SCRIPT_CHECKOUT_ROOT/install/linux/dotfileslink.sh"

echo ""
printf -- "${C_BOLD}--- Updating npm ---${C_RESET}\n"
_default_before="$(_nvm_query version default)"
"$SCRIPT_CHECKOUT_ROOT/install/linux/npm.sh"
_default_after="$(_nvm_query version default)"

if [[ -n "$_default_before" && -n "$_default_after" && "$_default_after" != "N/A" && "$_default_after" != "$_default_before" ]]; then
    # Not a subshell: the PATH change must stay in this process for the later steps.
    set +euo pipefail
    nvm use default >/dev/null 2>&1
    _use_rc=$?
    set -euo pipefail
    if [ "$_use_rc" -eq 0 ]; then
        printf "install.sh: Node raised from %s to %s; the following steps use %s.\n" "$_default_before" "$_default_after" "$_default_after"
    else
        printf "${C_YELLOW}install.sh: nvm use default failed (exit code: %s); the following steps keep the current Node.${C_RESET}\n" "$_use_rc" >&2
    fi
fi

_current_node="$(_nvm_query current)"
if [[ -n "$_current_node" && -n "$_default_after" && "$_default_after" != "N/A" && "$_current_node" != "$_default_after" ]]; then
    _default_node="$(_nvm_query which default)"
    if [[ -n "$_default_node" && -x "$_default_node" ]]; then
        _default_bin="$(dirname "$_default_node")"
    else
        printf "${C_YELLOW}install.sh: the default Node (%s) could not be resolved; Codex and CodeGraph are installed only for the current Node (%s).${C_RESET}\n" "$_default_after" "$_current_node" >&2
    fi
fi

run_step "Recording the session environment" "$SCRIPT_CHECKOUT_ROOT/install/linux/session-env.sh"

echo ""
printf -- "${C_BOLD}--- Installing Claude Code ---${C_RESET}\n"
"$SCRIPT_CHECKOUT_ROOT/install/linux/claude-code.sh"
export PATH="$HOME/.local/bin:$PATH"

run_step "Installing Codex" "$SCRIPT_CHECKOUT_ROOT/install/linux/codex.sh"
run_step_on_default "Installing Codex" "$SCRIPT_CHECKOUT_ROOT/install/linux/codex.sh"

# --- BEGIN session-sync gate ---
# One-time idempotent bootstrap (git init, .gitattributes/.gitignore write, remote
# add/set-url) — runs unconditionally whenever Claude Code is present, independent of
# the SESSION_SYNC toggle, which gates only *automatic* sync (see profile-snippet.sh).
# Manual `session-sync push/pull/status/reset` depends on this bootstrap having run.
if ! type claude >/dev/null 2>&1; then
    echo ""
    printf -- "${C_BOLD}--- Initializing Claude Code session sync ---${C_RESET}\n"
    printf "${C_YELLOW}Claude Code not found. Session sync skipped.${C_RESET}\n"
else
    run_step "Initializing Claude Code session sync" "$SCRIPT_CHECKOUT_ROOT/install/linux/session-sync-init.sh"
fi
# --- END session-sync gate ---

echo ""
printf -- "${C_BOLD}--- Initializing plan sync ---${C_RESET}\n"
# An empty PLAN_SYNC_REMOTE_URL is a no-op inside the CLI; a failure never stops install.
if ! type node >/dev/null 2>&1; then
    printf "${C_YELLOW}node not found. Plan sync skipped.${C_RESET}\n"
elif ! node "$SCRIPT_CHECKOUT_ROOT/bin/plan-sync-init"; then
    printf "${C_YELLOW}Plan sync init failed; re-run bin/plan-sync-init later.${C_RESET}\n"
fi

echo ""
printf -- "${C_BOLD}--- Adding profile sourcing ---${C_RESET}\n"
case "${SHELL##*/}" in
    zsh)  _rc_file="${HOME}/.zshrc" ;;
    bash) _rc_file="${HOME}/.bashrc" ;;
    *)    _rc_file="${HOME}/.profile" ;;
esac
_snippet_path="$SCRIPT_CHECKOUT_ROOT/profile-snippet.sh"
_marker="# --- BEGIN agents profile sourcing ---"
_need_restart=false
if ! grep -qF "$_marker" "$_rc_file" 2>/dev/null; then
    printf '\n%s\n. "%s"\n# --- END agents profile sourcing ---\n' \
        "$_marker" "$_snippet_path" >> "$_rc_file"
    printf "${C_GREEN}Added profile sourcing to $_rc_file${C_RESET}\n"
    _need_restart=true
else
    perl -i -pe "s|^\\. \\\".*profile-snippet\\.sh\\\"|. \\\"$_snippet_path\\\"|" "$_rc_file"
    printf "${C_GRAY}Profile sourcing already present in $_rc_file (path updated if needed)${C_RESET}\n"
fi
_rc_file_msg="$_rc_file"
unset _rc_file _snippet_path _marker

run_step "Configuring VS Code settings (GitHub Copilot / Claude Code)" "$SCRIPT_CHECKOUT_ROOT/install/linux/vscode-settings.sh"

run_step "Setting up global gitignore (WORKTREE_NOTES.md)" "$SCRIPT_CHECKOUT_ROOT/install/linux/global-gitignore.sh"

run_step "Installing gh (GitHub CLI)" "$SCRIPT_CHECKOUT_ROOT/install/linux/gh.sh"

run_step "Installing glab (GitLab CLI) [GITLAB=on to enable]" "$SCRIPT_CHECKOUT_ROOT/install/linux/glab.sh"

run_step "Installing jq" "$SCRIPT_CHECKOUT_ROOT/install/linux/jq.sh"

run_step "Installing bash" "$SCRIPT_CHECKOUT_ROOT/install/linux/bash.sh"

run_step "Installing shellcheck" "$SCRIPT_CHECKOUT_ROOT/install/linux/shellcheck.sh"

run_step "Installing pwsh (PowerShell) and Pester" "$SCRIPT_CHECKOUT_ROOT/install/linux/pwsh.sh"

run_step "Configuring CodeGraph" "$SCRIPT_CHECKOUT_ROOT/install/linux/codegraph.sh"
run_step_on_default "Configuring CodeGraph" "$SCRIPT_CHECKOUT_ROOT/install/linux/codegraph.sh"

run_step "Configuring RTK" "$SCRIPT_CHECKOUT_ROOT/install/linux/rtk.sh"

# AUDIT_TEST_DEBT_SCHEDULE (default on) registers the nightly jobs job (test debt audit, QCD-KPI measurement); off removes it.
# The single nightly job registers the default Node, not a temporarily active one.
if [ -n "$_default_bin" ]; then PATH="$_default_bin:$PATH"; fi
run_step "Nightly jobs schedule (test debt audit, QCD-KPI)" "$SCRIPT_CHECKOUT_ROOT/install/linux/audit-test-debt.sh"
if [ "$LAST_STEP_RC" -eq 0 ]; then
    NIGHTLY_STATUS="ran"
else
    NIGHTLY_STATUS="failed (see the list below)"
fi

SUMMARY_PRINTED=true
echo ""
echo "Nightly jobs schedule: $NIGHTLY_STATUS"
echo ""
if [ "${#FAILED_STEPS[@]}" -gt 0 ]; then
    printf "${C_YELLOW}=== Failed (%s step(s)) ===${C_RESET}\n" "${#FAILED_STEPS[@]}"
    for _step in "${FAILED_STEPS[@]}"; do
        printf "${C_YELLOW}  - %s${C_RESET}\n" "$_step"
    done
    printf "${C_YELLOW}Fix the cause and re-run install.sh; every step is idempotent.${C_RESET}\n"
else
    printf "${C_GREEN}=== Done ===${C_RESET}\n"
fi
# Shown on a failed run too: the re-run finds the marker already present and would never print it.
if [ "$_need_restart" = "true" ]; then
    echo "Restart your shell or run: source $_rc_file_msg"
fi
if [ "${#FAILED_STEPS[@]}" -gt 0 ]; then
    exit 1
fi
