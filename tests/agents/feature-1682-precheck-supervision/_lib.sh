#!/usr/bin/env bash
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_lib.sh: source only" >&2; exit 1; fi
# Fixture checkout, runners and process search for feature-1682-precheck-supervision.sh.
# Needs: harness.sh, TMP_ROOT, TOKEN_ALL (the text every process of this run carries).

# Listers — one line per live process that carries TOKEN_ALL: <kind><pid><TAB><details, command line>.
# On Windows a native child can outlive its Bash PID, and the Windows list does not show the arguments
# of an MSYS process, so both lists are read (w = Windows pid, p = pid of this shell's world).
# A lister that did not get to its end, or did not see its own process, fails: that must not read as "no process".
LIST_WINDOWS="$(np "$(dirname "${BASH_SOURCE[0]}")/list-windows.ps1")"
list_windows() {
    local got
    got="$(FIND_TOKEN="$TOKEN_ALL" powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$LIST_WINDOWS" | tr -d '\r')"
    [[ "$got" == *LISTED ]] || return 1
    printf '%s' "${got%LISTED}"
}
list_proc() {
    local file pid line seen=""
    local -a args
    for file in /proc/[0-9]*/cmdline; do
        # File by file: a process may end between the glob and the read, and awk can stop at its file for good.
        { mapfile -d '' -t args < "$file"; } 2>/dev/null || continue
        pid="${file//[!0-9]/}"
        line="${args[*]}"
        [ "$pid" != "$$" ] || seen="$line"
        [[ "$line" != *"$TOKEN_ALL"* ]] || printf 'p%s\t%s\n' "$pid" "${line//$'\n'/ }"
    done
    [ -n "$seen" ] || { echo "this shell is not in /proc" >&2; return 1; }
}
list_ps() {
    local all
    all="$(ps -axww -o pid=,args=)" || return 1
    FIND_TOKEN="$TOKEN_ALL" SELF="$$" awk '$1 == ENVIRON["SELF"] { seen = 1 } index($0, ENVIRON["FIND_TOKEN"]) { p = $1; $1 = ""; print "p" p "\t" $0 } END { exit !seen }' <<<"$all"
}
if command -v powershell >/dev/null 2>&1; then LISTERS=(list_windows list_proc); else LISTERS=(list_ps); fi

# A stand-in ends by itself after 40 s; past that a list shows nothing even after a leak. So both limits
# together stay under it.
LIST_SEC=20
SETTLE_SEC=8

# procs [seconds] — the lines of every lister, each tried again until the time is up. Fails when one gave no list.
procs() {
    local lister got tries rc=0 end=$((SECONDS + ${1:-$LIST_SEC}))
    for lister in "${LISTERS[@]}"; do
        tries=1
        until got="$("$lister" 2>"$TMP_ROOT/lister.err")"; do
            if [ "$SECONDS" -ge "$end" ]; then
                printf '%s, %s tries: %s\n' "$lister" "$tries" "$(head -c 600 "$TMP_ROOT/lister.err" | tr -d '\r' | tr '\n' ' ')" > "$TMP_ROOT/unlisted"
                rc=1; got=""
                break
            fi
            tries=$((tries + 1))
            sleep 0.3
        done
        [ -z "$got" ] || printf '%s\n' "$got"
    done
    return "$rc"
}

no_list() { echo "the process list could not be taken within ${LIST_SEC}s ($(cat "$TMP_ROOT/unlisted"))"; }

