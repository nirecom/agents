#!/usr/bin/env bash
# b-node-step.sh — install/linux/node.sh on its own (#3372).
# Tests: install/linux/node.sh
# Tags: TL2, installer, nvm, node, clean-install, scope:issue-specific, pwsh-not-required
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3372-node-lts-install" ] || { echo "run through the feature-3372-node-lts-install entry" >&2; exit 1; }
set -uo pipefail
# shellcheck source=./_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
use_base_path node npm npx brew

run_node_step() { run_in "$1" "$1/agents/install/linux/node.sh"; }

case_begin "fixture-host-node-is-unreachable" "install/linux/node.sh"
SB="$(node_sandbox fixture)"
cat >"$SB/probe.sh" <<'EOF'
for t in node npm brew; do command -v "$t"; done
exit 0
EOF
run_in "$SB" /bin/bash "$SB/probe.sh"
rc_is "fixture probe" "$SB" 0
ck "no node, npm or brew resolves before nvm.sh is sourced" "" "$(cat "$SB/out")"
case_end

case_begin "node-step-is-a-no-op-with-npm" "install/linux/node.sh"
SB="$(node_sandbox noop-default)"
add_version "$SB" v20.1.0
echo v20.1.0 >"$SB/nvm/default"
run_node_step "$SB"
rc_is "npm only after sourcing nvm.sh" "$SB" 0
ck "npm only after sourcing nvm.sh: no install or alias" "" "$(nvm_calls "$SB")"
ck "npm only after sourcing nvm.sh: default untouched" v20.1.0 "$(default_of "$SB")"
ck "npm only after sourcing nvm.sh: installed versions untouched" v20.1.0 "$(versions_of "$SB")"
# npm that nvm does not own: nothing to install, with or without nvm.sh.
for nvm_sh in present missing; do
  SB="$(node_sandbox "noop-path-$nvm_sh")"
  add_version "$SB/other" v22.2.0
  cp "$SB/other/nvm/versions/node/v22.2.0/bin/"* "$SB/shim/"
  if [ "$nvm_sh" = missing ]; then rm -f "$SB/nvm/nvm.sh"; fi
  run_node_step "$SB"
  rc_is "npm on PATH, nvm.sh $nvm_sh" "$SB" 0
  ck "npm on PATH, nvm.sh $nvm_sh: no install or alias" "" "$(nvm_calls "$SB")"
  ck "npm on PATH, nvm.sh $nvm_sh: no Node installed" "" "$(ls "$SB/nvm/versions/node")"
done
case_end

case_begin "node-step-under-bin-bash" "install/linux/node.sh"
SB="$(node_sandbox bin-bash)"
run_in "$SB" /bin/bash "$SB/agents/install/linux/node.sh"
rc_is "/bin/bash node.sh" "$SB" 0
ck "/bin/bash node.sh: LTS installed and made the default" "$INSTALL_THEN_ALIAS" "$(nvm_calls "$SB")"
ck "/bin/bash node.sh: default alias on disk" "lts/*" "$(default_of "$SB")"
case_end

case_begin "node-without-default-gets-lts-default" "install/linux/node.sh"
SB="$(node_sandbox no-default)"
add_version "$SB" v20.1.0
run_node_step "$SB"
rc_is "no default" "$SB" 0
ck "no default: LTS installed and made the default" "$INSTALL_THEN_ALIAS" "$(nvm_calls "$SB")"
ck "no default: default alias on disk" "lts/*" "$(default_of "$SB")"
ck "no default: the old version stays next to the LTS" "v20.1.0 v24.0.0" "$(versions_of "$SB")"
# A removal the host's guarded rm refused leaves the version in place and only this trace.
ck "no default: nothing on stderr" "" "$(cat "$SB/err")"
case_end

case_begin "node-step-failures-exit-1" "install/linux/node.sh"
for f in install alias; do
  SB="$(node_sandbox "alone-$f")"
  add_version "$SB" v20.1.0
  : >"$SB/nvm/fail-$f"
  run_node_step "$SB"
  rc_is "alone, nvm $f fails" "$SB" 1
  err_names_manual "alone, nvm $f fails" "$SB"
  want=v20.1.0
  if [ "$f" = alias ]; then want="v20.1.0 v24.0.0"; fi
  ck "alone, nvm $f fails: no installed version is lost" "$want" "$(versions_of "$SB")"
done
SB="$(node_sandbox no-nvm)"
rm -f "$SB/nvm/nvm.sh"
run_node_step "$SB"
rc_is "no nvm.sh" "$SB" 1
err_names_manual "no nvm.sh" "$SB"
ck "no nvm.sh: stderr says where nvm was looked for" yes "$(grep -qF -- "$SB/nvm" "$SB/err" && echo yes || echo no)"
case_end

case_begin "nvm-dir-defaults-to-home" "install/linux/node.sh"
SB="$(node_sandbox home-default)"
mv "$SB/nvm" "$SB/home/.nvm"
cp -R "$SB/tpl" "$SB/home/tpl"
run_in "$SB" env -u NVM_DIR "$SB/agents/install/linux/node.sh"
rc_is "NVM_DIR unset" "$SB" 0
ck "NVM_DIR unset: installed under HOME/.nvm" yes "$([ -x "$SB/home/.$LTS_NPM" ] && echo yes || echo no)"
case_end

case_begin "caller-gets-npm-by-sourcing-nvm" "install/linux/node.sh"
SB="$(node_sandbox caller)"
cat >"$SB/caller.sh" <<'EOF'
set -euo pipefail
"$1" >/dev/null
. "$NVM_DIR/nvm.sh"
command -v npm
EOF
run_in "$SB" /bin/bash "$SB/caller.sh" "$SB/agents/install/linux/node.sh"
rc_is "caller" "$SB" 0
ck "caller: npm resolves in the installed version" "$SB/$LTS_NPM" "$(cat "$SB/out")"
case_end

case_begin "color-variables-unset-and-set" "install/linux/node.sh"
for color in unset set; do
  for result in ok failed; do
    SB="$(node_sandbox "color-$color-$result")"
    want=0
    if [ "$result" = failed ]; then : >"$SB/nvm/fail-install"; want=1; fi
    vars=()
    if [ "$color" = set ]; then vars=(C_GREEN='\033[0;32m' C_YELLOW='\033[0;33m' C_GRAY='\033[0;90m' C_RESET='\033[0m'); fi
    run_in "$SB" env ${vars[@]+"${vars[@]}"} "$SB/agents/install/linux/node.sh"
    rc_is "C_RESET $color, install $result" "$SB" "$want"
    [ "$color" = unset ] || continue
    ck "C_RESET unset, install $result: no escape code off a terminal" no \
      "$(grep -q "$(printf '\033')" "$SB/out" "$SB/err" && echo yes || echo no)"
  done
done
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
