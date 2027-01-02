#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3383-uninstall" ] || { echo "run through the feature-3383-uninstall entry" >&2; exit 1; }
# Case bodies of uninstall.sh (#3383). Every run has a node that fails and a git that only records being called.

UNINST_REL="uninstall.sh"
UNINST="$SCRIPT_CHECKOUT_ROOT/$UNINST_REL"
printf '#!/usr/bin/env bash\necho "$*" >>"$FAKE/git-used"\nexit 1\n' >"$NO_NODE/git"
chmod +x "$NO_NODE/git"
HOLDERS="$ROOT/holders"

cj() { printf '%s' "$1/home/.agents/cron-jobs"; }
# un <branch-dir> <Darwin|Linux> [args...] — uninstall.sh; stdout in <dir>/out, stderr in <dir>/err.
un() {
  local d="$1" u="$2"
  shift 2
  SCHED_NO_NODE=1 SCHED_TIMEOUT=100 with_fakes "$d" "$u" bash "$UNINST" "$@" >"$d/out" 2>"$d/err"
}
# said <branch-dir> <ERE> — 1 when either stream has it.
said() { if grep -qiE -- "$2" "$1/out" "$1/err" 2>/dev/null; then echo 1; else echo 0; fi; }
AGAIN='again.*uninstall|uninstall.*again|re-?run.*uninstall'
seed_requests() {
  mkdir -p "$(cj "$1")/requests"
  printf '{"v":1,"op":"init","repo":"example/repo","pm_id":"p1","level":"pml1","at":"2026-01-01T00:00:00.000Z","attempts":0,"last_error":null}\n' >"$(cj "$1")/requests/1767225600000-aa.json"
  cp "$(cj "$1")/requests/1767225600000-aa.json" "$(cj "$1")/requests/1767225600001-bb.pending.json"
}
requests_left() { find "$(cj "$1")/requests" -type f 2>/dev/null | wc -l | tr -d ' '; }
# mark_ok <branch-dir> — yes when the mark is {v:1, at:<a time within the last 10 minutes>}.
mark_ok() {
  run_with_timeout 20 "$NODE_REAL" -e 'let m; try { m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); } catch (e) { console.log("unreadable"); process.exit(0); }
const age = Date.now() - Date.parse(m.at); console.log(m.v === 1 && age > -60000 && age < 600000 ? "yes" : "no");' "$(np "$(mark_file "$1")")" | tr -d '\r'
}
# lock_file <branch-dir> <file> <pid> <token> — a complete lock record, put in place by a rename.
lock_file() {
  mkdir -p "$(cj "$1")"
  printf '{"pid":%s,"start_ms":1767225600000,"uptime_ms":1000,"token":"%s","at":"2026-01-01T00:00:00.000Z"}\n' "$3" "$4" >"$(cj "$1")/$2.tmp"
  mv -f "$(cj "$1")/$2.tmp" "$(cj "$1")/$2"
}
# holder — a live process that only sleeps; its pid goes to HOLDER, and the entry kills it at the end.
holder() { sleep 120 >/dev/null 2>&1 & HOLDER=$!; echo "$HOLDER" >>"$HOLDERS"; }
dead_pid() { ( exit 0 ) & local p=$!; wait "$p" 2>/dev/null; printf '%s' "$p"; }
# after_mark <branch-dir> <command...> — waits for the mark (60 s at most), notes what is still there, runs <command>.
after_mark() {
  local d="$1" i=0
  shift
  while [ ! -e "$(mark_file "$d")" ] && [ "$i" -lt 300 ]; do sleep 0.2; i=$((i+1)); done
  sleep 1.5
  echo "timers=$(count "$d/ld/loaded" 'agents.*') requests=$(requests_left "$d") stops=$(grep -c '^stop' "$d/events")" >"$d/seen"
  "$@"
}
# taken_down <label> <uname> — the timers, the markers and the requests are gone and the mark is there.
taken_down() {
  ck "$1: no timer, no marker, no request" " [$GONE_MARKERS] 0" "$(timers "$D" "$2") [$(markers_of "$D")] $(requests_left "$D")"
  ck "$1: the mark is written" "yes" "$(mark_ok "$D")"
}