# snapshot <case regex expected to be gone> — keeps the list for left. A process found may still be ending,
# so the list is taken again for SETTLE_SEC. Taking one costs seconds, so one serves all checks after a
# batch; it also must be complete before grep starts, whose own arguments carry the token.
snapshot() {
    local got end
    LIST="" LIST_OK=""
    got="$(procs)" || return 0
    LIST="$got" LIST_OK=1
    end=$((SECONDS + SETTLE_SEC))
    while [ "$(left "$1")" -gt 0 ] && [ "$SECONDS" -lt "$end" ]; do
        sleep 0.5
        if got="$(procs "$((end - SECONDS))")"; then LIST="$got"; fi
    done
}
# listed <case regex> [grep option] — the lines of the last snapshot that carry the token of a case that matches.
listed() { grep -E ${2:+"$2"} "$TOKEN_ALL-($1)([^A-Za-z0-9_-]|\$)" <<<"$LIST"; }
# left <case regex> — how many they are, or "unlisted".
left() { if [ -n "${LIST_OK?snapshot first}" ]; then listed "$1" -c; else echo unlisted; fi; }
# eq_left <label> <want> <got> <case regex> [case] — eq for a value made with left: always fails without
# a list, and shows the processes behind a failure.
eq_left() {
    local before="$FAIL"
    if [ -z "${LIST_OK?snapshot first}" ]; then
        fail "$1" "$(no_list)"
        return 0
    fi
    eq "$1" "$2" "$3" "${5:-}"
    [ "$FAIL" -eq "$before" ] || listed "$4" | cut -c1-400 | sed 's/^/  running: /'
}
# dry_checks <command...> — runs checks without counting them: their output, then "<passed> <failed>".
dry_checks() ( _HARNESS_CASES_FILE="" _HARNESS_DETAILS_FILE="" PASS=0 FAIL=0; "$@"; echo "$PASS $FAIL" )
leak_check() { snapshot leak; eq_left "gone" "0" "$(left leak)" leak; }
unlisted_checks() { leak_check; eq_left "one still runs" "yes" "$([ "$(left leak)" != 0 ] && echo yes)" leak; kill_own; }
leak_list() { printf 'p0\t%s-leak\n' "$TOKEN_ALL"; }
# late_list — a lister that fails twice, then finds a process once, then none.
late_list() {
    echo x >> "$TMP_ROOT/late"
    case "$(wc -l < "$TMP_ROOT/late" | tr -d ' ')" in
        1|2) return 1 ;;
        3) leak_list ;;
    esac
}
# cut_short <lister> <its tool> — the lister's exit code when the tool stops after one line.
cut_short() (
    eval "$2() { printf 'w1\tcut\n'; return 1; }"
    "$1" >/dev/null
    echo "$?"
)

# kill_own — ends every process that carries TOKEN_ALL, and nothing else. One taskkill for all, as each takes seconds.
kill_own() {
    local id _cmd list
    local -a win=() posix=()
    list="$(procs)" || echo "kill_own: processes may be left: $(no_list)" >&2
    while IFS=$'\t' read -r id _cmd; do
        case "$id" in
            w*) win+=(/PID "${id#w}") ;;
            p*) posix+=("${id#p}") ;;
        esac
    done <<<"$list"
    [ "${#win[@]}" -eq 0 ] || MSYS2_ARG_CONV_EXCL='*' taskkill /T /F "${win[@]}" >/dev/null 2>&1
    [ "${#posix[@]}" -eq 0 ] || kill -9 "${posix[@]}" 2>/dev/null
    return 0
}

