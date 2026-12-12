# shellcheck shell=bash
# tests/bin/feature-3088-baseline-carry/_lib.sh
# Tests: bin/run-tests-baseline
# Tags: run-tests, baseline, carry, helpers, scope:issue-specific, pwsh-not-required, TL2
# Shared setup of the tests/bin/feature-3088-baseline-carry-*.sh entrypoints: the feature-2431 helpers
# (TMPROOT, isolation, seed_failing, read_step_field, mk_fixture_repo), a CLI runner that takes env
# overrides, a probe of the recorded attempted marks, and the fixture-launcher repo builder.
# Sourced after tests/lib/harness.sh; never run standalone.

: "${SCRIPT_CHECKOUT_ROOT:?the entrypoint sets SCRIPT_CHECKOUT_ROOT before sourcing _lib.sh}"
command -v node >/dev/null 2>&1 || { echo "SKIP: node not available"; exit 77; }
command -v git  >/dev/null 2>&1 || { echo "SKIP: git not available";  exit 77; }
CRB_2431_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline"
# helpers.sh sets readonly TMPROOT and resets PASS/FAIL, so it must not load twice.
if [ -z "${FIXTURE_TPL_DIR:-}" ]; then
  # shellcheck source=../feature-2431-run-tests-baseline/helpers.sh
  . "$CRB_2431_DIR/helpers.sh"
  # shellcheck source=../feature-2431-run-tests-baseline/cli.sh
  . "$CRB_2431_DIR/cli.sh"
fi

# Every budget knob is the code's default unless a run pins it.
unset RTB_BUDGET_TOTAL RUN_ALL_TIMEOUT_SECONDS RUN_ALL_PARALLEL
# #3071: the live layers take a 20 s reserve; off keeps the old budget boundaries.
export RUN_TESTS_BASELINE_DECIDE_LIVE=off
mkdir -p "$TMPROOT/transcripts"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPROOT/transcripts"

CRB_PRE="tests/bin/test-preexisting.sh"
CRB_SLP="tests/bin/test-sleep.sh"
CRB_DISCARD="run-tests-baseline: prior classification discarded (head/base changed or unresolved)"

# crb_run <cache> <repo> <sid> [VAR=val...] [-- flags...] — the CLI with --per-test-timeout 1 unless
# flags are given; VAR=val reaches the child only. Sets RTB_CLI_RC / RTB_CLI_OUT (stdout+stderr).
crb_run() {
  local cache="$1" repo="$2" sid="$3"; shift 3
  local -a envs=() flags=()
  while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do envs+=("$1"); shift; done
  [ "$#" -eq 0 ] || shift
  flags=("$@")
  [ "${#flags[@]}" -gt 0 ] || flags=(--per-test-timeout 1)
  RTB_CLI_RC=0
  RTB_CLI_OUT="$(cd "$TMPROOT" && run_with_timeout 120 env RUN_ALL_CACHE_DIR="$cache" ${envs[@]+"${envs[@]}"} \
    bash "$BASELINE_CLI" --session "$sid" --worktree "$repo" "${flags[@]}" 2>&1)" || RTB_CLI_RC=$?
  # decide corpus (2): a run that reached the hand-off leaves unrecorded=0 in the divergence log.
  adl_check "decide-shadow ($sid)" "$RTB_CLI_OUT" "$cache"
}

# crb_drop_caches <cache> — the branch cache and the baseline ledger go, so a test that is not
# carried must launch again (a cache hit prints no `branch re-run:` line and would hide it).
crb_drop_caches() { rm -rf "$1"/branch.v2.*.seg "$1/baseline"; }

# crb_att <sid> — one `<path>=<attempted>` line per recorded entry of run_tests.baseline_classification
# (attempted as recorded: true/false, or `missing` when the entry has no such field), or `(absent)`.
CRB_ATT_JS="$TMPROOT/crb-att.js"
printf '%s\n' '"use strict";' \
  'try {' \
  '  const s = require(process.argv[2] + "/hooks/workflow-state").readState(process.argv[3]);' \
  '  const bc = s && s.steps && s.steps.run_tests && s.steps.run_tests.baseline_classification;' \
  '  const es = bc && Array.isArray(bc.entries) ? bc.entries : null;' \
  '  if (!es) { process.stdout.write("(absent)"); process.exit(0); }' \
  '  process.stdout.write(es.map((e) => e.path + "=" + (typeof e.attempted === "boolean" ? e.attempted : "missing")).join("\n"));' \
  '} catch (err) { process.stdout.write("(absent)"); }' >"$CRB_ATT_JS"
crb_att() { run_with_timeout 15 node "$(np "$CRB_ATT_JS")" "$AGENTS_WIN" "$1" 2>/dev/null || echo "(absent)"; }

