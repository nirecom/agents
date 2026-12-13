#!/usr/bin/env bash
# tests/install/fix-3272-node-path-after-raise.sh — installer steps after a Node raise use the new Node (#3272).
# Tests: install.sh, install/linux/codex.sh
# Tags: TL2, installer, nvm, node-raise, codex, scope:issue-specific, pwsh-not-required
# TL3 gap (what this test does NOT catch):
# - real nvm (`nvm use` / `nvm which` under `set -euo pipefail`, a child re-sourcing nvm.sh keeping the
#   prepended bin), real npm global installs, and the network.
# - a symlinked NVM_DIR where no symlink can be made (Windows without the symlink privilege): that case SKIPs.
# Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
# via bin/check-verification-gate.sh category: installer.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
. "$SCRIPT_CHECKOUT_ROOT/tests/install/feature-2007-install-sh-step-aggregation/_lib.sh"
. "$SCRIPT_CHECKOUT_ROOT/tests/install/fix-3272-node-path-after-raise/_lib.sh"

log_has() { if grep -qF -- "$2" "$1" 2>/dev/null; then echo yes; else echo no; fi; }

# codex_sandbox <name> — the real codex.sh in a mock root, outside install.sh.
codex_sandbox() {
  local sb="$ROOT/$1"
  mkdir -p "$sb/mock/install/linux" "$sb/mock/install/lib" "$sb/rc" "$sb/nvm" "$sb/home"
  cp "$SCRIPT_CHECKOUT_ROOT/install/linux/codex.sh" "$sb/mock/install/linux/codex.sh"
  printf '#!/bin/bash\necho wait >>"%s"\nexit 0\n' "$sb/wait.log" >"$sb/mock/install/lib/wait-cc-exit.sh"
  : >"$sb/nvm/nvm.sh"
  add_node "$sb" v1
  add_node "$sb" v2
  printf '%s' "$sb"
}
# run_codex <sb> <path-prefix> [nvm-dir] — PATH is the fixture dirs plus the system dirs, so no host codex leaks in.
run_codex() {
  local sb="$1" prefix="$2" nvm_dir="${3:-$1/nvm}" rc=0
  (
    pin_home_and_userprofile "$sb/home"
    env -i PATH="$prefix:/usr/bin:/bin" HOME="$HOME" USERPROFILE="$USERPROFILE" NVM_DIR="$nvm_dir" \
      bash "$RWT" 60 bash "$sb/mock/install/linux/codex.sh"
  ) >"$sb/out" 2>&1 || rc=$?
  printf '%s' "$rc" >"$sb/rc.txt"
}

case_begin "install-sh-switches-after-default-change" "install.sh"
SB="$(nvm_sandbox raise-switch v1)"
npm_step "$SB" v2
run_install "$SB"
ck "switch: rc" 0 "$(rc_of "$SB")"
ck_steps "switch" "$SB" claude-code=v2 codex=v2 codegraph=v2 rtk=v2 audit-test-debt=v2
# npm.sh is a stub here, so only install.sh itself can print this notice.
ck_out "switch: announces the switch" "$SB" yes "Node raised from"
case_end

# The real npm.sh reports a failed `npm install -g npm@latest` by warning and exiting 0.
case_begin "npm-update-failure-still-switches" "install.sh"
SB="$(nvm_sandbox update-failed v1)"
npm_step "$SB" v2 0 "npm update failed."
run_install "$SB"
ck "npm-failed: rc" 0 "$(rc_of "$SB")"
ck_steps "npm-failed" "$SB" claude-code=v2 codex=v2 codegraph=v2 rtk=v2 audit-test-debt=v2
case_end

# npm.sh is not a run_step: a non-zero exit stops the installer under set -e.
case_begin "npm-step-abort-stops-installer" "install.sh"
SB="$(nvm_sandbox npm-abort v1)"
npm_step "$SB" v2 1
run_install "$SB"
ck "npm-abort: rc" 1 "$(rc_of "$SB")"
for s in claude-code codex codegraph rtk audit-test-debt; do
  ck "npm-abort: $s does not run" no "$(called "$SB" "$s")"
done
ck "npm-abort: nightly status is reported" yes "$(says "$SB" "Nightly jobs schedule: not run")"
case_end

case_begin "default-not-available-leaves-path" "install.sh"
SB="$(nvm_sandbox default-na v1)"
npm_step "$SB" "N/A"
run_install "$SB"
ck "default-na: rc" 0 "$(rc_of "$SB")"
ck_steps "default-na" "$SB" claude-code=v1 codex=v1 codegraph=v1 rtk=v1 audit-test-debt=v1
ck_out "default-na: no switch notice" "$SB" no "Node raised from"
case_end

