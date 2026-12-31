#!/usr/bin/env bash
# Tests: install/linux/session-env.sh, install/linux/lib/stable-node.sh, install/linux/dotfileslink.sh
# Tags: TL2, scope:issue-specific, installer, session-env, launcher, login-shell, node-resolution, pwsh-not-required
# #3380: the persistent AGENTS_MAIN_ROOT and PATH, the stable node folder behind them, and the terminal launchers.
# The nightly job's own use of the shared node resolver stays covered by feature-3228-nightly-jobs-schedule.sh.

# TL3 gap (what this test does NOT catch):
# - A real desktop login (systemd user manager, display manager) handing the values to VS Code: the login shells
#   and the systemd generator run here, but no desktop session starts.
# - zsh, ksh and the systemd generator on a machine without them: the case prints SKIP. A host with Git Bash has none.
# - `nvm which default` of a real nvm, and the macOS installer: stubs stand in for nvm and `uname`.
# Closest-to-action mitigation: run install.sh on a Linux desktop, log in again, and check both values in VS Code.

set -uo pipefail
# lang-check: ignore -- the Japanese argument is launcher input that must be passed through unchanged.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

ROOT="$(make_tmp)" || exit 1
readonly ROOT
trap 'rm -rf "$ROOT"' EXIT
harness_isolate "$ROOT/isolated"
cd "$ROOT" || exit 1
export MSYS=winsymlinks:nativestrict

SESSION_ENV_REL=install/linux/session-env.sh
FX="$ROOT/main"
DECOY_HOME="$ROOT/decoy-home"
STUBS="$ROOT/stubs"
FNM="$ROOT/fnm"
MULTI="$ROOT/fnm_multishells/1"
FNM_BIN="$FNM/aliases/default/bin"
mkdir -p "$DECOY_HOME/.local/bin" "$STUBS" "$FX/bin/lib" "$FX/hooks/lib"
printf 'decoy\n' >"$DECOY_HOME/.profile"

# put_exe <path> <line>... — an executable bash stub.
put_exe() {
  local p="$1"; shift
  mkdir -p "$(dirname "$p")"
  printf '%s\n' '#!/usr/bin/env bash' "$@" >"$p"
  chmod +x "$p"
}

cp -R "$SCRIPT_CHECKOUT_ROOT/install" "$FX/install"
cp "$SCRIPT_CHECKOUT_ROOT/bin/lib/main-worktree.sh" "$FX/bin/lib/"
cp "$SCRIPT_CHECKOUT_ROOT/hooks/lib/main-worktree.js" "$SCRIPT_CHECKOUT_ROOT/hooks/lib/git-common-dir.js" "$FX/hooks/lib/"
harness_git_init "$FX"
put_exe "$STUBS/uname" 'echo "${STUB_UNAME:-Linux}"'
put_exe "$FNM_BIN/node" 'exit 0'
put_exe "$MULTI/bin/node" 'exit 0'

# run_as <HOME> <name=value|arg>... — session-env.sh with exactly these arguments; HOME must be inside $ROOT.
# Leading name=value words go to its environment. Output: $OUT; status: $RC. A missing script is a FAIL.
run_as() {
  local home="$1" extra=()
  shift
  while [ $# -gt 0 ] && [[ "$1" == [A-Z]*=* ]]; do extra+=("$1"); shift; done
  OUT="" RC=127
  if [ ! -f "$FX/$SESSION_ENV_REL" ]; then fail "$SESSION_ENV_REL does not exist"; return 1; fi
  case "$home" in "${ROOT:?}"/?*) mkdir -p "$home" ;; *) fail "HOME [$home] is outside the test root"; return 1 ;; esac
  OUT="$(env -u NIGHTLY_JOBS_NODE -u NVM_DIR -u AGENTS_MAIN_ROOT -u XDG_CONFIG_HOME \
    SHELL=/bin/bash FNM_DIR="$FNM" FNM_MULTISHELL_PATH="$MULTI" PATH="$MULTI/bin:$STUBS:$PATH" \
    ${extra[@]+"${extra[@]}"} HOME="$home" bash "$RWT" 60 bash "${RUN_FROM:-$FX}/$SESSION_ENV_REL" "$@" 2>&1)"
  RC=$?
}
# run_env <home> <name=value|arg>... — the same with <home> as the destination argument and a decoy as HOME.
run_env() { local home="$1"; shift; mkdir -p "$home"; run_as "$DECOY_HOME" "$@" --home "$home"; }