# crb_att_is <label> <sid> <path> <true|false> — the recorded attempted mark of <path>.
crb_att_is() {
  local got
  got="$(crb_att "$2")"
  if printf '%s\n' "$got" | grep -qxF "$3=$4"; then
    pass "$1"
  else
    fail "$1: want $3=$4 in the recorded entries; got [$(printf '%s' "$got" | tr '\n' '|')] rc=$RTB_CLI_RC"
  fi
}

crb_has() { case "$RTB_CLI_OUT" in *"$2"*) pass "$1" ;; *) fail "$1: missing [$2]; rc=$RTB_CLI_RC ($(cli_baseline_lines))" ;; esac; }
crb_lacks() { case "$RTB_CLI_OUT" in *"$2"*) fail "$1: unexpected [$2]; rc=$RTB_CLI_RC ($(cli_baseline_lines))" ;; *) pass "$1" ;; esac; }
crb_rc() { if [ "$RTB_CLI_RC" -eq "$2" ]; then pass "$1"; else fail "$1: want exit $2, got $RTB_CLI_RC ($(cli_baseline_lines)) out(tail): ${RTB_CLI_OUT: -600}"; fi; }

# crb_rerun_lines — the paths of the `branch re-run:` lines in RTB_CLI_OUT, in order, `|`-joined.
crb_rerun_lines() {
  printf '%s\n' "$RTB_CLI_OUT" | sed -n 's|^run-tests-baseline: branch re-run: \([^ ]*\) .*$|\1|p' | tr '\n' '|'
}

# crb_launcher_repo <repo> <ctl-dir> — mk_fixture_repo plus tests/bin/t-x.sh and t-y.sh (both exit 1)
# and a fixture launcher (<wt>/bin/lib/run-all-launch.sh, which rtb_exec_one prefers) on main, merged
# into feature. The launcher logs every call to <ctl-dir>/launch.log; t-y.sh, and t-x.sh once
# <ctl-dir>/x-nolaunch exists, fail before launch (exec-setup-failed); any other test is launched
# and times out at once. The control dir lives outside the repo, so toggling it leaves HEAD alone.
crb_launcher_repo() {
  local repo="$1" ctl="$2"
  mkdir -p "$ctl"
  mk_fixture_repo "$repo" >/dev/null || return 1
  git -C "$repo" checkout -q main
  printf '#!/usr/bin/env bash\n# %s\nexit 1\n' x >"$repo/tests/bin/t-x.sh"
  printf '#!/usr/bin/env bash\n# %s\nexit 1\n' y >"$repo/tests/bin/t-y.sh"
  chmod +x "$repo/tests/bin/t-x.sh" "$repo/tests/bin/t-y.sh"
  mkdir -p "$repo/bin/lib"
  printf '%s\n' \
    'run_all_exec() {' \
    "  local ctl='$ctl'" \
    '  printf "%s\n" "${1##*/}" >>"$ctl/launch.log"' \
    '  case "${1##*/}" in' \
    '    t-y.sh) RUN_ALL_EXEC_LAUNCHED=0; RUN_ALL_EXEC_STATE=FAIL; RUN_ALL_EXEC_RC=2; return 2 ;;' \
    '    t-x.sh) if [ -e "$ctl/x-nolaunch" ]; then RUN_ALL_EXEC_LAUNCHED=0; RUN_ALL_EXEC_STATE=FAIL; RUN_ALL_EXEC_RC=2; return 2; fi ;;' \
    '  esac' \
    '  RUN_ALL_EXEC_LAUNCHED=1; RUN_ALL_EXEC_STATE=TIMEOUT; RUN_ALL_EXEC_RC=124; return 124' \
    '}' >"$repo/bin/lib/run-all-launch.sh"
  git -C "$repo" add -A
  git -C "$repo" commit -q -m "carry fixture: t-x, t-y and a fixture launcher"
  git -C "$repo" checkout -q feature
  git -C "$repo" merge -q --no-edit main
}

# crb_split_launcher <branch|base> <ctl-dir> — a fixture launcher that logs `<side> <basename>` to
# <ctl-dir>/launch.log. Branch side: *-brfail.sh, or a test with <ctl-dir>/<basename>.brfail, fails
# before launch (exec-setup-failed); *-kill.sh dies by signal (ambiguous-exit-137); anything else
# fails with exit 1 (fails-alone, so the base decides). Base side: *-skip.sh is SKIP (skip-at-base,
# carried); anything else reports an unknown state (state-ODD-at-base, a re-run row). No test sleeps.
crb_split_launcher() {
  printf '%s\n' \
    'run_all_exec() {' \
    "  local side='$1' ctl='$2' b=\"\${1##*/}\"" \
    '  printf "%s %s\n" "$side" "$b" >>"$ctl/launch.log"' \
    '  RUN_ALL_EXEC_LAUNCHED=1' \
    '  case "$side:$b" in' \
    '    branch:*-brfail.sh) RUN_ALL_EXEC_LAUNCHED=0; RUN_ALL_EXEC_STATE=FAIL; RUN_ALL_EXEC_RC=2; return 2 ;;' \
    '    branch:*) if [ -e "$ctl/$b.brfail" ]; then RUN_ALL_EXEC_LAUNCHED=0; RUN_ALL_EXEC_STATE=FAIL; RUN_ALL_EXEC_RC=2; return 2; fi' \
    '      case "$b" in *-kill.sh) RUN_ALL_EXEC_STATE=FAIL; RUN_ALL_EXEC_RC=137; return 137 ;; esac' \
    '      RUN_ALL_EXEC_STATE=FAIL; RUN_ALL_EXEC_RC=1; return 1 ;;' \
    '    base:*-skip.sh) RUN_ALL_EXEC_STATE=SKIP; RUN_ALL_EXEC_RC=77; return 77 ;;' \
    '  esac' \
    '  RUN_ALL_EXEC_STATE=ODD; RUN_ALL_EXEC_RC=1; return 1' \
    '}'
}