case_begin "nvm-use-default-failure-warns" "install.sh"
SB="$(nvm_sandbox use-fails v1)"
: >"$SB/nvm/use-fails"
npm_step "$SB" v2
run_install "$SB"
ck "use-fails: rc" 0 "$(rc_of "$SB")"
ck_steps "use-fails" "$SB" claude-code=v1 "codex=v1 v2" "codegraph=v1 v2" audit-test-debt=v2
ck "use-fails: warns about nvm use" yes "$(says "$SB" "nvm use")"
ck_out "use-fails: no switch notice" "$SB" no "Node raised from"
case_end

case_begin "install-sh-keeps-active-when-default-unchanged" "install.sh"
SB="$(nvm_sandbox keep-active v2)"
run_install "$SB"
ck "keep-active: rc" 0 "$(rc_of "$SB")"
ck_steps "keep-active" "$SB" claude-code=v1 rtk=v1 "codex=v1 v2" "codegraph=v1 v2" audit-test-debt=v2
ck_out "keep-active: no switch notice" "$SB" no "Node raised from"
case_end

# A failure of the extra run is aggregated like any step, and PATH is still restored after it.
case_begin "default-node-run-failure-is-reported" "install.sh"
SB="$(nvm_sandbox default-run-fails v2)"
printf '#!/bin/bash\nnode --version >>"%s"\n[ "$(node --version)" != v2 ]\n' "$SB/calls/codegraph" \
  >"$SB/agents/install/linux/codegraph.sh"
run_install "$SB"
ck "default-run-fails: rc" 1 "$(rc_of "$SB")"
ck "default-run-fails: listed as failed" yes "$(failed_list_has "$SB" "Configuring CodeGraph (default Node)")"
ck_steps "default-run-fails" "$SB" "codegraph=v1 v2" rtk=v1 audit-test-debt=v2
case_end

case_begin "same-terminal-rerun-repairs" "install.sh"
SB="$(nvm_sandbox rerun-repairs v2)"
cp "$SCRIPT_CHECKOUT_ROOT/install/linux/codex.sh" "$SCRIPT_CHECKOUT_ROOT/install/linux/codegraph.sh" "$SB/agents/install/linux/"
chmod +x "$SB/agents/install/linux/codex.sh" "$SB/agents/install/linux/codegraph.sh"
printf '#!/bin/bash\nexit 1\n' >"$SB/agents/bin/get-config-var"
: >"$SB/agents/install/codegraph-mcp.js"
add_cmd_stub "$SB" "$SB/nvm/versions/node/v1/bin" codex
add_cmd_stub "$SB" "$SB/nvm/versions/node/v1/bin" codegraph
run_install "$SB"
ck "rerun: rc" 0 "$(rc_of "$SB")"
ck "rerun: codex installed into the default Node" yes "$(has_file "$SB/nvm/versions/node/v2/bin/codex")"
ck "rerun: codegraph installed into the default Node" yes "$(has_file "$SB/nvm/versions/node/v2/bin/codegraph")"
case_end

case_begin "new-terminal-rerun-runs-once" "install.sh"
SB="$(nvm_sandbox new-terminal v2)"
PATH="$SB/nvm/versions/node/v2/bin:$PATH" run_install "$SB"
ck "new-terminal: rc" 0 "$(rc_of "$SB")"
ck_steps "new-terminal" "$SB" claude-code=v2 codex=v2 codegraph=v2 rtk=v2 audit-test-debt=v2
case_end

case_begin "no-nvm-function-runs-once" "install.sh"
SB="$(make_sandbox no-nvm-function)"
run_install "$SB"
ck "no-nvm: rc" 0 "$(rc_of "$SB")"
for s in claude-code codex codegraph rtk audit-test-debt; do
  ck "no-nvm: $s runs once" 1 "$(grep -c . "$SB/calls/$s" 2>/dev/null)"
done
case_end

case_begin "default-unresolvable-warns" "install.sh"
SB="$(nvm_sandbox unresolvable v2)"
: >"$SB/nvm/which-fails"
run_install "$SB"
ck "unresolvable: rc" 0 "$(rc_of "$SB")"
ck_steps "unresolvable" "$SB" claude-code=v1 codex=v1 codegraph=v1 rtk=v1 audit-test-debt=v1
ck "unresolvable: warns about the default Node" yes "$(says "$SB" "default")"
case_end

# `nvm which default` succeeds but names a node that cannot run: warn, and add no extra run.
case_begin "default-node-not-executable-warns" "install.sh"
SB="$(nvm_sandbox not-executable v3)"
mkdir -p "$SB/nvm/versions/node/v3/bin"
printf 'not a program\n' >"$SB/nvm/versions/node/v3/bin/node"
chmod 644 "$SB/nvm/versions/node/v3/bin/node"
ck "not-executable: fixture node exists but is not executable" no "$(has_file "$SB/nvm/versions/node/v3/bin/node")"
run_install "$SB"
ck "not-executable: rc" 0 "$(rc_of "$SB")"
ck_steps "not-executable" "$SB" claude-code=v1 codex=v1 codegraph=v1 rtk=v1 audit-test-debt=v1
ck "not-executable: warns about the default Node" yes "$(says "$SB" "could not be resolved")"
case_end