snapshot() {
  (cd "$1" && find . | LC_ALL=C sort | while IFS= read -r f; do
    if [ -L "$f" ]; then printf 'L %s %s\n' "$f" "$(readlink "$f")"
    elif [ -f "$f" ]; then printf 'F %s %s\n' "$f" "$(cksum <"$f")"
    else printf 'D %s\n' "$f"; fi
  done)
}

same() { # <what> <before> <after>
  if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "$(diff <(printf '%s\n' "$2") <(printf '%s\n' "$3"))"; fi
}
ok() { # <what> <command...>
  local what="$1"; shift
  if "$@"; then pass "$what"; else fail "$what" "exit $RC: $OUT"; fi
}
mentions() { case "$OUT" in *"$1"*) return 0 ;; esac; return 1; }

# delivered <what> <node dir> <"root line, PATH line"> — both values arrive, the node folder once.
delivered() {
  local root path n
  { IFS= read -r root; IFS= read -r path; } <<<"$3"
  if [ -n "$root" ] && [ "$(np "$root")" = "$(np "$FX")" ]; then pass "$1: AGENTS_MAIN_ROOT is the main checkout"
  else fail "$1: AGENTS_MAIN_ROOT is the main checkout" "got [$root]"; fi
  n="$(tr ':' '\n' <<<"$path" | grep -cxF -- "$2" || true)"
  if [ "$n" = 1 ]; then pass "$1: PATH holds the node folder once"
  else fail "$1: PATH holds the node folder once" "count $n in [$path]"; fi
}

# show.sh runs inside the shell under test, after that shell read its login files.
printf '%s\n' 'printf "%s\n" "$AGENTS_MAIN_ROOT" "$PATH"' >"$ROOT/show.sh"
SHOW=". $ROOT/show.sh"
bare() { local h="$1"; shift; env -i HOME="$h" MSYS="$MSYS" PATH=/usr/bin:/bin "$@" 2>/dev/null | tail -n 2; }
# sourced_by_sh <home> <file> — the values after a plain sh read <file>, as a display manager does.
sourced_by_sh() { bare "$1" sh -c ". $1/$2; $SHOW"; }

case_begin "second-run-changes-nothing" "install/linux/session-env.sh"
H="$ROOT/h-twice"; mkdir -p "$H"
printf '# mine\nMINE=1\n' >"$H/.profile"
if run_env "$H" --login-shell /bin/bash; then
  assert_eq "$RC" 0
  first="$(snapshot "$H")"
  assert_eq "$(head -n 2 "$H/.profile")" "$(printf '# mine\nMINE=1')"
  ok "the value file exists" test -f "$H/.config/environment.d/99-zz-agents.conf"
  ok "no ~/.bash_profile appears, which would hide ~/.profile from bash" test ! -e "$H/.bash_profile"
  run_env "$H" --login-shell /bin/bash
  assert_eq "$RC" 0
  same "a second run leaves every file as it was" "$first" "$(snapshot "$H")"
fi
case_end

case_begin "systemd-reads-the-value-file" "install/linux/session-env.sh"
H="$ROOT/h-systemd"
if run_env "$H" --login-shell /bin/bash; then
  assert_eq "$(grep -vcE '^(#.*|[A-Za-z_][A-Za-z0-9_]*=.*|)$' "$H/.config/environment.d/99-zz-agents.conf" 2>&1)" 0
  gen=""
  for d in /lib /usr/lib; do
    g="$d/systemd/user-environment-generators/30-systemd-environment-d-generator"
    if [ -x "$g" ]; then gen="$g"; fi
  done
  if [ -n "$gen" ]; then
    env -i HOME="$H" PATH=/usr/bin:/bin "$gen" >"$ROOT/generated" 2>&1
    delivered "environment.d" "$FNM_BIN" "$(sed -n 's/^AGENTS_MAIN_ROOT=//p' "$ROOT/generated"; sed -n 's/^PATH=//p' "$ROOT/generated")"
  else
    skip "environment.d through systemd's generator: this machine has no such generator"
  fi