body_every_state_without_node() {
  D="$(branch un-launchd)"
  seed_launchd "$D" cron-jobs.a "3:00;15:00" loaded; seed_launchd "$D" cron-jobs.b "4:00" loaded disabled
  seed_launchd "$D" nightly-jobs "3:00" plist disabled; seed_launchd "$D" audit-test-debt "3:00" plist
  seed_markers "$D"; seed_requests "$D"
  un "$D" Darwin
  ck "launchd: exit 0" "0" "$?"
  taken_down launchd Darwin
  ck "launchd: node is never called, nothing is pushed" "no 0" "$(exists "$D/node-used") $(has "$D/git-used" push)"
  no_unexpected launchd "$D"

  D="$(branch un-systemd)"
  seed_systemd "$D" cron-jobs "3:00;15:00" loaded; seed_systemd "$D" nightly-jobs "3:00" disabled; seed_systemd "$D" audit-test-debt "3:00" file
  seed_other_cron "$D"; seed_cron "$D" nightly-jobs "3:00" "#"
  seed_markers "$D"; seed_requests "$D"
  un "$D" Linux
  ck "systemd: exit 0" "0" "$?"
  taken_down systemd Linux
  ck "systemd: node is never called, the user's own crontab lines stay" "no 1 1" "$(exists "$D/node-used") $(others_kept "$D")"

  D="$(branch un-cron)"
  seed_other_cron "$D"; seed_cron "$D" cron-jobs "3:00;15:00"; seed_cron "$D" audit-test-debt "3:00" "#"
  seed_markers "$D"; seed_requests "$D"
  export FAKE_SYSTEMD=1
  un "$D" Linux
  ck "crontab: exit 0" "0" "$?"
  taken_down crontab Linux
  ck "crontab: node is never called, the user's own lines stay" "no 1 1" "$(exists "$D/node-used") $(others_kept "$D")"
  unset FAKE_SYSTEMD
}

body_repeat_and_clean_host() {
  D="$(branch un-clean)"
  un "$D" Darwin
  ck "a host with nothing on it: exit 0" "0" "$?"
  taken_down "a host with nothing on it" Darwin
  D="$(branch un-twice)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  un "$D" Darwin
  ck "the first run: exit 0" "0" "$?"
  un "$D" Darwin
  ck "the second run: exit 0" "0" "$?"
  taken_down "the second run" Darwin
}

body_runner_at_work() {
  D="$(branch un-runner)"
  seed_systemd "$D" cron-jobs "3:00" loaded
  : >"$D/sd/active/cron-jobs.service"
  holder
  lock_file "$D" runner.lock "$HOLDER" runner-token
  un "$D" Linux --wait-seconds 1
  ck "a runner at work is not waited for: exit 0" "0" "$?"
  taken_down "a runner at work" Linux
  ck "the runner itself is left running" "0 yes 0" "$(kill -0 "$HOLDER" 2>/dev/null; echo $?) $(exists "$D/sd/active/cron-jobs.service") $(has "$D/events" '^stop .*\.service')"
}

body_owner_ends_in_time() {
  local p
  D="$(branch un-ends)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded; seed_markers "$D"; seed_requests "$D"
  holder; p="$HOLDER"
  lock_file "$D" change.lock "$p" t1
  after_mark "$D" kill "$p" &
  un "$D" Darwin --wait-seconds 60
  ck "the owner ends within the wait: exit 0" "0" "$?"
  ck "before that: the mark was there, the requests gone, no timer touched" "timers=1 requests=0 stops=0" "$(cat "$D/seen" 2>/dev/null)"
  taken_down "the owner ends within the wait" Darwin
}

# No --wait-seconds. The owner ends by itself a few seconds after the mark and logs that to the file the fakes log each
# stop to: the order of the lines decides, the sleep only gives a run that does not wait the time to show it.
body_owner_ends_in_the_default_wait() {
  local i=0
  D="$(branch un-default)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded; seed_markers "$D"; seed_requests "$D"
  ( while [ ! -e "$(mark_file "$D")" ] && [ "$i" -lt 300 ]; do sleep 0.2; i=$((i+1)); done
    sleep 3; echo "owner ends" >>"$D/events" ) >/dev/null 2>&1 &
  HOLDER=$!; echo "$HOLDER" >>"$HOLDERS"
  lock_file "$D" change.lock "$HOLDER" t1
  un "$D" Darwin
  ck "the default wait: exit 0" "0" "$?"
  ck "the default wait: the owner ends first, the timer is stopped after that" "owner stop" "$(sed -nE 's/^(owner|stop) .*/\1/p' "$D/events" | uniq | tr '\n' ' ' | sed 's/ $//')"
  taken_down "the default wait" Darwin
}

