#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3383-cron-jobs-schedule" ] || { echo "run through the feature-3383-cron-jobs-schedule entry" >&2; exit 1; }
# The uninstalled mark (~/.agents/cron-jobs/uninstalled.json): `register` looks right before and right after.

body_mark_before_register() {
  local bytes
  for bytes in "$MARK_BYTES" '{"v":99}' 'not json at all' ''; do
    D="$(branch "mark-before-${#bytes}")"
    mkdir -p "$D/home/.agents/cron-jobs"
    printf '%s' "$bytes" >"$(mark_file "$D")"
    reg "$D" Darwin cron-jobs.a "3:00"
    ck "launchd: mark [$bytes] already there: exit 1, never loaded" "1  0" "$? $(timers "$D" Darwin) $(has "$D/events" '^start')"
    ck "launchd: mark [$bytes] is left as it is" "$bytes" "$(cat "$(mark_file "$D")")"
  done
  D="$(branch mark-before-systemd)"
  seed_mark "$D"
  reg "$D" Linux cron-jobs "3:00"
  ck "systemd: mark already there: exit 1, never started" "1  0" "$? $(timers "$D" Linux) $(has "$D/events" '^start')"
  D="$(branch mark-before-cron)"
  seed_mark "$D"; seed_other_cron "$D"
  export FAKE_SYSTEMD=1
  reg "$D" Linux cron-jobs "3:00"
  ck "crontab: mark already there: exit 1, no line" "1  1 1" "$? $(timers "$D" Linux) $(others_kept "$D")"
  unset FAKE_SYSTEMD
}

# undone <label> <uname> <own timer> — the register that met the mark took everything down itself.
undone() {
  ck "$1: nothing is left" " [$GONE_MARKERS]" "$(timers "$D" "$2") [$(markers_of "$D")]"
  ck "$1: the mark stays" "yes" "$(exists "$(mark_file "$D")")"
  [ -z "${3:-}" ] || ck "$1: the caller's own timer goes last" "$3" "$(stops "$D" | awk '{print $NF}')"
}
# mark_during <label> <start-knob> <cron-knob> — the mark is written while the OS registers.
mark_during() {
  local l="$1"
  export FAKE_MARK_AT=register FAKE_START="$2" FAKE_CRON_WRITE="$3"
  D="$(branch "mark-$l-launchd")"
  seed_launchd "$D" cron-jobs.b "4:00" loaded; seed_launchd "$D" nightly-jobs "3:00" loaded; seed_launchd "$D" audit-test-debt "3:00" plist
  seed_markers "$D"
  reg "$D" Darwin cron-jobs.a "3:00" --timer nightly-jobs
  ck "launchd, mark $l: exit 1" "1" "$?"
  undone "launchd, mark $l" Darwin nightly-jobs
  D="$(branch "mark-$l-systemd")"
  seed_systemd "$D" nightly-jobs "3:00" loaded; seed_systemd "$D" audit-test-debt "3:00" disabled
  seed_markers "$D"
  reg "$D" Linux cron-jobs "3:00" --timer nightly-jobs
  ck "systemd, mark $l: exit 1" "1" "$?"
  undone "systemd, mark $l" Linux nightly-jobs
  D="$(branch "mark-$l-cron")"
  seed_other_cron "$D"; seed_cron "$D" nightly-jobs "3:00"
  seed_markers "$D"
  export FAKE_SYSTEMD=1
  reg "$D" Linux cron-jobs "3:00;15:00"
  ck "crontab, mark $l: exit 1, the user's lines stay" "1 1 1" "$? $(others_kept "$D")"
  undone "crontab, mark $l" Linux
  unset FAKE_SYSTEMD FAKE_MARK_AT FAKE_START FAKE_CRON_WRITE
}
body_mark_during_register() { mark_during "written during a good registration" "" ""; }
body_mark_with_failed_register() { mark_during "written during a failed registration" fail fail-once; }

# The node that called `register` is killed while the OS registers; the script, now alone, still undoes it.
body_mark_after_the_caller_died() {
  local i=0 rc
  D="$(branch mark-orphan)"
  seed_launchd "$D" nightly-jobs "3:00" loaded
  seed_markers "$D"
  cat >"$ROOT/caller.js" <<'EOF'
const { spawn } = require("child_process");
const fs = require("fs");
const [bash, gate, ...args] = process.argv.slice(2);
// On Windows node ends its attached children with itself; POSIX, the target of this script, leaves them running.
spawn(bash, args, { stdio: "ignore", windowsHide: true, detached: process.platform === "win32" });
const until = Date.now() + 30000;
setInterval(() => {
  if (fs.existsSync(gate + ".reached")) process.kill(process.pid, "SIGKILL");
  if (Date.now() > until) process.exit(0);
}, 50);
EOF
  FAKE_GATE="$D/gate" with_fakes "$D" Darwin node "$ROOT/caller.js" "$(pmform "$(command -v bash)")" "$D/gate" "$SCHED" register --name cron-jobs.a --times "3:00" --node "$NODE_REAL" --bash "$BASH_PIN" >"$D/out" 2>"$D/err"
  rc=$?
  nz "orphan: the calling node was killed mid-registration" "$rc"
  ck "orphan: the registration had reached the OS" "yes" "$(exists "$D/gate.reached")"
  seed_mark "$D"
  : >"$D/gate"
  while [ "$i" -lt 60 ]; do
    if [ "$(count "$D/ld/loaded" 'agents.*')$(count "$D/home/Library/LaunchAgents" 'agents.*')" = 00 ] && [ "$(markers_of "$D")" = "$GONE_MARKERS" ]; then break; fi
    sleep 0.5; i=$((i+1))
  done
  ck "orphan: the new timer had really been loaded" "1" "$(has "$D/events" '^start launchd cron-jobs\.a')"
  undone "orphan" Darwin
}
