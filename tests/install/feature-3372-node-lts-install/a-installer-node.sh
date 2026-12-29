#!/usr/bin/env bash
# a-installer-node.sh — install.sh on a machine with nvm but no Node (#3372).
# Tests: install.sh, install/linux/node.sh, install/linux/bash.sh
# Tags: TL2, installer, nvm, node, bash, clean-install, scope:issue-specific, pwsh-not-required
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3372-node-lts-install" ] || { echo "run through the feature-3372-node-lts-install entry" >&2; exit 1; }
set -uo pipefail
# shellcheck source=./_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
use_base_path node npm npx brew sudo apt-get

rc_failed() { if [ "$(cat "$2/rc.txt")" != 0 ]; then pass "$1: non-zero exit"; else fail "$1: non-zero exit" "rc=0"; fi; }
# npm_steps_use_lts <label> <sb> — the first npm step, then every one, ran the npm of the installed LTS.
npm_steps_use_lts() {
  local log="$2/calls/npm-users" answer="$2/$LTS_NPM npm-of-v24.0.0"
  ck "$1: the first npm step runs the LTS npm" "npm $answer" "$(head -1 "$log" 2>/dev/null)"
  ck "$1: codex and codegraph ran" "codegraph codex" "$(cut -d' ' -f1 "$log" 2>/dev/null | grep -v '^npm$' | sort -u | paste -sd' ' -)"
  ck "$1: no step ran without the LTS npm" "" "$(grep -vF -- " $answer" "$log" 2>&1)"
}

case_begin "clean-machine-installs-lts-and-continues" "install.sh"
# The shebang's shell, and the bash found on PATH.
for shell in /bin/bash bash; do
  SB="$(node_sandbox "clean-${shell##*/}-${#shell}")"
  run_installer "$SB" "$shell"
  rc_is "clean, $shell" "$SB" 0
  ck "clean, $shell: LTS installed, then made the default" "$INSTALL_THEN_ALIAS" "$(nvm_calls "$SB")"
  ck "clean, $shell: default alias on disk" "lts/*" "$(default_of "$SB")"
  npm_steps_use_lts "clean, $shell" "$SB"
  ck_out "clean, $shell: Done is printed" "$SB" yes "=== Done ==="
  # A second run finds the default and installs nothing again.
  run_installer "$SB" "$shell"
  rc_is "re-run, $shell" "$SB" 0
  ck "re-run, $shell: no second install" "$INSTALL_THEN_ALIAS" "$(nvm_calls "$SB")"
done
case_end

# The default names a version that is gone: sourcing the real nvm.sh returns 3 here too.
case_begin "stale-default-is-replaced-and-old-versions-stay" "install.sh"
SB="$(node_sandbox stale-default)"
add_version "$SB" v20.1.0
echo v18.0.0 >"$SB/nvm/default"
run_installer "$SB"
rc_is "stale default" "$SB" 0
ck "stale default: LTS installed, then made the default" "$INSTALL_THEN_ALIAS" "$(nvm_calls "$SB")"
ck "stale default: default alias on disk" "lts/*" "$(default_of "$SB")"
ck "stale default: the old version stays next to the LTS" "v20.1.0 v24.0.0" "$(versions_of "$SB")"
npm_steps_use_lts "stale default" "$SB"
case_end

case_begin "one-run-installs-both-node-and-bash" "install.sh"
SB="$(node_sandbox both "" Darwin)"
add_bash_stand_ins "$SB" 3.2.57
run_installer "$SB"
rc_is "no npm and an old bash" "$SB" 0
ck "no npm and an old bash: LTS installed" "$INSTALL_THEN_ALIAS" "$(nvm_calls "$SB")"
ck "no npm and an old bash: bash installed once" "$BREW_CALL" "$(pm_calls "$SB")"
npm_steps_use_lts "no npm and an old bash" "$SB"
ck_out "no npm and an old bash: Done is printed" "$SB" yes "=== Done ==="
case_end

case_begin "node-step-failure-stops-the-installer" "install.sh"
for f in install alias; do
  SB="$(node_sandbox "stop-$f")"
  : >"$SB/nvm/fail-$f"
  run_installer "$SB"
  rc_failed "nvm $f fails" "$SB"
  ck "nvm $f fails: the install was attempted" "nvm install --lts" "$(head -1 "$SB/nvm/calls" 2>/dev/null)"
  ck "nvm $f fails: no later step ran" "" "$(ls "$SB/calls")"
  err_names_manual "nvm $f fails" "$SB"
done
# The exit code alone stops the installer: this node.sh leaves a usable npm behind and still fails.
SB="$(node_sandbox stop-rc stub-node)"
add_version "$SB" v20.1.0
cat >"$SB/agents/install/linux/node.sh" <<'EOF'
#!/bin/bash
echo v20.1.0 >"$NVM_DIR/default"
exit 1
EOF
chmod +x "$SB/agents/install/linux/node.sh"
run_installer "$SB"
rc_failed "node.sh fails with npm usable" "$SB"
ck "node.sh fails with npm usable: node.sh was called" v20.1.0 "$(default_of "$SB")"
ck "node.sh fails with npm usable: no later step ran" "" "$(ls "$SB/calls")"
# The other way round: node.sh reports success, but no npm appears.
SB="$(node_sandbox stop-no-npm stub-node)"
run_installer "$SB"
rc_failed "node.sh succeeds without npm" "$SB"
ck "node.sh succeeds without npm: only node.sh ran" node "$(ls "$SB/calls")"
err_names_manual "node.sh succeeds without npm" "$SB"
case_end

case_begin "npm-present-does-not-call-node-step" "install.sh"
SB="$(node_sandbox present stub-node)"
printf '#!/bin/bash\necho fake-npm\n' >"$SB/shim/npm"
chmod +x "$SB/shim/npm"
run_installer "$SB"
rc_is "npm on PATH" "$SB" 0
ck "npm on PATH: node.sh is not called" no "$(called "$SB" node)"
ck "npm on PATH: no nvm install or alias" "" "$(nvm_calls "$SB")"
# npm is off PATH at the start; sourcing nvm.sh exposes the default version.
SB="$(node_sandbox default-exists stub-node)"
add_version "$SB" v20.1.0
echo v20.1.0 >"$SB/nvm/default"
run_installer "$SB"
rc_is "valid default" "$SB" 0
ck "valid default: node.sh is not called" no "$(called "$SB" node)"
ck "valid default: untouched" v20.1.0 "$(default_of "$SB")"
ck "valid default: no nvm install or alias" "" "$(nvm_calls "$SB")"
ck "valid default: installed versions untouched" v20.1.0 "$(versions_of "$SB")"
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
