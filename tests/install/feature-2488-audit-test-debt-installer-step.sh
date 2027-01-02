#!/usr/bin/env bash
# tests/install/feature-2488-audit-test-debt-installer-step.sh
# Tests: install/linux/cron-jobs.sh, install.sh
# Tags: TL2, scope:issue-specific, installer, scheduler, test-debt, test-lang-exception:text-only, cron-jobs, node-resolution, pwsh-not-required
# TL3 gap (what this test does NOT catch):
# - install.sh running this step on a real Linux / macOS host, the real reconcile, and the timer it registers firing
# Closest-to-action mitigation: run install.sh once per OS, then list the timer (crontab -l / systemctl --user list-timers / launchctl list).
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# The step runs `bin/cron-jobs reconcile --from installer` of the main checkout (AGENTS_MAIN_ROOT, else the parent of
# git's common dir), never a linked worktree's (#2488, #3383). Exit 3 (nothing changed for now) is a success that shows
# its reason; every other non-zero exit, and no node, fails the step. bin/cron-jobs is a stand-in that records its call.
# Mirror of feature-2488-audit-test-debt-installer-step.Tests.ps1.

ROOT="$(make_tmp)"
readonly ROOT
trap 'rm -rf "$ROOT"' EXIT
harness_isolate "$ROOT/iso"
export CLAUDE_TRANSCRIPT_BASE_DIR="$ROOT/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR" "$ROOT/neutral" "$ROOT/stub"
unset CLAUDE_CODE_SESSION_ID XDG_CONFIG_HOME GIT_DIR GIT_WORK_TREE FNM_DIR FNM_MULTISHELL_PATH NVM_DIR
unset AUDIT_TEST_DEBT_SCHEDULE RUN_AUDIT_TEST_DEBT RUN_QCD_KPI CRON_JOBS_SCHEDULE CRON_JOBS_NODE CRON_JOBS_BASH
STEP_REL="install/linux/cron-jobs.sh"
pmform() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

# Scheduler commands that only record: the step leaves the scheduler to reconcile.
printf '#!/usr/bin/env bash\nprintf "%%s\\n" Linux\n' >"$ROOT/stub/uname"
for t in crontab systemctl launchctl; do
  printf '#!/usr/bin/env bash\necho "%s $*" >>"$FAKE_SCHED"\nexit 1\n' "$t" >"$ROOT/stub/$t"
done
chmod +x "$ROOT/stub"/*

# no_node_path — PATH without any node: a directory holding one is replaced by links to everything else in it
# (Windows: just dropped, no system tool lives beside node there).
no_node_path() {
  local d f out="" n=0 IFS=':'
  for d in $PATH; do
    if [ -e "$d/node" ] || [ -e "$d/node.exe" ]; then
      command -v cygpath >/dev/null 2>&1 && continue
      n=$((n+1)); mkdir -p "$ROOT/shadow$n"
      for f in "$d"/*; do case "${f##*/}" in node|nodejs) ;; *) ln -s "$f" "$ROOT/shadow$n/" 2>/dev/null ;; esac; done
      d="$ROOT/shadow$n"
    fi
    out="${out:+$out:}$d"
  done
  printf '%s' "$out"
}

# tree <dir> <name> — a checkout copy holding the step and a stand-in bin/cron-jobs; tree-name tells which one ran.
tree() {
  local d="$1"
  mkdir -p "$d/install/linux" "$d/bin/lib" "$d/hooks/lib"
  cp "$SCRIPT_CHECKOUT_ROOT/$STEP_REL" "$d/$STEP_REL" 2>/dev/null
  if [ -d "$SCRIPT_CHECKOUT_ROOT/install/linux/lib" ]; then cp -r "$SCRIPT_CHECKOUT_ROOT/install/linux/lib" "$d/install/linux/"; fi
  cp "$SCRIPT_CHECKOUT_ROOT/bin/lib/main-worktree.sh" "$d/bin/lib/"
  cp "$SCRIPT_CHECKOUT_ROOT/hooks/lib/main-worktree.js" "$SCRIPT_CHECKOUT_ROOT/hooks/lib/git-common-dir.js" "$d/hooks/lib/"
  printf '%s' "$2" >"$d/tree-name"
  cat >"$d/bin/cron-jobs" <<'EOF'
#!/usr/bin/env node
const fs = require("fs"), path = require("path");
const tree = fs.readFileSync(path.join(__dirname, "..", "tree-name"), "utf8");
fs.appendFileSync(process.env.FAKE_CALLS, [tree, ...process.argv.slice(2)].join(" ") + "\n");
console.log("stand-in reason: " + process.env.FAKE_EXIT);
process.exit(Number(process.env.FAKE_EXIT));
EOF
  chmod +x "$d/bin/cron-jobs"
}
MAIN="$ROOT/main checkout"
tree "$MAIN" main
MSTEP="$MAIN/$STEP_REL"

