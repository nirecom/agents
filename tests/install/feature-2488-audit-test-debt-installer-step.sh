#!/usr/bin/env bash
# tests/install/feature-2488-audit-test-debt-installer-step.sh
# Tests: install/linux/audit-test-debt.sh, install.sh
# Tags: TL2, scope:issue-specific, installer, scheduler, test-debt, config-flag, test-lang-exception:text-only, nightly-jobs, node-resolution, install-marker
# TL3 gap (what this test does NOT catch):
# - install.sh running this step on a real Linux / macOS host and the real cron / systemd / launchd job firing
# Closest-to-action mitigation: run install.sh once per OS, then list the job (crontab -l / systemctl --user list-timers / launchctl list).
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# The installer step for the test debt audit schedule reads AUDIT_TEST_DEBT_SCHEDULE (default on) through
# bin/get-config-var --is-off: off unregisters, on / unset registers, any other value warns naming the value
# and exits 1 with neither, and a config failure fails the step. Since #3228 the step calls
# install/linux/nightly-jobs-schedule.sh (the #2488 schedule script is gone), so the job it registers runs the
# main checkout's bin/nightly-jobs (AGENTS_MAIN_ROOT, else the parent of git's common dir), never a linked
# worktree's. Every run goes through a copied tree with no .env, so the developer's own .env never picks the branch.

ROOT="$(make_tmp)"
readonly ROOT
trap 'rm -rf "$ROOT"' EXIT
harness_isolate "$ROOT/iso"
export CLAUDE_TRANSCRIPT_BASE_DIR="$ROOT/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset CLAUDE_CODE_SESSION_ID XDG_CONFIG_HOME AUDIT_TEST_DEBT_SCHEDULE GIT_DIR GIT_WORK_TREE
export NO_LOG=true
STEP_REL="install/linux/audit-test-debt.sh"
SCHED_REL="install/linux/nightly-jobs-schedule.sh"
OLD_SCHED_REL="install/linux/audit-test-debt-schedule.sh"
NEUTRAL="$ROOT/neutral"
mkdir -p "$NEUTRAL"
# #3228 reopen D6: the schedule script resolves node (NIGHTLY_JOBS_NODE first) and writes its install marker under
# AGENTS_STATE_DIR; both are pinned here, and step gives each branch its own state dir.
pmform() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
NIGHTLY_JOBS_NODE="$(command -v node)"
AGENTS_STATE_DIR="$(pmform "$ROOT/agents-state")"
export NIGHTLY_JOBS_NODE AGENTS_STATE_DIR

# Stubs: uname says Linux and systemctl --user is unusable, so the schedule falls back to the crontab file.
STUB="$ROOT/stub"
mkdir -p "$STUB"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" Linux\n' >"$STUB/uname"
printf '#!/usr/bin/env bash\nexit 1\n' >"$STUB/systemctl"
cat_crontab='#!/usr/bin/env bash
case "${1:-}" in
  -l) if [ -f "$STUB_CRON" ]; then cat "$STUB_CRON"; exit 0; fi; echo "no crontab for user" >&2; exit 1 ;;
  -r) rm -f "$STUB_CRON"; exit 0 ;;
  ""|-) cat >"$STUB_CRON"; exit 0 ;;
  *) if [ -f "$1" ]; then cp "$1" "$STUB_CRON"; exit 0; fi; exit 1 ;;