fi
case_end

case_begin "login-shells-get-both-values" "install/linux/session-env.sh"
for sh in bash sh dash ksh zsh; do
  H="$ROOT/h-login-$sh"
  run_env "$H" --login-shell "/bin/$sh" || continue
  assert_eq "$RC" 0
  if command -v "$sh" >/dev/null 2>&1; then
    delivered "login shell $sh" "$FNM_BIN" "$(bare "$H" "$(command -v "$sh")" -l -c "$SHOW")"
  else
    skip "login shell $sh: not installed here"
  fi
  # Without zsh the block still has to be in the file zsh reads.
  if [ "$sh" = zsh ]; then delivered "~/.zprofile read by sh" "$FNM_BIN" "$(sourced_by_sh "$H" .zprofile)"; fi
done
case_end

case_begin "bash-own-login-files-get-both-values" "install/linux/session-env.sh"
for f in .bash_profile .bash_login; do
  H="$ROOT/h$f"; mkdir -p "$H"
  printf 'OWN_LINE=kept\n' >"$H/$f"
  run_env "$H" --login-shell /bin/bash || continue
  assert_eq "$(head -n 1 "$H/$f")" "OWN_LINE=kept"
  delivered "bash with ~/$f" "$FNM_BIN" "$(bare "$H" bash --login -c "$SHOW")"
  delivered "sh beside ~/$f" "$FNM_BIN" "$(sourced_by_sh "$H" .profile)"
done
case_end

case_begin "values-already-in-the-environment-stay" "install/linux/session-env.sh"
H="$ROOT/h-present"
if run_env "$H" --login-shell /bin/bash; then
  got="$(env -i HOME="$H" AGENTS_MAIN_ROOT=/already/set PATH="/usr/bin:/bin:$FNM_BIN" sh -c ". $H/.profile; $SHOW")"
  assert_eq "$got" "$(printf '%s\n' /already/set "/usr/bin:/bin:$FNM_BIN")"
fi
case_end

case_begin "one-value-already-there-adds-only-the-other" "install/linux/session-env.sh"
H="$ROOT/h-half"
if run_env "$H" --login-shell /bin/bash; then
  got="$(bare "$H" AGENTS_MAIN_ROOT="$FX" sh -c ". $H/.profile; $SHOW")"
  delivered "only the root was set" "$FNM_BIN" "$got"
  assert_eq "${got%%$'\n'*}" "$FX"
  delivered "only the node folder was set" "$FNM_BIN" "$(bare "$H" PATH="/usr/bin:/bin:$FNM_BIN" sh -c ". $H/.profile; $SHOW")"
fi
case_end

case_begin "a-re-run-replaces-stale-values" "install/linux/session-env.sh"
H="$ROOT/h-stale"; CONF="$H/.config/environment.d/99-zz-agents.conf"
NEW_FNM="$ROOT/fnm-moved"; NEW_BIN="$NEW_FNM/aliases/default/bin"
put_exe "$NEW_BIN/node" 'exit 0'
if run_env "$H" --login-shell /bin/bash; then
  profile="$(cksum <"$H/.profile")"
  sed 's|^AGENTS_MAIN_ROOT=.*|AGENTS_MAIN_ROOT=/old/root|' "$CONF" >"$ROOT/stale.conf"
  cp "$ROOT/stale.conf" "$CONF"
  run_env "$H" "FNM_DIR=$NEW_FNM" --login-shell /bin/bash
  assert_eq "$RC" 0
  got="$(bare "$H" bash --login -c "$SHOW")"
  delivered "after the re-run" "$NEW_BIN" "$got"
  assert_eq "$(printf '%s\n' "$got" | cat - "$CONF" | grep -cF -e "$FNM_BIN" -e /old/root)" 0
  assert_eq "$(cksum <"$H/.profile")" "$profile"