body_owner_already_dead() {
  D="$(branch un-dead)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  lock_file "$D" change.lock "$(dead_pid)" t1
  un "$D" Darwin --wait-seconds 1
  ck "a dead owner is not waited for: exit 0" "0" "$?"
  taken_down "a dead owner" Darwin
}

body_owner_does_not_end() {
  D="$(branch un-stays)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded; seed_markers "$D"; seed_requests "$D"
  holder
  lock_file "$D" change.lock "$HOLDER" t1
  un "$D" Darwin --wait-seconds 2
  ck "the owner does not end: exit 1" "1" "$?"
  taken_down "the owner does not end" Darwin
  ck "the owner does not end: told to run it again" "1" "$(said "$D" "$AGAIN")"
  ck "the owner does not end: it is not killed, its lock is not taken" "0 1" "$(kill -0 "$HOLDER" 2>/dev/null; echo $?) $(has "$(cj "$D")/change.lock" '"token":"t1"')"
}

body_owner_changes() {
  D="$(branch un-token)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  holder
  lock_file "$D" change.lock "$HOLDER" t1
  after_mark "$D" lock_file "$D" change.lock "$HOLDER" t2 &
  un "$D" Darwin --wait-seconds 60
  ck "another owner takes the lock: exit 0 while it still holds it" "0 1" "$? $(has "$(cj "$D")/change.lock" '"token":"t2"')"
  taken_down "another owner takes the lock" Darwin
  D="$(branch un-released)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  lock_file "$D" change.lock "$HOLDER" t1
  after_mark "$D" rm -f "$(cj "$D")/change.lock" &
  un "$D" Darwin --wait-seconds 60
  ck "the lock is released, its process lives on: exit 0" "0" "$?"
  taken_down "the lock is released" Darwin
}

body_broken_lock() {
  local bytes i=0
  for bytes in 'not json at all' '' '{"pid":'; do
    i=$((i+1))
    D="$(branch "un-broken-$i")"
    seed_launchd "$D" cron-jobs.a "3:00" loaded
    mkdir -p "$(cj "$D")"; printf '%s' "$bytes" >"$(cj "$D")/change.lock"
    un "$D" Darwin --wait-seconds 1
    ck "a broken lock [$bytes] that stays: exit 1" "1" "$?"
    taken_down "a broken lock [$bytes]" Darwin
    ck "a broken lock [$bytes]: told to run it again, the lock is left" "1 yes" "$(said "$D" "$AGAIN") $(exists "$(cj "$D")/change.lock")"
  done
  D="$(branch un-broken-goes)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  mkdir -p "$(cj "$D")"; printf 'not json at all' >"$(cj "$D")/change.lock"
  after_mark "$D" rm -f "$(cj "$D")/change.lock" &
  un "$D" Darwin --wait-seconds 60
  ck "a broken lock that goes away: exit 0" "0" "$?"
  taken_down "a broken lock that goes away" Darwin
}

body_cannot_tell() {
  D="$(branch un-denied-mac)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  FAKE_PRINT_DISABLED=fail un "$D" Darwin
  ck "launchd: what is left cannot be read: exit 1" "1" "$?"
  D="$(branch un-denied-cron)"
  seed_other_cron "$D"; seed_cron "$D" cron-jobs "3:00"
  FAKE_SYSTEMD=1 FAKE_CRON_READ=fail un "$D" Linux
  ck "crontab: unreadable: exit 1, the user's own lines stay" "1 1 1" "$? $(others_kept "$D")"
}

body_bad_calls() {
  local a
  for a in "--wait-seconds soon" "--wait-seconds" "--no-such-option"; do
    D="$(branch "un-bad-$(tr -cd 'a-z' <<<"$a")")"
    seed_launchd "$D" cron-jobs.a "3:00" loaded
    # shellcheck disable=SC2086  # the words of <a> are the arguments
    un "$D" Darwin $a
    nz "[$a]: fails" "$?"
    ck "[$a]: changes nothing" "launchd:cron-jobs.a=loaded@3:00 no" "$(timers "$D" Darwin) $(exists "$(mark_file "$D")")"
  done
  D="$(branch un-no-mark)"
  mkdir -p "$D/home/.agents"; : >"$D/home/.agents/cron-jobs"
  un "$D" Darwin
  nz "a mark that cannot be written is not a success" "$?"
}