esac
'
printf '%s' "$cat_crontab" >"$STUB/crontab"
chmod +x "$STUB"/*

# tree <dir> — a checkout copy holding the step, the schedule script, the CLI and the config-flag chain.
tree() {
  local d="$1"
  mkdir -p "$d/install/linux" "$d/bin" "$d/hooks"
  cp "$SCRIPT_CHECKOUT_ROOT/$STEP_REL" "$d/$STEP_REL" 2>/dev/null
  cp "$SCRIPT_CHECKOUT_ROOT/$SCHED_REL" "$d/$SCHED_REL"
  # #3380: the schedule script's node resolver lives in the lib/ beside it.
  if [ -d "$SCRIPT_CHECKOUT_ROOT/install/linux/lib" ]; then cp -r "$SCRIPT_CHECKOUT_ROOT/install/linux/lib" "$d/install/linux/"; fi
  cp "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" "$SCRIPT_CHECKOUT_ROOT/bin/nightly-jobs" "$SCRIPT_CHECKOUT_ROOT/bin/audit-test-debt" "$d/bin/"
  cp -r "$SCRIPT_CHECKOUT_ROOT/hooks/lib" "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-state" "$d/hooks/"
  # The schedule script runs this tree's bin/nightly-jobs --mark-installed, which needs its bin/lib modules.
  mkdir -p "$d/bin/lib"
  cp -r "$SCRIPT_CHECKOUT_ROOT/bin/lib/nightly-jobs" "$d/bin/lib/"
  # #2488: bin/lib/nightly-jobs/{run,bash}.js require ../bash-path (--resolve-bash); without it the schedule script
  # finds no bash and registers nothing. git-for-windows-locate.js comes with the hooks/lib copy above.
  cp "$SCRIPT_CHECKOUT_ROOT/bin/lib/bash-path.js" "$d/bin/lib/"
  rm -f "$d/.env" "$d/.env.local"
}
MAIN="$ROOT/main-tree"
tree "$MAIN"

# step <branch-dir> <step-path> [VAR=value ...] — runs the step from a neutral CWD; HOME and the crontab file are the branch's.
step() {
  local d="$1" s="$2"
  shift 2
  ( cd "$NEUTRAL" || exit 97
    run_with_timeout 120 env "$@" "HOME=$d/home" "PATH=$STUB:$PATH" "STUB_CRON=$d/crontab" "AGENTS_STATE_DIR=$(pmform "$d/state")" bash "$s" ) >"$d/out" 2>&1
}
branch() { mkdir -p "$ROOT/$1/home"; printf '%s' "$ROOT/$1"; }
ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$2] got=[$3] out=$(tr '\n' ' ' <"${D:-/dev/null}/out" 2>/dev/null)"; fi; }
ready() { [ -f "$SCRIPT_CHECKOUT_ROOT/$STEP_REL" ] && return 0; fail "$1" "not implemented: $STEP_REL"; return 1; }
jobs_in() { if [ -f "$1/crontab" ]; then grep -c '# agents:nightly-jobs' "$1/crontab"; else printf '0'; fi; }
old_jobs_in() { if [ -f "$1/crontab" ]; then grep -c '# agents:audit-test-debt' "$1/crontab"; else printf '0'; fi; }
# names <text> <dir> — 1 when <text> holds <dir>/bin/nightly-jobs in any of git-bash's path forms.
names() {
  local p="$2/bin/nightly-jobs" m u
  m="$(command -v cygpath >/dev/null 2>&1 && cygpath -m "$p" || printf '%s' "$p")"
  u="$(command -v cygpath >/dev/null 2>&1 && cygpath -u "$p" || printf '%s' "$p")"
  local t="${1,,}" f
  for f in "$p" "$m" "$u"; do [[ $t == *"${f,,}"* ]] && { echo 1; return; }; done
  echo 0
}
MSTEP="$MAIN/$STEP_REL"
# same_dir <value> <dir> — 1 when <value> equals <dir> in one of git-bash's path forms (case-insensitive), else 0.
same_dir() {
  local v="${1,,}" f
  [ -n "$v" ] || { echo 0; return; }
  for f in "$2" "$(command -v cygpath >/dev/null 2>&1 && cygpath -m "$2")" "$(command -v cygpath >/dev/null 2>&1 && cygpath -u "$2")"; do
    [[ -n $f && $v == "${f,,}" ]] && { echo 1; return; }
  done
  echo 0
}

case_begin "config-branches" "install/linux/audit-test-debt.sh"
if ready "config branches"; then
  ck "fixture: the tree holds no #2488 schedule script" "no" "$([ -e "$MAIN/$OLD_SCHED_REL" ] && echo yes || echo no)"
  D="$(branch unset)"
  step "$D" "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN"; ck "unset: exits 0" "0" "$?"
  ck "unset: registers one job" "1" "$(jobs_in "$D")"
  ck "unset: the job names the main checkout's bin/nightly-jobs" "1" "$(names "$(cat "$D/crontab" 2>/dev/null)" "$MAIN")"
  D="$(branch on)"
  printf '0 1 * * * /usr/bin/keep-me\n' >"$D/crontab"
  printf "0 3 * * * cd '/xroot' && '/xroot/bin/audit-test-debt' >>'/xroot/audit-test-debt.log' 2>&1 # agents:audit-test-debt\n" >>"$D/crontab"
  step "$D" "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN" AUDIT_TEST_DEBT_SCHEDULE=on; ck "on: first run exits 0" "0" "$?"
  step "$D" "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN" AUDIT_TEST_DEBT_SCHEDULE=on; ck "on: second run exits 0" "0" "$?"
  ck "on: two runs leave one job" "1" "$(jobs_in "$D")"
  ck "on: the #2488 audit-test-debt job is gone" "0" "$(old_jobs_in "$D")"
  ck "on: the job names the main checkout's bin/nightly-jobs" "1" "$(names "$(cat "$D/crontab" 2>/dev/null)" "$MAIN")"
  step "$D" "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN" AUDIT_TEST_DEBT_SCHEDULE=off; ck "off: exits 0" "0" "$?"
  ck "off: removes the job" "0" "$(jobs_in "$D")"
  ck "off: keeps the unrelated line" "1" "$(grep -c 'keep-me' "$D/crontab" 2>/dev/null)"
  step "$D" "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN" AUDIT_TEST_DEBT_SCHEDULE=off; ck "off with no job: exits 0" "0" "$?"
fi
case_end

case_begin "invalid-value-warns" "install/linux/audit-test-debt.sh"
if ready "invalid value"; then
  BAD="maybe-$$"
  D="$(branch bad-kept)"
  step "$D" "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN" AUDIT_TEST_DEBT_SCHEDULE=on
  step "$D" "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN" "AUDIT_TEST_DEBT_SCHEDULE=$BAD"; ck "an invalid value exits 1" "1" "$?"
  ck "the warning names the value" "1" "$(grep -cF -- "$BAD" "$D/out" | awk '{print ($1 > 0)}')"
  ck "an invalid value does not unregister" "1" "$(jobs_in "$D")"
  D="$(branch bad-fresh)"
  step "$D" "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN" "AUDIT_TEST_DEBT_SCHEDULE=$BAD"; ck "an invalid value on a fresh host exits 1" "1" "$?"
  ck "an invalid value does not register" "0" "$(jobs_in "$D")"
fi
case_end

case_begin "linked-worktree-registers-main" "install/linux/audit-test-debt.sh"
if ready "linked worktree"; then
  REPO="$ROOT/main-repo"
  tree "$REPO"
  harness_git_init "$REPO"
  git -C "$REPO" add -A 2>/dev/null
  git -C "$REPO" -c user.name=t -c user.email=t@example.invalid commit -qm fixture
  WT="$ROOT/linked-wt"
  git -C "$REPO" worktree add -q --detach "$WT" HEAD 2>/dev/null
  D="$(branch linked)"
  step "$D" "$WT/$STEP_REL" -u AGENTS_MAIN_ROOT AUDIT_TEST_DEBT_SCHEDULE=on; ck "the worktree's step exits 0" "0" "$?"
  ck "it registers one job" "1" "$(jobs_in "$D")"
  ck "the job names the main checkout's bin/nightly-jobs" "1" "$(names "$(cat "$D/crontab" 2>/dev/null)" "$REPO")"
  ck "the job does not name the linked worktree" "0" "$(names "$(cat "$D/crontab" 2>/dev/null)" "$WT")"
fi
case_end

case_begin "config-failure-fails" "install/linux/audit-test-debt.sh"
if ready "config failure"; then
  BROKEN="$ROOT/broken-tree"
  tree "$BROKEN"
  rm -f "$BROKEN/hooks/lib/config-flag.js"
  D="$(branch broken)"
  step "$D" "$BROKEN/$STEP_REL" "AGENTS_MAIN_ROOT=$BROKEN" AUDIT_TEST_DEBT_SCHEDULE=on
  RC=$?
  if [ "$RC" -ne 0 ]; then pass "a config failure fails the step (rc=$RC)"; else fail "a config failure fails the step" "rc=0"; fi
  ck "a config failure registers nothing" "0" "$(jobs_in "$D")"
fi
case_end

# #3228 reopen D1/D2/D4 through the step: a registered job leaves the install marker in the branch's state dir; a
# node the schedule script cannot resolve fails the step and leaves the old #2488 line untouched.
case_begin "node-resolution-through-the-step" "install/linux/audit-test-debt.sh"
if ready "node resolution"; then
  D="$(branch node-ok)"
  step "$D" "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN" AUDIT_TEST_DEBT_SCHEDULE=on; ck "on: exits 0" "0" "$?"
  ck "on: the install marker is written" "yes" "$([ -f "$D/state/logs/nightly-install.json" ] && echo yes || echo no)"
  BAKED="$(grep '# agents:nightly-jobs' "$D/crontab" 2>/dev/null | sed -n "s/^.* PATH='\([^']*\)'.*\$/\1/p")"
  ck "on: the baked PATH leads with dirname of NIGHTLY_JOBS_NODE" "1" "$(same_dir "${BAKED%%:*}" "$(dirname "$NIGHTLY_JOBS_NODE")")"
  D="$(branch node-bad)"
  printf "0 3 * * * cd '/xroot' && '/xroot/bin/audit-test-debt' >>'/xroot/audit-test-debt.log' 2>&1 # agents:audit-test-debt\n" >"$D/crontab"
  step "$D" "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN" AUDIT_TEST_DEBT_SCHEDULE=on "NIGHTLY_JOBS_NODE=$ROOT/no-such-node"
  RC=$?
  if [ "$RC" -ne 0 ]; then pass "an unresolvable node fails the step (rc=$RC)"; else fail "an unresolvable node fails the step" "rc=0"; fi
  ck "an unresolvable node registers nothing" "0" "$(jobs_in "$D")"
  ck "an unresolvable node leaves the old line" "1" "$(old_jobs_in "$D")"
  ck "the output names NIGHTLY_JOBS_NODE" "1" "$(grep -c 'NIGHTLY_JOBS_NODE' "$D/out" | awk '{print ($1 > 0)}')"
fi
case_end

# Static (text-only): running install.sh end to end installs real packages, so the entrypoint is read, not run.
# The call must be a live command line (not a comment) and come after the symlink step, so the job
# lands on a host whose bin/ is already linked.
case_begin "install-sh-invokes-step" "install.sh"
D=""
ENTRY="$SCRIPT_CHECKOUT_ROOT/install.sh"
CALL_RE='^[[:space:]]*run_step .*"\$SCRIPT_CHECKOUT_ROOT/install/linux/audit-test-debt\.sh"'
CALLS="$(grep -cE "$CALL_RE" "$ENTRY")"
ck "install.sh calls install/linux/audit-test-debt.sh once as a command" "1" "$CALLS"
CALL_AT="$(grep -nE "$CALL_RE" "$ENTRY" | head -1 | cut -d: -f1)"
DOT_AT="$(grep -nE '^[[:space:]]*"\$SCRIPT_CHECKOUT_ROOT/install/linux/dotfileslink\.sh"' "$ENTRY" | head -1 | cut -d: -f1)"
ORDER="step_line=[$CALL_AT] dotfileslink_line=[$DOT_AT]"
if [ -n "$CALL_AT" ] && [ -n "$DOT_AT" ] && [ "$CALL_AT" -gt "$DOT_AT" ]; then ORDER="after"; fi
ck "install.sh calls the step after dotfileslink.sh" "after" "$ORDER"
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
