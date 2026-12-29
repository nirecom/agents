# shellcheck shell=bash
# Tests: install.sh, install/linux/node.sh, install/linux/bash.sh
# Tags: installer, nvm, node, bash, clean-install, fixture, scope:issue-specific
# tests/install/feature-3372-node-lts-install/_lib.sh — the stand-ins and checks the members share.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_lib.sh: source only" >&2; exit 1; fi

__LIB_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
. "$__LIB_SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
. "$__LIB_SCRIPT_CHECKOUT_ROOT/tests/install/feature-2007-install-sh-step-aggregation/_lib.sh"
. "$__LIB_SCRIPT_CHECKOUT_ROOT/tests/lib/tool-shim-path.sh"

# use_base_path <tool...> — sets BASE_PATH, the only host tools a run can reach, without the named ones: a
# missing stand-in gives 127 instead of the host's tool.
use_base_path() {
  BASE_PATH="$(tsp_base_path "$ROOT/base" "$@")" || exit 1
  readonly BASE_PATH
}

# run_in <sb> <command...> — clean env, stand-ins plus BASE_PATH only; <sb>/out, <sb>/err, <sb>/rc.txt.
run_in() {
  local sb="$1" rc=0
  shift
  (
    pin_home_and_userprofile "$sb/home"
    run_with_timeout 60 /usr/bin/env -i PATH="$sb/shim:$sb/shim-claude:$BASE_PATH" HOME="$HOME" USERPROFILE="$USERPROFILE" \
      TMPDIR="$TMPDIR" SHELL=/bin/bash NVM_DIR="$sb/nvm" GIT_CONFIG_NOSYSTEM=1 "$@"
  ) >"$sb/out" 2>"$sb/err" || rc=$?
  printf '%s' "$rc" >"$sb/rc.txt"
}
# run_installer <sb> [shell] — /bin/bash is what the shebang of install.sh starts (3.2 on macOS).
run_installer() { run_in "$1" "${2:-/bin/bash}" "$1/agents/install.sh"; }
rc_is() { ck "$1: rc" "$3" "$(cat "$2/rc.txt")"; }

# ---- Node ----

# add_version <sb> <version> — one installed fake Node: `node --version` and an npm that names its Node.
add_version() {
  local bin="$1/nvm/versions/node/$2/bin"
  mkdir -p "$bin"
  printf '#!/bin/bash\n[ "${1:-}" = "--version" ] && echo %s\nexit 0\n' "$2" >"$bin/node"
  printf '#!/bin/bash\necho npm-of-%s\n' "$2" >"$bin/npm"
  chmod +x "$bin/node" "$bin/npm"
}

# fake_nvm <sb> — installed versions, the default alias and the call log live on disk, so they outlive a
# process. Sourcing activates the default only and returns 3 when none resolves (the real one does so for a
# default naming a missing version); `install` activates what it installed but, unlike the real one, sets no
# default, so a missing alias call shows. Every call that is not a query or `use` is logged, and `uninstall`
# really takes the version away (by mv: a host's guarded rm may refuse to run behind the PATH wrappers).
# <nvm>/fail-install and fail-alias break one command.
fake_nvm() {
  mkdir -p "$1/tpl/nvm" "$1/nvm/versions/node"
  add_version "$1/tpl" v24.0.0
  cat >"$1/nvm/nvm.sh" <<'EOF'
_fake_nvm_resolve() {
  local v
  v="$(cat "$NVM_DIR/default" 2>/dev/null)" || return 1
  if [ "$v" = "lts/*" ]; then v=v24.0.0; fi
  [ -d "$NVM_DIR/versions/node/$v" ] && echo "$v"
}
_fake_nvm_use() {
  case ":$PATH:" in
    *":$NVM_DIR/versions/node/$1/bin:"*) ;;
    *) PATH="$NVM_DIR/versions/node/$1/bin:$PATH" ;;
  esac
}
nvm() {
  local v
  case "${1:-}" in version | current | which | use) ;; *) printf 'nvm %s\n' "$*" >>"$NVM_DIR/calls" ;; esac
  case "$*" in
    "install --lts")
      [ ! -f "$NVM_DIR/fail-install" ] || return 3
      cp -R "$NVM_DIR/../tpl/nvm/versions/node/v24.0.0" "$NVM_DIR/versions/node/"
      _fake_nvm_use v24.0.0 ;;
    "alias default lts/*")
      [ ! -f "$NVM_DIR/fail-alias" ] || return 3
      printf '%s\n' "$3" >"$NVM_DIR/default" ;;
    "uninstall v"*) mv "$NVM_DIR/versions/node/$2" "$NVM_DIR/uninstalled-$2" ;;
    "version default") _fake_nvm_resolve || { echo N/A; return 3; } ;;
    current) node --version 2>/dev/null || echo none ;;
    "which default") v="$(_fake_nvm_resolve)" && echo "$NVM_DIR/versions/node/$v/bin/node" ;;
    "use default") v="$(_fake_nvm_resolve)" && _fake_nvm_use "$v" ;;
    *) echo "fake nvm: unexpected call: $*" >&2; return 9 ;;
  esac
}
_fake_nvm_resolve >/dev/null || return 3
_fake_nvm_use "$(_fake_nvm_resolve)"
EOF
}

