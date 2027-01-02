#!/usr/bin/env bash
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "pins.sh: source only" >&2; exit 1; fi
# The real node and bash the timer registration tests bake (#3228, #2488, #3383): NODE_REAL and BASH_PIN, exported
# as CRON_JOBS_NODE / CRON_JOBS_BASH. Windows pins Git's bin/bash.exe (the MINGW64 one), never usr/bin/bash.exe.

pmform() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

# git_bash_pin — the first <root>/bin/bash.exe (mixed form), roots in hooks/lib/git-for-windows-locate.js order:
# CLAUDE_CODE_GIT_BASH_PATH, each PATH dir .../cmd holding git.exe, then %ProgramFiles%/Git; last, three dirs above
# `git --exec-path`. Paths stay in Windows form: `cygpath -u` maps the Git root to / (pin //bin/bash.exe).
git_bash_pin() {
  local c d e old_ifs="$IFS"
  local -a cands=()
  if [ -n "${CLAUDE_CODE_GIT_BASH_PATH:-}" ]; then
    d="$(dirname "$(cygpath -m "$CLAUDE_CODE_GIT_BASH_PATH")")"
    case "$d" in */usr/bin) cands+=("${d%/usr/bin}") ;; */bin) cands+=("${d%/bin}") ;; esac
  fi
  IFS=:
  for e in $PATH; do
    case "${e%/}" in */cmd) [ -f "${e%/}/git.exe" ] && cands+=("$(cygpath -m "$(dirname "${e%/}")")") ;; esac
  done
  IFS="$old_ifs"
  [ -n "${ProgramFiles:-}" ] && cands+=("$(cygpath -m "$ProgramFiles")/Git")
  d="$(cygpath -m "$(git --exec-path)")"
  cands+=("$(dirname "$(dirname "$(dirname "$d")")")")
  for c in "${cands[@]}"; do
    if [ -f "$c/bin/bash.exe" ]; then printf '%s' "$c/bin/bash.exe"; return 0; fi
  done
  return 1
}
if command -v cygpath >/dev/null 2>&1; then
  BASH_PIN="$(git_bash_pin)" || BASH_PIN="$(pmform "$(command -v bash)")"
else
  BASH_PIN="$(command -v bash)"
fi
NODE_REAL="$(command -v node)"
export CRON_JOBS_NODE="$NODE_REAL" CRON_JOBS_BASH="$BASH_PIN"
# The runner that starts the nightly test run exports these; a schedule test never inherits them.
unset AGENTS_BASH_PATH CRON_JOBS_RUN_ID CRON_JOBS_SCHEDULE