# build_fixture <root> — a copy of the checkout with the extraction and the record-path tool stubbed.
build_fixture() {
    local root="$1" rel
    script_checkout_fixture_copy "$root" bin hooks skills/clarify-intent || return 1
    # The copy takes tracked files only; the parts of this change may not be staged yet.
    for rel in bin/github-issues/lib bin/github-issues/wip-state skills/clarify-intent/scripts/precheck-companions; do
        if [ -d "$SCRIPT_CHECKOUT_ROOT/$rel" ]; then mkdir -p "$root/$rel" && cp -R "$SCRIPT_CHECKOUT_ROOT/$rel/." "$root/$rel/"; fi
    done
    mv "$root/bin/workflow-control-dir" "$root/bin/workflow-control-dir-real" || return 1
    cat > "$root/bin/workflow-control-dir" <<'CONTROL_DIR'
"use strict";
const args = process.argv.slice(2);
if (process.env.STUB_MODE === "resolve") {
  require("node:fs").appendFileSync(require("node:path").join(process.env.CASE_DIR, "started"), `${process.pid}\n`);
  // Without a supervisor nothing would stop it: do not hold the run.
  const supervised = require("node:fs").existsSync(require("node:path").join(__dirname, "github-issues/lib/companion-stop.sh"));
  setTimeout(() => {}, supervised ? 40000 : 100);
} else {
  process.exitCode = require("node:child_process").spawnSync(process.execPath, [`${__filename}-real`, ...args], { stdio: "inherit", windowsHide: true }).status;
}
CONTROL_DIR
    cat > "$root/skills/clarify-intent/scripts/companion-search.sh" <<'SEARCH'
#!/usr/bin/env bash
# Extraction stand-in; STUB_MODE picks the outcome. Processes go through companion-launch.sh as the real one's do.
BIN="$(cd "$(dirname "$0")/../../.." && pwd)/bin/github-issues"
LAUNCH="$BIN/lib/companion-launch.sh"
echo x >> "$CASE_DIR/searched"
row() { printf '%s\tInvented title %s\txref,file:sample.js\tOPEN\t%s\t%s\n' "$1" "$1" "$2" "$3"; }
gh_call() { bash "$LAUNCH" "$1" node "$STANDIN" "$CASE_DIR" "$TOKEN" "$2"; }
wip() { COMPANION_NAME_PREFIX=wip bash "$LAUNCH" wip bash "$BIN/wip-state.sh" check-many --need 1 --gh-timeout "$1" 1200; }
case "$STUB_MODE" in
    rows) row 201 sibling checked; row 202 not-sibling checked ;;
    none) ;;
    skipped) exit 1 ;;
    partial)
        row 201 unknown unverified
        printf 'UNREADABLE\t203\tgh-failed\nUNREADABLE_REST\t4\nNOTICE\twip-unverified\tcount=1\n'
        exit 3 ;;
    partial-none) printf 'NOTICE\tdeadline\tphase=search\n'; exit 3 ;;
    failed) exit 4 ;;
    gh) row 201 sibling checked; gh_call gh-1 40; exit 4 ;;
    wip) row 201 sibling checked; wip 30; exit 4 ;;
    gh-loop|wip-loop)
        # One short call after the other, so a stop at any moment falls into some call's start-up.
        name=gh; [ "$STUB_MODE" = wip-loop ] && name=wip.gh
        for i in $(seq 1 200); do gh_call "$name-$i" 0.2 || exit 4; done ;;
    limit)
        [ -f "$LAUNCH" ] || exit 4
        gh_call gh-1 40 </dev/null >/dev/null 2>&1 &
        for _ in $(seq 1 50); do [ -s "$CASE_DIR/started" ] && break; sleep 0.2; done
        wip 2 > "$CASE_DIR/wip.out" 2> "$CASE_DIR/wip.err"
        echo "$?" > "$CASE_DIR/wip.rc"
        node -e 'process.kill(Number(process.argv[1]), 0)' "$(head -1 "$CASE_DIR/started")" 2>/dev/null && echo yes > "$CASE_DIR/first-still-alive"
        row 201 sibling unverified
        printf 'NOTICE\twip-unverified\tcount=1\n'
        exit 3 ;;
esac
SEARCH
    chmod +x "$root/skills/clarify-intent/scripts/companion-search.sh"
}

# build_tools — <TMP_ROOT>/tools: gh that never answers; <TMP_ROOT>/shim: mv that goes through the rename shim.
build_tools() {
    mkdir -p "$TMP_ROOT/tools" "$TMP_ROOT/shim"
    cat > "$TMP_ROOT/tools/gh" <<'GH'
#!/usr/bin/env bash
exec node "$STANDIN" "$CASE_DIR" "$TOKEN" 40
GH
    cat > "$TMP_ROOT/shim/mv" <<'MV'
#!/usr/bin/env bash
case "${!#}" in *companion-precheck.json) exec node "$RENAME_SHIM" ;; esac
command -p mv "$@"
MV
    # Read by every bash of a run: no watchdog command can be found.
    cat > "$TMP_ROOT/no-watchdog.sh" <<'NOWATCHDOG'
_hidden() { local a; for a in "$@"; do case "$a" in timeout|gtimeout|perl) return 0 ;; esac; done; return 1; }
command() { case "${1:-}" in -v|-V) if _hidden "$@"; then return 1; fi ;; esac; builtin command "$@"; }
type() { if _hidden "$@"; then return 1; fi; builtin type "$@"; }
hash() { if _hidden "$@"; then return 1; fi; builtin hash "$@"; }
NOWATCHDOG
    # forker.sh <started file> <token> <loops> — that many loops in one tree, each making one child after the other.
    cat > "$TMP_ROOT/forker.sh" <<'FORKER'