# node_sandbox <name> [stub-node] [uname] — the installer sandbox with the fake nvm, no npm on PATH and the
# real node.sh (kept as a recording stub with stub-node). Every step that uses npm appends "<step> <npm path>
# <npm answer>" to one log, so a later run on the default Node cannot hide an earlier step without npm.
node_sandbox() {
  local sb s real="$__LIB_SCRIPT_CHECKOUT_ROOT/install/linux/node.sh"
  sb="$(make_sandbox "$1" "${3:-Linux}")"
  rm -f "$sb/shim/npm"
  fake_nvm "$sb"
  if [ "${2:-}" != "stub-node" ] && [ -f "$real" ]; then cp -p "$real" "$sb/agents/install/linux/node.sh"; fi
  for s in npm codex codegraph; do
    cat >"$sb/agents/install/linux/$s.sh" <<EOF
#!/bin/bash
echo "$s \$(command -v npm) \$(npm --version 2>&1)" >>"$sb/calls/npm-users"
exit 0
EOF
  done
  printf '%s' "$sb"
}

nvm_calls() { cat "$1/nvm/calls" 2>/dev/null | tr '\n' '|'; }
default_of() { cat "$1/nvm/default" 2>/dev/null; }
# versions_of <sb> — the installed versions whose node and npm are both still there, space-joined.
versions_of() {
  local d
  for d in "$1"/nvm/versions/node/*/bin; do
    if [ -x "$d/node" ] && [ -x "$d/npm" ]; then d="${d%/bin}"; printf '%s\n' "${d##*/}"; fi
  done | paste -sd' ' -
}
err_names_manual() { ck "$1: stderr names the manual command" yes "$(grep -qF -- "nvm install --lts" "$2/err" && echo yes || echo no)"; }
# shellcheck disable=SC2034  # consumed by the members
INSTALL_THEN_ALIAS="nvm install --lts|nvm alias default lts/*|"
# shellcheck disable=SC2034
LTS_NPM="nvm/versions/node/v24.0.0/bin/npm"

# ---- bash ----

# fake_bash <file> <version> — a bash that reports <version> to `--version` and to a -c script reading
# BASH_VERSION or BASH_VERSINFO; anything else runs in /bin/bash.
fake_bash() {
  printf '#!/bin/bash\nv="%s"\n' "$2" >"$1"
  cat >>"$1" <<'EOF'
if [ "${1:-}" = "--version" ]; then echo "GNU bash, version $v(1)-release (fake)"; exit 0; fi
args=()
for a in "$@"; do
  case "$a" in
    *BASH_VERS*)
      a="${a//BASH_VERSINFO/FAKE_VERSINFO}"
      a="FAKE_VERSINFO=(${v//./ } 1 release fake); FAKE_VERSION='$v(1)-release'; ${a//BASH_VERSION/FAKE_VERSION}" ;;
  esac
  args+=("$a")
done
exec /bin/bash ${args[@]+"${args[@]}"}
EOF
  chmod +x "$1"
}

# add_bash_stand_ins <sb> <version|none> [version after install] — the PATH bash, the real bash.sh, and brew,
# sudo and apt-get that log to <sb>/pm.log; a successful install puts the "after" bash on PATH, or in
# <sb>/late when that directory exists; <sb>/pm-fails makes it exit 1.
add_bash_stand_ins() {
  local sb="$1" real="$__LIB_SCRIPT_CHECKOUT_ROOT/install/linux/bash.sh" pm
  if [ "$2" != none ]; then fake_bash "$sb/shim/bash" "$2"; fi
  fake_bash "$sb/after-bash" "${3:-5.3.9}"
  : >"$sb/pm.log"
  for pm in brew apt-get; do
    cat >"$sb/shim/$pm" <<EOF
#!/bin/bash
printf '%s\n' "$pm \$*" >>"$sb/pm.log"
[ ! -f "$sb/pm-fails" ] || exit 1
dest="$sb/shim"
[ ! -d "$sb/late" ] || dest="$sb/late"
cp "$sb/after-bash" "\$dest/bash"
EOF
  done
  printf '#!/bin/bash\nprintf "%%s\\n" "sudo $*" >>"%s/pm.log"\nexec "$@"\n' "$sb" >"$sb/shim/sudo"
  chmod +x "$sb/shim/brew" "$sb/shim/apt-get" "$sb/shim/sudo"
  if [ -f "$real" ]; then cp -p "$real" "$sb/agents/install/linux/bash.sh"; fi
}

pm_calls() { tr '\n' '|' <"$1/pm.log"; }
BREW_CALL="brew install bash|"
APT_CALL="sudo apt-get install -y bash|apt-get install -y bash|"
pm_call_for() { if [ "$1" = Darwin ]; then printf '%s' "$BREW_CALL"; else printf '%s' "$APT_CALL"; fi; }