case_begin "codex-in-other-nvm-version-installs" "install/linux/codex.sh"
SB="$(codex_sandbox other-version)"
add_cmd_stub "$SB" "$SB/nvm/versions/node/v1/bin" codex
run_codex "$SB" "$SB/nvm/versions/node/v2/bin:$SB/nvm/versions/node/v1/bin"
ck "other-version: rc" 0 "$(rc_of "$SB")"
ck "other-version: installs with the current npm" yes "$(log_has "$SB/npm.log" "v2 install -g @openai/codex")"
ck "other-version: no codex update" no "$(log_has "$SB/cmd.log" "codex update")"
ck "other-version: no wait for Claude Code" no "$(log_has "$SB/wait.log" "wait")"
ck_out "other-version: names the codex it found" "$SB" yes "versions/node/v1/bin"
ck_out "other-version: reports success" "$SB" yes "Codex installed."
ck_out "other-version: no failure warning on success" "$SB" no "installation failed"
case_end

case_begin "codex-outside-nvm-updates" "install/linux/codex.sh"
SB="$(codex_sandbox outside-nvm)"
add_cmd_stub "$SB" "$SB/brew/bin" codex
run_codex "$SB" "$SB/nvm/versions/node/v2/bin:$SB/brew/bin"
ck "outside-nvm: rc" 0 "$(rc_of "$SB")"
ck "outside-nvm: codex update runs" yes "$(log_has "$SB/cmd.log" "codex update")"
ck "outside-nvm: no npm install" no "$(log_has "$SB/npm.log" "install")"
# Positive control for the wait record the other-version case relies on.
ck "outside-nvm: waits for Claude Code" yes "$(log_has "$SB/wait.log" "wait")"
ck_out "outside-nvm: no failure warning on success" "$SB" no "update failed"
case_end

case_begin "codex-update-failure-warns" "install/linux/codex.sh"
SB="$(codex_sandbox update-fails)"
add_cmd_stub "$SB" "$SB/nvm/versions/node/v2/bin" codex
printf '1' >"$SB/rc/codex"
run_codex "$SB" "$SB/nvm/versions/node/v2/bin"
ck "update-fails: rc" 0 "$(rc_of "$SB")"
ck "update-fails: codex update runs" yes "$(log_has "$SB/cmd.log" "codex update")"
ck_out "update-fails: warns" "$SB" yes "update failed"
ck "update-fails: no reinstall" no "$(log_has "$SB/npm.log" "install")"
case_end

case_begin "codex-install-failure-warns" "install/linux/codex.sh"
SB="$(codex_sandbox install-fails)"
add_cmd_stub "$SB" "$SB/nvm/versions/node/v1/bin" codex
printf '1' >"$SB/rc/npm-install"
run_codex "$SB" "$SB/nvm/versions/node/v2/bin:$SB/nvm/versions/node/v1/bin"
ck "install-fails: rc" 0 "$(rc_of "$SB")"
ck "install-fails: install attempted" yes "$(log_has "$SB/npm.log" "v2 install -g @openai/codex")"
ck_out "install-fails: warns" "$SB" yes "installation failed"
ck_out "install-fails: no success line" "$SB" no "Codex installed."
case_end

# NVM_DIR is a symlink while PATH holds the real dirs: only a physical-path compare sees codex in another version.
case_begin "codex-symlinked-nvm-dir-installs" "install/linux/codex.sh"
SB="$(codex_sandbox symlink-nvm)"
add_cmd_stub "$SB" "$SB/nvm/versions/node/v1/bin" codex
# Git Bash copies on `ln -s` unless MSYS asks for a native symlink; other hosts ignore MSYS.
MSYS=winsymlinks:nativestrict ln -s "$SB/nvm" "$SB/nvm-link" 2>/dev/null
if [[ ! -L "$SB/nvm-link" ]]; then
  skip "symlink-nvm: ln -s made no symlink on this host"
else
  run_codex "$SB" "$SB/nvm/versions/node/v2/bin:$SB/nvm/versions/node/v1/bin" "$SB/nvm-link"
  ck "symlink-nvm: rc" 0 "$(rc_of "$SB")"
  ck "symlink-nvm: installs with the current npm" yes "$(log_has "$SB/npm.log" "v2 install -g @openai/codex")"
  ck "symlink-nvm: no codex update" no "$(log_has "$SB/cmd.log" "codex update")"
fi
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
