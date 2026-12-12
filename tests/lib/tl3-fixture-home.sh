# shellcheck shell=bash
# tests/lib/tl3-fixture-home.sh
# Tests: tests/tests/tl3-fixture-home-helper.sh
# Tags: scope:common, shared-lib, tl3-support, claude-config-dir
# A TL3 test's fixture Claude settings home: only the credentials file is copied from the real settings home
# (resolved by hooks/lib/claude-config-dir.js), so claude -p turns and transcripts stay inside the test tmp.
# Sourcing has no side effect; the caller runs tl3_cfg_init then tl3_cfg_apply before its first turn.

case "${BASH_SOURCE[0]}" in
  */*) _TL3_CFG_LIB_DIR="${BASH_SOURCE[0]%/*}" ;;
  *) _TL3_CFG_LIB_DIR="." ;;
esac
_TL3_CFG_JS="$_TL3_CFG_LIB_DIR/../../hooks/lib/claude-config-dir.js"

_tl3_cfg_np() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

# tl3_cfg_init <tmp-root> — <tmp-root>/claude-config (700) holding only .credentials.json (600).
# Returns non-zero (never exits) when the real settings home has no copyable credentials file.
tl3_cfg_init() {
  local root="${1:?tl3_cfg_init: tmp root required}" src dst
  src="$(node -e 'process.stdout.write(require(process.argv[1]).claudeConfigDir())' "$(_tl3_cfg_np "$_TL3_CFG_JS")")" || return 1
  src="$(_tl3_cfg_np "$src")"
  if [[ -z "$src" || ! -f "$src/.credentials.json" ]]; then
    echo "tl3_cfg_init: no credentials file in the Claude settings home" >&2
    return 1
  fi
  dst="$root/claude-config"
  (
    umask 077
    mkdir -p "$dst" && chmod 700 "$dst" &&
      cp "$src/.credentials.json" "$dst/.credentials.json" && chmod 600 "$dst/.credentials.json"
  ) || return 1
  _TL3_CFG_DIR="$dst"
}

# tl3_cfg_apply — point CLAUDE_CONFIG_DIR at the fixture built by tl3_cfg_init.
tl3_cfg_apply() {
  [[ -n "${_TL3_CFG_DIR:-}" ]] || { echo "tl3_cfg_apply: tl3_cfg_init has not run" >&2; return 1; }
  CLAUDE_CONFIG_DIR="$(_tl3_cfg_np "$_TL3_CFG_DIR")"
  export CLAUDE_CONFIG_DIR
}

# tl3_cfg_trust <dir>... — mark each fixture repo dir as trusted in the fixture .claude.json.
# Why: an untrusted project's .claude/settings.json permissions.allow is ignored (hooks still run), and the
# fixture settings home carries no trust from the real home; trust does not inherit from an ancestor dir.
# Both the forward-slash and the native form of each path are registered.
tl3_cfg_trust() {
  [[ -n "${_TL3_CFG_DIR:-}" ]] || { echo "tl3_cfg_trust: tl3_cfg_init has not run" >&2; return 1; }
  local d keys=()
  for d in "$@"; do
    keys+=("$(_tl3_cfg_np "$d")")
    if command -v cygpath >/dev/null 2>&1; then keys+=("$(cygpath -w "$d")"); fi
  done
  node -e '
    const fs = require("fs");
    const [file, ...keys] = process.argv.slice(1);
    let j = {};
    try { j = JSON.parse(fs.readFileSync(file, "utf8")); } catch (_) { j = {}; }
    j.projects = j.projects || {};
    for (const k of keys) j.projects[k] = Object.assign({}, j.projects[k], { hasTrustDialogAccepted: true });
    fs.writeFileSync(file, JSON.stringify(j, null, 2), { mode: 0o600 });
  ' "$(_tl3_cfg_np "$_TL3_CFG_DIR")/.claude.json" "${keys[@]}"
}

# tl3_cfg_transcript <session-id> — the session's transcript under the fixture projects dir, or empty.
tl3_cfg_transcript() {
  [[ -n "${_TL3_CFG_DIR:-}" ]] || return 1
  find "$_TL3_CFG_DIR/projects" -maxdepth 2 -name "${1:?tl3_cfg_transcript: session id required}.jsonl" -type f 2>/dev/null | head -n 1
}