fork_on() { while [ "$SECONDS" -lt 40 ]; do x="$(:)"; [ -s "$1" ] || echo "$$" > "$1"; done; }
for ((n = 1; n < $3; n++)); do fork_on "$1" & done
fork_on "$1"
FORKER
    chmod +x "$TMP_ROOT/tools/gh" "$TMP_ROOT/shim/mv"
}

# state_of <pid> — the state letter of a process, T = suspended; empty when it is gone. Needs /proc.
state_of() { sed 's/.*) \(.\).*/\1/' "/proc/$1/stat" 2>/dev/null; }
# until_state <pid> <case pattern> — waits up to 3 s for a state, then prints the one it has.
until_state() {
    local s="" _
    for _ in $(seq 1 30); do
        s="$(state_of "$1")"
        # shellcheck disable=SC2254 # the pattern is meant to be one
        case "$s" in $2) break ;; esac
        sleep 0.1
    done
    printf '%s\n' "$s"
}

record_of() { printf '%s\n' "$WORKFLOW_STATE_DIR/sid-$TOKEN_ALL-$1.control/companion-precheck.json"; }

# seed_old_record <case> — a record an earlier run left.
seed_old_record() {
    mkdir -p "$(dirname "$(record_of "$1")")"
    printf '{"schema_version":2,"run_id":"old-run","status":"complete","candidates":[]}\n' > "$(record_of "$1")"
}

# pre <case> <mode> <stop seconds or -> [VAR=value...] — one run of the supervisor. Leaves out, err, rc
# and spent in the case's directory.
pre() {
    local c="$1" mode="$2" stop="$3" d t0=$SECONDS rc=0
    shift 3
    d="$TMP_ROOT/c/$c"
    mkdir -p "$d"
    if [ "$stop" != - ]; then set -- "COMPANION_OUTER_STOP_SEC=$stop" "COMPANION_OUTER_TIMEOUT_SEC=$((stop + 6))" "$@"; fi
    ( cd "$TMP_ROOT/repo" && run_with_timeout 55 env STUB_MODE="$mode" CASE_DIR="$(np "$d")" TOKEN="$TOKEN_ALL-$c" "$@" \
        bash "$PRE" --seed 100 --exclude 100 --session "sid-$TOKEN_ALL-$c" ) > "$d/out" 2> "$d/err" || rc=$?
    printf '%s\n' "$rc" > "$d/rc"
    printf '%s\n' "$((SECONDS - t0))" > "$d/spent"
}
out() { tr -d '\r' < "$TMP_ROOT/c/$1/out"; }
rc_of() { cat "$TMP_ROOT/c/$1/rc"; }
run_id() { out "$1" | sed -n '1s/^RUN_ID=\([A-Za-z0-9_-][A-Za-z0-9_-]*\)$/\1/p'; }
status_of() { out "$1" | sed -n '2s/^STATUS=//p'; }
rec() { jq -r "$2" "$(record_of "$1")" 2>/dev/null | tr -d '\r'; }
noted() { if [ -s "$TMP_ROOT/c/$1/$2" ]; then echo yes; else echo no; fi; }
# eq <label> <want> <got> [case]
eq() {
    if [ "$2" = "$3" ]; then
        pass "$1"
    else
        fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "$3")${4:+ err=$(tail -2 "$TMP_ROOT/c/$4/err" | tr '\n' ' ')}"
    fi
}
# expect_outer_kill <case> <stop seconds> — the whole output and exit code of an outer stop.
expect_outer_kill() {
    local id
    id="$(run_id "$1")"
    eq "$1: exit 4" "4" "$(rc_of "$1")" "$1"
    eq "$1: only the failure is printed" "RUN_ID=${id:-<missing>}"$'\n'"STATUS=failed"$'\n'"NOTICE"$'\t'"outer-kill" "$(out "$1")" "$1"
    eq "$1: stderr names the limit" "1" "$(tr -d '\r' < "$TMP_ROOT/c/$1/err" | grep -cxF "[companion] REASON=outer-kill limit=$2s")" "$1"
    eq "$1: ended with exit 4 by the stop, not by the stand-in's own end" "4 yes" "$(rc_of "$1") $([ "$(cat "$TMP_ROOT/c/$1/spent")" -lt $(($2 + 20)) ] && echo yes || echo no)" "$1"
}
