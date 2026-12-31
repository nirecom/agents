# Sourced by tests/install/feature-3228-nightly-jobs-schedule.sh after its top-level pins: the scheduler stubs, sched
# and the assertion helpers every case fragment uses. Uses the dispatcher's ROOT, SCHED, NODE_REAL, BASH_PIN, OLD, NEW.

# The stubs shadow uname / launchctl / systemctl / crontab; each logs its argv to $STUB_LOG.
# STUB_FAIL_OLD=1 makes launchctl / systemctl fail on any argv naming audit-test-debt, and crontab fail
# on every write (stdin or file), so removing the old job cannot succeed.
STUB="$ROOT/stub"
mkdir -p "$STUB"
cat >"$STUB/uname" <<'EOF'
#!/usr/bin/env bash
printf "%s\n" "$STUB_UNAME"
EOF
cat >"$STUB/launchctl" <<'EOF'
#!/usr/bin/env bash
echo "launchctl $*" >>"$STUB_LOG"
if [ "${STUB_FAIL_OLD:-0}" = 1 ]; then case "$*" in *audit-test-debt*) echo "launchctl: stub failure" >&2; exit 5 ;; esac; fi
exit 0
EOF
cat >"$STUB/systemctl" <<'EOF'
#!/usr/bin/env bash
echo "systemctl $*" >>"$STUB_LOG"
case " $* " in *" show-environment "*) exit "$STUB_SYSTEMD" ;; esac
if [ "${STUB_FAIL_OLD:-0}" = 1 ]; then case "$*" in *audit-test-debt*) echo "systemctl: stub failure" >&2; exit 5 ;; esac; fi
exit 0
EOF
cat >"$STUB/crontab" <<'EOF'
#!/usr/bin/env bash
echo "crontab $*" >>"$STUB_LOG"
case "${1:-}" in
  -l) if [ -f "$STUB_CRON" ]; then cat "$STUB_CRON"; exit 0; fi; echo "no crontab for user" >&2; exit 1 ;;
esac
if [ "${STUB_FAIL_OLD:-0}" = 1 ]; then cat >/dev/null; echo "crontab: stub failure" >&2; exit 5; fi
case "${1:-}" in
  -r) rm -f "$STUB_CRON"; exit 0 ;;
  ""|-) cat >"$STUB_CRON"; exit 0 ;;
  *) if [ -f "$1" ]; then cp "$1" "$STUB_CRON"; exit 0; fi; exit 1 ;;