fi
case_end

case_begin "unsupported-login-shell-is-told-both-values" "install/linux/session-env.sh"
put_exe "$ROOT/passwd-stub/getent" 'echo "user:x:1000:1000::/nonexistent:/usr/bin/fish"'
for how in given registered; do
  H="$ROOT/h-fish-$how"
  if [ "$how" = given ]; then run_env "$H" --login-shell /usr/bin/fish || continue
  else run_env "$H" "PATH=$ROOT/passwd-stub:$MULTI/bin:$STUBS:$PATH" || continue; fi
  assert_eq "$RC" 0
  ok "fish ($how): the output holds the node folder" mentions "$FNM_BIN"
  if mentions "$FX" || mentions "$(np "$FX")"; then pass "fish ($how): the output holds the main checkout"
  else fail "fish ($how): the output holds the main checkout" "$OUT"; fi
  ok "fish ($how): systemd desktops are still served" test -f "$H/.config/environment.d/99-zz-agents.conf"
done
case_end

case_begin "no-usable-node-writes-nothing" "install/linux/lib/stable-node.sh"
mkdir -p "$ROOT/fnm-empty"
put_exe "$ROOT/fnm-broken/aliases/default/bin/node" 'exit 1'
for kind in empty broken; do
  H="$ROOT/h-node-$kind"; mkdir -p "$H"
  printf 'keep\n' >"$H/.profile"
  before="$(snapshot "$H")"
  run_env "$H" "FNM_DIR=$ROOT/fnm-$kind" --login-shell /bin/bash || continue
  same "node $kind: the home is unchanged" "$before" "$(snapshot "$H")"
  ok "node $kind: the run says something" test -n "$OUT"
done
case_end

case_begin "nvm-node-behind-a-relinked-folder" "install/linux/lib/stable-node.sh"
NVM="$ROOT/nvm"
for v in v20.0.0 v22.0.0; do put_exe "$NVM/versions/node/$v/bin/node" "echo $v"; done
printf '%s\n' 'nvm() {' '  [ "$1" != which ] || echo "$NVM_DIR/versions/node/$(cat "$NVM_DIR/default")/bin/node"' '}' >"$NVM/nvm.sh"
H="$ROOT/h-nvm"
nvm_run() {
  printf '%s\n' "$1" >"$NVM/default"
  run_env "$H" "NVM_DIR=$NVM" FNM_DIR= FNM_MULTISHELL_PATH= "PATH=$NVM/versions/node/v20.0.0/bin:$STUBS:$PATH" --login-shell /bin/bash
}
if nvm_run v20.0.0; then
  assert_eq "$RC" 0
  ok "~/.agents/node/bin is a symlink" test -L "$H/.agents/node/bin"
  assert_eq "$("$H/.agents/node/bin/node" 2>&1)" v20.0.0
  delivered "nvm" "$H/.agents/node/bin" "$(bare "$H" bash --login -c "$SHOW")"
  files="$(snapshot "$H" | grep '^F')"
  nvm_run v22.0.0
  assert_eq "$("$H/.agents/node/bin/node" 2>&1)" v22.0.0
  same "a new nvm default moves only the link" "$files" "$(snapshot "$H" | grep '^F')"
fi
case_end

XDG="$ROOT/xdg"; mkdir -p "$XDG/environment.d"
printf 'theirs\n' >"$XDG/environment.d/99-zz-agents.conf"
xdg_before="$(snapshot "$XDG")"

case_begin "destination-argument-spares-the-real-home" "install/linux/session-env.sh"
before="$(snapshot "$DECOY_HOME")"
if run_env "$ROOT/h-elsewhere" "XDG_CONFIG_HOME=$XDG" --login-shell /bin/zsh; then
  assert_eq "$RC" 0
  ok "the given home was written" test -f "$ROOT/h-elsewhere/.zprofile"
  same "HOME itself is unchanged" "$before" "$(snapshot "$DECOY_HOME")"
  same "XDG_CONFIG_HOME is unchanged" "$xdg_before" "$(snapshot "$XDG")"