# step <branch> <exit code of the stand-in> <step-path> <env args...> — runs the step from a neutral CWD; its output
# goes to $D/out, the stand-in's calls to $D/calls.
step() {
  D="$ROOT/$1"
  local code="$2" s="$3"
  shift 3
  mkdir -p "$D/home"
  ( cd "$ROOT/neutral" || exit 97
    run_with_timeout 60 env "$@" "HOME=$D/home" "USERPROFILE=$(pmform "$D/home")" "AGENTS_STATE_DIR=$(pmform "$D/state")" \
      "PATH=$ROOT/stub:${STEP_PATH:-$PATH}" "FAKE_SCHED=$D/sched" "FAKE_CALLS=$(pmform "$D/calls")" "FAKE_EXIT=$code" bash "$s" ) </dev/null >"$D/out" 2>&1
}
ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$2] got=[$3] out=$(tr '\n' ' ' <"${D:-/dev/null}/out" 2>/dev/null)"; fi; }
nz() { if [ "$2" -ne 0 ]; then echo yes; else echo no; fi; }
ready() { [ -f "$SCRIPT_CHECKOUT_ROOT/$STEP_REL" ] && return 0; fail "$1" "not implemented: $STEP_REL"; return 1; }
calls() { if [ -f "$D/calls" ]; then tr -d '\r' <"$D/calls" | paste -sd'|' -; else printf 'none'; fi; }
sched_calls() { if [ -f "$D/sched" ]; then paste -sd'|' - <"$D/sched"; else printf 'none'; fi; }
RECONCILE="reconcile --from installer"

case_begin "step-runs-reconcile-as-the-installer" "install/linux/cron-jobs.sh"
if ready "reconcile"; then
  ck "the old step is gone" "no" "$([ -e "$SCRIPT_CHECKOUT_ROOT/install/linux/audit-test-debt.sh" ] && echo yes || echo no)"
  step plain 0 "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN"; ck "exits 0" "0" "$?"
  ck "one reconcile call, as the installer" "main $RECONCILE" "$(calls)"
  step plain 0 "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN"; ck "a second run exits 0" "0" "$?"
  ck "a second run reconciles again" "main $RECONCILE|main $RECONCILE" "$(calls)"
  ck "the step itself asks the scheduler nothing" "none" "$(sched_calls)"
fi
case_end

case_begin "reconcile-exit-codes-map-to-the-step" "install/linux/cron-jobs.sh"
if ready "exit codes"; then
  while read -r code failed; do
    step "exit$code" "$code" "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN"
    ck "reconcile exit $code: the step fails" "$failed" "$(nz x "$?")"
    ck "reconcile exit $code: its reason is shown" "1" "$(grep -c "stand-in reason: $code\$" "$D/out")"
    ck "reconcile exit $code: called once" "main $RECONCILE" "$(calls)"
  done <<'TABLE'
1 yes
2 yes
3 no
70 yes
TABLE
fi
case_end