# crb_split_repo <repo> <ctl-dir> <name>... — mk_fixture_repo plus tests/bin/<name> (exit 1) and the
# base launcher committed on main (CRB_SPLIT_OLD_BASE = that commit), one more main commit, main
# merged into feature, and the branch launcher committed on feature. The merge base is main's tip.
crb_split_repo() {
  local repo="$1" ctl="$2" n; shift 2
  mkdir -p "$ctl"; : >"$ctl/launch.log"
  mk_fixture_repo "$repo" >/dev/null || return 1
  git -C "$repo" checkout -q main
  for n in "$@"; do printf '#!/usr/bin/env bash\n# %s\nexit 1\n' "$n" >"$repo/tests/bin/$n"; done
  chmod +x "$repo"/tests/bin/*.sh
  mkdir -p "$repo/bin/lib"
  crb_split_launcher base "$ctl" >"$repo/bin/lib/run-all-launch.sh"
  git -C "$repo" add -A
  git -C "$repo" commit -q -m "split fixture: tests and the base launcher"
  CRB_SPLIT_OLD_BASE="$(git -C "$repo" rev-parse HEAD)"
  printf 'main2\n' >"$repo/main2.txt"
  git -C "$repo" add main2.txt
  git -C "$repo" commit -q -m "main moves on"
  git -C "$repo" checkout -q feature
  git -C "$repo" merge -q --no-edit main
  crb_split_launcher branch "$ctl" >"$repo/bin/lib/run-all-launch.sh"
  git -C "$repo" commit -q -am "split fixture: the branch launcher"
}

# crb_base_launches <ctl-dir> — the base-side launches in <ctl-dir>/launch.log, in order, `|`-joined.
crb_base_launches() { sed -n 's/^base //p' "$1/launch.log" 2>/dev/null | tr '\n' '|'; }

# crb_mb_kv <repo> <sid> <key> — one field of resolve-merge-base's kv output, as the CLI calls it.
crb_mb_kv() {
  (cd "$TMPROOT" && run_with_timeout 30 bash "$SCRIPT_CHECKOUT_ROOT/bin/resolve-merge-base.sh" \
    -C "$1" --session "$2" --format kv --no-fetch 2>/dev/null) | sed -n "s/^$3=//p" | head -n 1
}

# crb_seed_durations <cache> <repo> <rel> <secs> <STATE>... — duration-ledger rows through run-all.sh's
# writer (the eb_cli_seed form of feature-3047), so RTB_TIMEOUT_LEDGER holds <secs> for <rel>.
crb_seed_durations() {
  local cache="$1" repo="$2"; shift 2
  (cd "$repo" && export RUN_ALL_CACHE_DIR="$(np "$cache")" && run_with_timeout 30 bash -c '
. "$1" || exit 98
root="$(git -C "$2" rev-parse --show-toplevel)" || exit 97
shift 2
run_all_dur_writer_init "$root"
[ "$RUN_ALL_DUR_WRITE_OK" = 1 ] || exit 96
while [ "$#" -ge 3 ]; do
  run_all_dur_key_into "$root/$1" "$root" || exit 95
  run_all_dur_file_result_into "$3"
  run_all_dur_append "$RUN_ALL_DUR_KEY_OUT" "$2" "$RUN_ALL_DUR_FR_VERDICT" "$RUN_ALL_DUR_FR_TERM"
  shift 3
done' crb_seed_durations "$LEDGER_LIB" "$repo" "$@")
}

# crb_detail_is <label> <path> <class> <detail> — RTB_CLI_OUT reports <path> as <class> <detail>.
crb_detail_is() {
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qE "^BASELINE: $3[[:space:]]+$2[[:space:]]+$4"; then
    pass "$1"
  else
    fail "$1: want $2 $3 $4; rc=$RTB_CLI_RC ($(cli_baseline_lines))"
  fi
}