fi
case_end

# install.sh passes no argument, so HOME and the registered login shell decide.
case_begin "a-run-without-arguments-writes-under-home" "install/linux/session-env.sh"
put_exe "$ROOT/passwd-bash/getent" 'echo "user:x:1000:1000::/nonexistent:/bin/bash"'
H="$ROOT/h-plain"
if run_as "$H" "XDG_CONFIG_HOME=$XDG" "PATH=$ROOT/passwd-bash:$MULTI/bin:$STUBS:$PATH"; then
  assert_eq "$RC" 0
  ok "the value file is under HOME" test -f "$H/.config/environment.d/99-zz-agents.conf"
  delivered "no arguments" "$FNM_BIN" "$(bare "$H" bash --login -c "$SHOW")"
  same "XDG_CONFIG_HOME is unchanged" "$xdg_before" "$(snapshot "$XDG")"
fi
case_end

case_begin "linked-worktree-records-the-main-checkout" "install/linux/session-env.sh"
git -C "${FX:?}" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m init
git -C "${FX:?}" worktree add -q --detach "$ROOT/linked" >/dev/null 2>&1
cp -R "$FX/install" "$FX/bin" "$FX/hooks" "$ROOT/linked/"
H="$ROOT/h-linked"
RUN_FROM="$ROOT/linked"
if run_env "$H" --login-shell /bin/bash; then
  delivered "run from a linked worktree" "$FNM_BIN" "$(bare "$H" bash --login -c "$SHOW")"
fi
unset RUN_FROM
case_end

case_begin "macos-writes-nothing" "install/linux/session-env.sh"
H="$ROOT/h-macos"; mkdir -p "$H"
if run_env "$H" STUB_UNAME=Darwin --login-shell /bin/zsh; then
  assert_eq "$RC" 0
  assert_eq "$(snapshot "$H")" "D ."
  ok "macOS: the run says so" test -n "$OUT"
fi
case_end

case_begin "terminal-commands-are-linked-from-the-list" "install/linux/dotfileslink.sh"
LX="$ROOT/links"; H="$ROOT/h-links"
mkdir -p "$LX/install/linux" "$LX/install/lib" "$LX/skills/workflow-init" "$LX/rules" "$LX/agents" "$LX/hooks" "$H"
cp "$SCRIPT_CHECKOUT_ROOT/install/linux/dotfileslink.sh" "$LX/install/linux/"
: >"$LX/CLAUDE.md"
put_exe "$LX/install/lib/wait-cc-exit.sh" 'exit 1'
put_exe "$STUBS/uv" 'exit 0'
# listed-later proves that the list decides, not two names written in the installer.
printf '# comment\n\nwf-spawn\npm-spawn\r\nlisted-later\n' >"$LX/install/native-path-commands.txt"
printf 'older-command\n' >"$LX/install/path-exposed-commands.txt"
for c in wf-spawn pm-spawn listed-later older-command; do put_exe "$LX/bin/$c" 'printf "%s\n" "$@" >"$ARGV_OUT"'; done
for n in 1 2; do
  OUT="$(env HOME="$H" PATH="$STUBS:$FNM_BIN:$PATH" bash "$RWT" 60 bash "$LX/install/linux/dotfileslink.sh" 2>&1)"; RC=$?
  ok "run $n of the installer succeeds" test "$RC" = 0
done
ARGS=('調査 & 報告' '^' '!' '/foo' "it's" '"' '%PATH%' 007 1.10 ':' --local-llm)
for c in older-command wf-spawn pm-spawn listed-later; do
  ok "$c links to bin/$c" test "$H/.local/bin/$c" -ef "$LX/bin/$c"
  rm -f "$ROOT/argv"
  ARGV_OUT="$ROOT/argv" "$H/.local/bin/$c" "${ARGS[@]}" 2>/dev/null
  same "$c passes every argument unchanged" "$(printf '%s\n' "${ARGS[@]}")" "$(cat "$ROOT/argv" 2>&1)"
done
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
