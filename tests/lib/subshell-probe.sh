# shellcheck shell=bash
# Tests: tests/lib/subshell-probe.sh
# Tags: test-infrastructure, performance, shared-lib, scope:common
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "subshell-probe.sh: source only" >&2; exit 1; fi
# tests/lib/subshell-probe.sh — counts the subshells bash creates, `$(builtin)` included, which a
# PATH shim cannot see (#2455). A DEBUG trap (inherited through `set -T`) logs one `<file>:<line>`
# per subshell, at its first command. Not seen: a subshell that runs no command, e.g. `$(<file)`.
# In this shell: subshell_probe_on <log>; <calls>; subshell_probe_off; subshell_probe_count <log>.
# In a child bash: BASH_ENV=<this file> SUBSHELL_PROBE_LOG=<log> bash <script>. Bash 3.2 compatible.

subshell_probe_on() {
  SUBSHELL_PROBE_LOG="$1"
  : >>"$SUBSHELL_PROBE_LOG"
  _SSP_LEVEL="$BASH_SUBSHELL"
  set -T
  # The level a subshell raises stays inside it, so each subshell logs exactly once.
  trap '[ "$BASH_SUBSHELL" -le "${_SSP_LEVEL:-0}" ] || { _SSP_LEVEL="$BASH_SUBSHELL"; printf "%s:%s\n" "${BASH_SOURCE[0]-}" "$LINENO" >>"$SUBSHELL_PROBE_LOG"; }' DEBUG
}

subshell_probe_off() { trap - DEBUG; set +T; }

# subshell_probe_count <log> — the subshells logged so far, in SUBSHELL_PROBE_N; fork-free.
subshell_probe_count() {
  local _ssp_line
  SUBSHELL_PROBE_N=0
  while IFS= read -r _ssp_line; do SUBSHELL_PROBE_N=$((SUBSHELL_PROBE_N + 1)); done <"$1"
}

if [ -n "${SUBSHELL_PROBE_LOG:-}" ]; then subshell_probe_on "$SUBSHELL_PROBE_LOG"; fi
