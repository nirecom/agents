# shellcheck shell=bash
# Tests: install.sh, install/linux/codex.sh
# Tags: installer, nvm, node-raise, fixture, scope:issue-specific
# tests/install/fix-3272-node-path-after-raise/_lib.sh — fake nvm / node / codex fixtures (#3272).
# Sourced by ../fix-3272-node-path-after-raise.sh after harness.sh and the feature-2007 _lib.sh.

# add_node <sb> <v1|v2> — one fake nvm version whose node reports the version and whose
# `npm install -g` drops the command shim into its own bin. <sb>/rc/npm-install fails the install.
add_node() {
  local sb="$1" v="$2" bin="$1/nvm/versions/node/$2/bin"
  mkdir -p "$bin"
  printf '#!/bin/bash\nexit 0\n' >"$sb/cmd-template"
  cat >"$bin/node" <<EOF
#!/bin/bash
[ "\${1:-}" = "--version" ] && echo "$v"
exit 0
EOF
  cat >"$bin/npm" <<EOF
#!/bin/bash
printf '%s %s\n' "$v" "\$*" >>"$sb/npm.log"
[ "\${1:-}" = "install" ] || exit 0
if [ -f "$sb/rc/npm-install" ]; then exit "\$(cat "$sb/rc/npm-install")"; fi
for a in "\$@"; do
  case "\$a" in
    @openai/codex*) add_cmd="codex" ;;
    @colbymchenry/codegraph*) add_cmd="codegraph" ;;
    *) continue ;;
  esac
  cp "$sb/cmd-template" "$bin/\$add_cmd"
  chmod +x "$bin/\$add_cmd"
done
exit 0
EOF
  chmod +x "$bin/node" "$bin/npm"
}

# add_cmd_stub <sb> <dir> <name> — a command that logs its args and exits <sb>/rc/<name>.
add_cmd_stub() {
  local sb="$1" dir="$2" name="$3"
  mkdir -p "$dir"
  cat >"$dir/$name" <<EOF
#!/bin/bash
printf '%s %s\n' "$name" "\$*" >>"$sb/cmd.log"
if [ -f "$sb/rc/$name" ]; then exit "\$(cat "$sb/rc/$name")"; fi
exit 0
EOF
  chmod +x "$dir/$name"
}

# fake_nvm <sb> — like the real one, sourcing keeps a version already on PATH and else activates v1.
# A <sb>/nvm/which-fails file makes `nvm which default` fail; <sb>/nvm/use-fails does the same for
# `nvm use default`, silently, so any warning in the output is the installer's own.
fake_nvm() {
  cat >"$1/nvm/nvm.sh" <<'EOF'
_fx="$NVM_DIR/versions/node"
case ":$PATH:" in
  *":$_fx/v1/bin:"* | *":$_fx/v2/bin:"*) ;;
  *) PATH="$_fx/v1/bin:$PATH" ;;
esac
nvm() {
  local root="$NVM_DIR/versions/node" node_path v p
  case "${1:-} ${2:-}" in
    "version default") cat "$NVM_DIR/default" ;;
    "current ")
      node_path="$(command -v node)"
      case "$node_path" in
        "$root"/*) v="${node_path#"$root"/}"; echo "${v%%/*}" ;;
        *) echo system ;;
      esac ;;
    "use default")
      [ -f "$NVM_DIR/use-fails" ] && return 1
      v="$(cat "$NVM_DIR/default")"
      p=":$PATH:"
      p="${p//":$root/v1/bin:"/:}"
      p="${p//":$root/v2/bin:"/:}"
      p="${p#:}"
      PATH="$root/$v/bin:${p%:}" ;;
    "which default")
      if [ -f "$NVM_DIR/which-fails" ]; then echo "N/A: version not installed" >&2; return 1; fi
      echo "$root/$(cat "$NVM_DIR/default")/bin/node" ;;
    *) return 1 ;;
  esac
}
EOF
}

# record_versions <sb> — every step stub logs the node version it resolves, one line per call.
record_versions() {
  local sb="$1" s
  for s in $STEPS; do
    cat >"$sb/agents/install/linux/$s.sh" <<EOF
#!/bin/bash
node --version >>"$sb/calls/$s"
exit 0
EOF
    chmod +x "$sb/agents/install/linux/$s.sh"
  done
}

# nvm_sandbox <name> <default> — installer sandbox with node v1 + v2 and the fake nvm.
nvm_sandbox() {
  local sb
  sb="$(make_sandbox "$1")"
  add_node "$sb" v1
  add_node "$sb" v2
  fake_nvm "$sb"
  printf '%s\n' "$2" >"$sb/nvm/default"
  record_versions "$sb"
  printf '%s' "$sb"
}

# npm_step <sb> <new default> [rc] [message] — npm.sh stub that moves the default, then exits rc.
npm_step() {
  printf '#!/bin/bash\nprintf "%%s\\n" "%s" >"%s/nvm/default"\necho "%s"\nexit %s\n' \
    "$2" "$1" "${4:-}" "${3:-0}" >"$1/agents/install/linux/npm.sh"
}

seen() { if [ -f "$1/calls/$2" ]; then tr '\n' ' ' <"$1/calls/$2" | sed 's/ $//'; fi; }
rc_of() { cat "$1/rc.txt"; }
# ck_steps <label> <sb> <step>=<expected versions>...
ck_steps() {
  local label="$1" sb="$2" pair
  shift 2
  for pair in "$@"; do ck "$label: ${pair%%=*}" "${pair#*=}" "$(seen "$sb" "${pair%%=*}")"; done
}
# says <sb> <text> — yes when the installer's own output has the text; sandbox paths do not count.
says() { if grep -vF -- "$ROOT" "$1/out" | grep -qi -- "$2"; then echo yes; else echo no; fi; }
has_file() { if [ -x "$1" ]; then echo yes; else echo no; fi; }