# The on / off switch moved to RUN_AUDIT_TEST_DEBT, which reconcile reads; the retired key decides nothing here.
case_begin "retired-schedule-key-is-ignored" "install/linux/cron-jobs.sh"
if ready "retired key"; then
  for v in off maybe; do
    step "key-$v" 0 "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN" "AUDIT_TEST_DEBT_SCHEDULE=$v"; ck "AUDIT_TEST_DEBT_SCHEDULE=$v: exits 0" "0" "$?"
    ck "AUDIT_TEST_DEBT_SCHEDULE=$v: still reconciles" "main $RECONCILE" "$(calls)"
  done
fi
case_end

case_begin "linked-worktree-reconciles-the-main-checkout" "install/linux/cron-jobs.sh"
if ready "linked worktree"; then
  REPO="$ROOT/main-repo"
  LINKED="$ROOT/linked-wt"
  tree "$REPO" repo-main
  harness_git_init "$REPO"
  git -C "${REPO:?}" add -A 2>/dev/null
  git -C "${REPO:?}" -c user.name=t -c user.email=t@example.invalid commit -qm fixture
  git -C "${REPO:?}" worktree add -q --detach "$LINKED" HEAD 2>/dev/null
  printf 'linked' >"$LINKED/tree-name"
  step linked 0 "$LINKED/$STEP_REL" -u AGENTS_MAIN_ROOT; ck "the worktree's step exits 0" "0" "$?"
  ck "the main checkout's bin/cron-jobs ran, not the worktree's" "repo-main $RECONCILE" "$(calls)"
fi
case_end

case_begin "no-main-checkout-fails" "install/linux/cron-jobs.sh"
if ready "no main checkout"; then
  step nomain 0 "$MSTEP" -u AGENTS_MAIN_ROOT "GIT_CEILING_DIRECTORIES=$ROOT"
  ck "neither AGENTS_MAIN_ROOT nor a git checkout: the step fails" "yes" "$(nz x "$?")"
  ck "nothing ran" "none none" "$(calls) $(sched_calls)"
fi
case_end

case_begin "no-node-fails-and-changes-nothing" "install/linux/cron-jobs.sh"
if ready "no node"; then
  STEP_PATH="$(no_node_path)"
  ck "fixture: no node on that PATH" "no" "$(PATH="$STEP_PATH" bash -c 'command -v node >/dev/null && echo yes || echo no')"
  step nonode 0 "$MSTEP" "AGENTS_MAIN_ROOT=$MAIN"
  ck "the step fails" "yes" "$(nz x "$?")"
  unset STEP_PATH
  ck "the message names node" "yes" "$(grep -qiE '(^|[^a-z])node([^a-z]|$)' "$D/out" && echo yes || echo no)"
  ck "nothing ran and no state was written" "none none no" "$(calls) $(sched_calls) $([ -e "$D/state" ] || [ -e "$D/home/.agents" ] && echo yes || echo no)"
fi
case_end

# Static (text-only): running install.sh end to end installs real packages, so the entrypoint is read, not run.
# The call must be a live command line (not a comment) and come after the symlink step, so the timer
# lands on a host whose bin/ is already linked.
case_begin "install-sh-invokes-step" "install.sh"
D=""
ENTRY="$SCRIPT_CHECKOUT_ROOT/install.sh"
CALL_RE='^[[:space:]]*run_step .*"\$SCRIPT_CHECKOUT_ROOT/install/linux/cron-jobs\.sh"'
ck "install.sh calls install/linux/cron-jobs.sh once as a command" "1" "$(grep -cE "$CALL_RE" "$ENTRY")"
CALL_AT="$(grep -nE "$CALL_RE" "$ENTRY" | head -1 | cut -d: -f1)"
DOT_AT="$(grep -nE '^[[:space:]]*"\$SCRIPT_CHECKOUT_ROOT/install/linux/dotfileslink\.sh"' "$ENTRY" | head -1 | cut -d: -f1)"
ORDER="step_line=[$CALL_AT] dotfileslink_line=[$DOT_AT]"
if [ -n "$CALL_AT" ] && [ -n "$DOT_AT" ] && [ "$CALL_AT" -gt "$DOT_AT" ]; then ORDER="after"; fi
ck "install.sh calls the step after dotfileslink.sh" "after" "$ORDER"
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
