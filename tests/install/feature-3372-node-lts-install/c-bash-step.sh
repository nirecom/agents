#!/usr/bin/env bash
# c-bash-step.sh — an old or missing bash on PATH is replaced by bash >= 4 (#3372).
# Tests: install.sh, install/linux/bash.sh
# Tags: TL2, installer, bash, clean-install, table-driven, scope:issue-specific, pwsh-not-required
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3372-node-lts-install" ] || { echo "run through the feature-3372-node-lts-install entry" >&2; exit 1; }
set -uo pipefail
# shellcheck source=./_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
use_base_path bash node npm brew sudo apt-get

# bash_sandbox <name> <uname> <version|none> [version after install]
bash_sandbox() {
  local sb
  sb="$(make_sandbox "$1" "$2")"
  add_bash_stand_ins "$sb" "$3" "${4:-}"
  printf '%s' "$sb"
}
run_bash_step() { run_in "$1" "$1/agents/install/linux/bash.sh"; }

# err_has_guidance <label> <sb> <os> — the wording is free; stderr must carry this OS's install command for
# bash and never name the other OS's package manager.
err_has_guidance() {
  local own='brew install bash' other='apt(-get)?'
  if [ "$3" != Darwin ]; then own='apt(-get)? .*install.* bash'; other='brew'; fi
  ck "$1: stderr has the $3 install command" yes "$(grep -qwE "$own" "$2/err" && echo yes || echo no)"
  ck "$1: stderr does not name the other package manager" "" "$(grep -wE "$other" "$2/err")"
}

case_begin "fixture-stand-ins-answer-as-planned" "install/linux/bash.sh"
SB="$(bash_sandbox fixture Darwin 3.2.57)"
cat >"$SB/probe.sh" <<'EOF'
bash -c 'echo "${BASH_VERSINFO[0]} $BASH_VERSION"'
bash --version
command -v node npm-none
exit 0
EOF
run_in "$SB" /bin/bash "$SB/probe.sh"
ck "the PATH bash reports the planned version, and no host node resolves" \
  "3 3.2.57(1)-release|GNU bash, version 3.2.57(1)-release (fake)|" "$(tr '\n' '|' <"$SB/out")"
case_end

# version of the PATH bash | is a package manager called
VERSION_TABLE="none   | yes
3.2.57 | yes
3.9.9  | yes
4.0.0  | no
5.3.9  | no
10.1.0 | no"
case_begin "path-bash-version-decides" "install/linux/bash.sh"
while IFS=' |' read -r v_version v_install; do
  for os in Darwin Linux; do
    SB="$(bash_sandbox "v-$v_version-$os" "$os" "$v_version")"
    run_bash_step "$SB"
    rc_is "bash $v_version on $os" "$SB" 0
    want=""
    if [ "$v_install" = yes ]; then want="$(pm_call_for "$os")"; fi
    ck "bash $v_version on $os: package manager calls" "$want" "$(pm_calls "$SB")"
  done
done <<<"$VERSION_TABLE"
case_end

case_begin "install-failures-exit-1-with-guidance" "install/linux/bash.sh"
for os in Darwin Linux; do
  SB="$(bash_sandbox "fails-$os" "$os" 3.2.57)"
  : >"$SB/pm-fails"
  run_bash_step "$SB"
  rc_is "$os, package manager fails" "$SB" 1
  ck "$os, package manager fails: only this OS's one was tried" "$(pm_call_for "$os")" "$(pm_calls "$SB")"
  err_has_guidance "$os, package manager fails" "$SB" "$os"

  SB="$(bash_sandbox "missing-$os" "$os" 3.2.57)"
  if [ "$os" = Darwin ]; then rm "$SB/shim/brew"; else rm "$SB/shim/sudo"; fi
  run_bash_step "$SB"
  rc_is "$os, package manager missing" "$SB" 1
  ck "$os, package manager missing: the other one is not used" "" "$(pm_calls "$SB")"
  err_has_guidance "$os, package manager missing" "$SB" "$os"

  SB="$(bash_sandbox "still-old-$os" "$os" 3.2.57 3.2.57)"
  run_bash_step "$SB"
  rc_is "$os, PATH bash still old after the install" "$SB" 1
  ck "$os, PATH bash still old: the install ran once" "$(pm_call_for "$os")" "$(pm_calls "$SB")"
  err_has_guidance "$os, PATH bash still old" "$SB" "$os"
done
case_end

# The install succeeds, but the old bash comes first on PATH: only a PATH change helps, so stderr must show one.
case_begin "new-bash-behind-the-old-one-gets-path-guidance" "install/linux/bash.sh"
for os in Darwin Linux; do
  SB="$(bash_sandbox "behind-$os" "$os" 3.2.57)"
  mkdir "$SB/late"
  run_in "$SB" /usr/bin/env PATH="$SB/shim:$BASE_PATH:$SB/late" "$SB/agents/install/linux/bash.sh"
  rc_is "$os, new bash behind the old one" "$SB" 1
  ck "$os, new bash behind the old one: the install ran once" "$(pm_call_for "$os")" "$(pm_calls "$SB")"
  ck "$os, new bash behind the old one: it was installed in the later directory" yes "$([ -x "$SB/late/bash" ] && echo yes || echo no)"
  ck "$os, new bash behind the old one: stderr puts its directory first on PATH" yes \
    "$(grep -qE "PATH=[\"']?$SB/late:" "$SB/err" && echo yes || echo no)"
done
case_end

# /bin/bash is named explicitly: it is 3.2 on macOS, where a bash 4 construct shows as an error.
case_begin "runs-under-bin-bash" "install/linux/bash.sh"
for os in Darwin Linux; do
  for v_version in 3.2.57 5.3.9; do
    SB="$(bash_sandbox "bin-bash-$v_version-$os" "$os" "$v_version")"
    run_in "$SB" /bin/bash "$SB/agents/install/linux/bash.sh"
    want=""
    if [ "$v_version" = 3.2.57 ]; then want="$(pm_call_for "$os")"; fi
    rc_is "/bin/bash on $os, PATH bash $v_version" "$SB" 0
    ck "/bin/bash on $os, PATH bash $v_version: package manager calls" "$want" "$(pm_calls "$SB")"
    ck "/bin/bash on $os, PATH bash $v_version: nothing on stderr" "" "$(cat "$SB/err")"
  done
done
case_end

# The real bash.sh fails inside the real install.sh; every other step is a recording stub.
case_begin "failure-is-aggregated-by-the-installer" "install.sh"
for os in Darwin Linux; do
  SB="$(bash_sandbox "via-installer-$os" "$os" 3.2.57)"
  : >"$SB/pm-fails"
  printf '#!/bin/bash\nexit 0\n' >"$SB/shim/node"
  chmod +x "$SB/shim/node"
  run_installer "$SB"
  rc_is "bash step fails on $os" "$SB" 1
  ck "bash step fails on $os: the install was tried" "$(pm_call_for "$os")" "$(pm_calls "$SB")"
  ck "bash step fails on $os: the only entry under Failed" "Installing bash|" "$(failed_list "$SB")"
  ck "bash step fails on $os: shellcheck and the last step still ran" "yes yes" "$(called "$SB" shellcheck) $(called "$SB" audit-test-debt)"
done
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