# last_read <branch-dir> <this PC's id> <the record as JSON> <state>
last_read() {
  mkdir -p "$(cj "$1")"
  printf '{"v":1,"id":"%s","created_at":"2026-01-01T00:00:00.000Z"}\n' "$2" >"$(cj "$1")/pc-identifier.json"
  printf '{"v":1,"repo":"example/repo","state":"%s","record":%s,"read_at":"2026-01-01T00:00:00.000Z"}\n' "$4" "$3" >"$(cj "$1")/last-read.json"
}
# promote_shown <branch-dir> <want 0|1> <label>
promote_shown() {
  local before
  before="$(cat "$(cj "$1")/last-read.json" 2>/dev/null)"
  un "$1" Darwin
  ck "$3: exit 0, /pm-promote shown=$2" "0 $2" "$? $(said "$1" '/pm-promote')"
  ck "$3: the local copy stays, nothing is pushed" "$before 0" "$(cat "$(cj "$1")/last-read.json" 2>/dev/null) $(has "$1/git-used" push)"
}
body_shared_record() {
  local me=11111111-1111-4111-8111-111111111111 other=22222222-2222-4222-8222-222222222222 rec
  rec='{"v":1,"pc":"%s","pm":{"id":"p1","level":"pml2"},"at":"2026-01-01T00:00:00.000Z"}'
  D="$(branch un-rec-me)"
  # shellcheck disable=SC2059  # rec is the format
  last_read "$D" "$me" "$(printf "$rec" "$me")" record; promote_shown "$D" 1 "the record names this PC"
  D="$(branch un-rec-other)"
  # shellcheck disable=SC2059  # rec is the format
  last_read "$D" "$me" "$(printf "$rec" "$other")" record; promote_shown "$D" 0 "the record names another PC"
  D="$(branch un-rec-empty)"
  last_read "$D" "$me" null empty; promote_shown "$D" 0 "the record is empty"
  D="$(branch un-rec-none)"
  promote_shown "$D" 0 "never read"
}

body_leftovers_shown() {
  local line f1 f2 f3 missing="" n=0
  D="$(branch un-list)"
  un "$D" Darwin
  while IFS= read -r line; do
    case "$line" in ''|'#'*) continue ;; esac
    n=$((n+1))
    IFS='|' read -r f1 f2 f3 <<<"$line"
    f2="$(sed 's/^ *//; s/ *$//' <<<"$f2")"; f3="$(sed 's/^ *//; s/ *$//' <<<"$f3")"
    if ! grep -qF -- "$f2" "$D/out" || ! grep -qF -- "$f3" "$D/out"; then missing="$missing [$f1]"; fi
  done < <(tr -d '\r' <"$LIST")
  ck "what stays and how to remove it is printed for every line" "" "$missing"
  nz "the list has lines" "$n"
}

check_leftovers_cover_every_step() {
  local rows bad known steps enough missing="" s
  rows="$(tr -d '\r' <"$LIST" | grep -vE '^(#|[[:space:]]*$)')"
  bad="$(awk -F'|' '{ ok=(NF>=3); for (i=1;i<=3;i++) if ($i !~ /[^ \t]/) ok=0; if (!ok) print }' <<<"$rows")"
  ck "every line is <step> | <what stays> | <how to remove it>" "" "$bad"
  known="$(sed 's/|.*//; s/^ *//; s/ *$//' <<<"$rows")"
  steps="$(sed -nE 's/^[[:space:]]*run_step "([^"]+)".*/\1/p' "$SCRIPT_CHECKOUT_ROOT/install.sh" | grep -vF '$1' | sort -u)"
  enough="$(grep -c . <<<"$steps")"
  [ "$enough" -ge 12 ] && grep -qxF 'Recording the session environment' <<<"$steps" && enough=yes
  ck "the step names are found in install.sh" "yes" "$enough"
  while IFS= read -r s; do
    grep -qxF -- "$s" <<<"$known" || missing="${missing}[$s] "
  done <<<"$steps"
  ck "every step of install.sh has a line" "" "$missing"
}