esac
EOF
chmod +x "$STUB"/*

# sched <branch-dir> <uname> <systemd-rc> [args...] — runs the installer with HOME and the stubs of that branch.
# STUB_FAIL_OLD comes from the caller's environment (default 0); SCHED_RUN runs a copy of the script instead.
# Node knobs from the caller: SCHED_NODE (default NODE_REAL; SCHED_NODE_UNSET=1 unsets NIGHTLY_JOBS_NODE),
# SCHED_FNM_DIR / SCHED_FNM_MULTI (FNM_DIR / FNM_MULTISHELL_PATH, else unset), SCHED_PATH_HEAD (put first on PATH),
# SCHED_STATE (AGENTS_STATE_DIR, default <branch-dir>/state). #2488: SCHED_BASH (NIGHTLY_JOBS_BASH, default BASH_PIN);
# AGENTS_BASH_PATH is always unset (the nightly run-all running this test exports it).
sched() {
  local d="$1" un="$2" sd="$3"
  shift 3
  ( export HOME="$d/home" PATH="$STUB:${SCHED_PATH_HEAD:+$SCHED_PATH_HEAD:}$PATH" STUB_UNAME="$un" STUB_SYSTEMD="$sd" STUB_LOG="$d/log" STUB_CRON="$d/crontab" STUB_FAIL_OLD="${STUB_FAIL_OLD:-0}"
    export AGENTS_STATE_DIR="${SCHED_STATE:-$(pmform "$d/state")}" NIGHTLY_JOBS_NODE="${SCHED_NODE:-$NODE_REAL}"
    export NIGHTLY_JOBS_BASH="${SCHED_BASH:-$BASH_PIN}"
    unset FNM_DIR FNM_MULTISHELL_PATH AGENTS_BASH_PATH
    if [ "${SCHED_NODE_UNSET:-0}" = 1 ]; then unset NIGHTLY_JOBS_NODE; fi
    if [ -n "${SCHED_FNM_DIR:-}" ]; then export FNM_DIR="$SCHED_FNM_DIR"; fi
    if [ -n "${SCHED_FNM_MULTI:-}" ]; then export FNM_MULTISHELL_PATH="$SCHED_FNM_MULTI"; fi
    run_with_timeout 120 bash "${SCHED_RUN:-$SCHED}" "$@" ) >>"$d/out" 2>&1
}
# copy_sched <checkout> — the script and, #3380, the lib/ beside it that holds its node resolver, for SCHED_RUN.
copy_sched() {
  cp "$SCHED" "$1/$SCHED_REL"
  if [ -d "$(dirname "$SCHED")/lib" ]; then cp -r "$(dirname "$SCHED")/lib" "$(dirname "$1/$SCHED_REL")/"; fi
}
branch() { mkdir -p "$ROOT/$1/home"; : >"$ROOT/$1/log"; : >"$ROOT/$1/out"; printf '%s' "$ROOT/$1"; }
count() { local n; n="$(find "$1" -maxdepth 1 -name "$2" 2>/dev/null | wc -l | tr -d ' ')"; printf '%s' "${n:-0}"; }
ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$2] got=[$3]"; fi; }
nz() { if [ "$2" -ne 0 ]; then pass "$1"; else fail "$1" "want a non-zero exit, got 0"; fi; }
ready() { [ -f "$SCHED" ] && return 0; fail "$1" "not implemented: $SCHED_REL"; return 1; }
has() { if grep -qE "$2" "$1" 2>/dev/null; then echo 1; else echo 0; fi; }
has_text() { if [[ $1 == *"$2"* ]]; then echo 1; else echo 0; fi; }
lines_with() { local n; n="$(grep -c "$1" "$2" 2>/dev/null)"; printf '%s' "${n:-0}"; }
CLI_ABS="$SCRIPT_CHECKOUT_ROOT/bin/nightly-jobs"
CLI_ABS_M="$(command -v cygpath >/dev/null 2>&1 && cygpath -m "$CLI_ABS" || printf '%s' "$CLI_ABS")"
# names_cli <text> — 1 when <text> holds this checkout's absolute bin/nightly-jobs (either path form), else 0.
names_cli() { if printf '%s' "$1" | grep -qF -e "$CLI_ABS" -e "$CLI_ABS_M"; then echo 1; else echo 0; fi; }

# The old #2488 artifacts, written exactly as install/linux/audit-test-debt-schedule.sh wrote them.
seed_old_launchd() { mkdir -p "$1/home/Library/LaunchAgents"; printf '<plist><dict><key>Label</key><string>agents.audit-test-debt</string></dict></plist>\n' >"$1/home/Library/LaunchAgents/agents.audit-test-debt.plist"; }
seed_old_systemd() { local u="$1/home/.config/systemd/user"; mkdir -p "$u"; printf '[Service]\nExecStart="/xroot/bin/audit-test-debt"\n' >"$u/audit-test-debt.service"; printf '[Timer]\nOnCalendar=*-*-* 03:00:00\n' >"$u/audit-test-debt.timer"; }
seed_old_cron() { printf "0 3 * * * cd '/xroot' && '/xroot/bin/audit-test-debt' >>'/xroot/audit-test-debt.log' 2>&1 # agents:audit-test-debt\n" >>"$1/crontab"; }
# old_cron_lines <crontab> — lines ending in the old job's own tag `# agents:audit-test-debt`. A bare audit-test-debt
# also hits the new nightly-jobs line whenever the checkout path holds that word (this #2488 worktree does).
old_cron_lines() { lines_with "# agents:$OLD[[:space:]]*\$" "$1"; }

# forms <path> — <path> lower-cased in each of git-bash's path forms, one per line.
forms() {
  local p="$1"
  printf '%s\n' "${p,,}"
  if command -v cygpath >/dev/null 2>&1; then local m u; m="$(cygpath -m "$p")"; u="$(cygpath -u "$p")"; printf '%s\n%s\n' "${m,,}" "${u,,}"; fi
}
# holds <text> <path> — 1 when <text> contains <path> in any path form.
holds() { local t="${1,,}" f; while IFS= read -r f; do [[ -n $f && $t == *"$f"* ]] && { echo 1; return; }; done < <(forms "$2"); echo 0; }
# same <value> <path> — 1 when <value> equals <path> in some path form.
same() { local v="${1,,}" f; while IFS= read -r f; do [[ $v == "$f" ]] && { echo 1; return; }; done < <(forms "$2"); echo 0; }
AD="$ROOT/other-agents"
mkdir -p "$AD/bin"

# cron_run <branch-dir> — runs the registered cron command (schedule and marker stripped) under sh -c, as cron would.
cron_run() {
  local d="$1" line cmd
  line="$(grep "# agents:$NEW" "$d/crontab" 2>/dev/null)"
  [ -n "$line" ] || { echo "cron_run: no nightly-jobs cron line" >>"$d/out"; return 1; }
  cmd="${line#0 3 \* \* \* }"
  cmd="${cmd% # agents:$NEW}"
  ( cd "$ROOT" || exit 97; export HOME="$d/home" CRON_RUN_MARK="$d/ran"; run_with_timeout 30 sh -c "$cmd" ) >>"$d/out" 2>&1
}
# cron_ran <branch-dir> <dir> — the cron command ran to the end, the stub CLI ran, and it ran in <dir>.
cron_ran() {
  local d="$1" dir="$2" rc
  cron_run "$d"; rc=$?
  ck "$3: the cron command finishes (rc 0)" "0" "$rc"
  ck "$3: the stub bin/nightly-jobs ran" "yes" "$([ -f "$d/ran" ] && echo yes || echo no)"
  ck "$3: it ran in the checkout holding the quote" "1" "$(same "$(cat "$d/ran" 2>/dev/null)" "$dir")"
}
