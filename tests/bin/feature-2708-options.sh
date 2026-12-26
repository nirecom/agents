#!/usr/bin/env bash
# Tests: bin/sweep-issues.sh, bin/sweep-issues/close-batch.sh
# Tags: sweep, issues, options, table-driven, scope:issue-specific, TL2
# The options of sweep-issues (#2708): how the four modes combine, which values are refused before
# anything is read, and how --repo-root and --store-dir reach the run that writes. pipeline.js and
# every scanner are the real files; gh and `git ls-remote` are the stubs of the close-gate test.
# TL3 gap (what this test does NOT catch):
# - SKILL.md adding --category and --answer to NEXT= itself, and a survey by real subagents.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPDIR_BASE="$(make_tmp)"
readonly TMPDIR_BASE
trap 'chmod -R u+rwX "$TMPDIR_BASE" 2>/dev/null; rm -rf "$TMPDIR_BASE"' EXIT
harness_isolate "$TMPDIR_BASE/isolation"
mkdir -p "$TMPDIR_BASE/no-transcripts"
CLAUDE_TRANSCRIPT_BASE_DIR="$(np "$TMPDIR_BASE/no-transcripts")"
export CLAUDE_TRANSCRIPT_BASE_DIR

export TEST_FIXTURE_GROUP=feature-2708-close-gate
# shellcheck source=feature-2708-close-gate/_kit.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2708-close-gate/_kit.sh"

# put_issue <N> <label> <parent> <child> <state> — one issue of the base scenario.
put_issue() {
  local d="$TMPDIR_BASE/base/issues/$1"
  mkdir -p "$d/comments"
  printf 'fixture issue %s' "$1" >"$d/title"
  printf 'this is a dummy issue %s about bin/app.sh' "$1" >"$d/body"
  printf '%s' "$5" >"$d/state"
  printf '2025-01-10T00:00:00.000Z' >"$d/created"
  printf '%s' "$2" >"$d/labels"; printf '%s' "$3" >"$d/parent"; printf '%s' "$4" >"$d/children"
}

REAL_GIT="$(command -v git)"
kit_repo "$REAL_GIT"
# checkout_with_origin <dir name> <url> — a second checkout of the same commits.
checkout_with_origin() {
  cp -R "$REPO" "$MIXED_BASE/$1"
  "$REAL_GIT" -C "${MIXED_BASE:?}/$1" remote set-url origin "$2"
}
checkout_with_origin other-checkout "https://github.com/$SLUG.git"
checkout_with_origin on-gitlab "https://gitlab.com/$SLUG.git"
checkout_with_origin on-enterprise "https://github.example.com/$SLUG.git"
put_issue 900 $'meta\n' "" $'901\n' OPEN
put_issue 901 "" 900 "" CLOSED
for n in 101 102 103 104; do put_issue "$n" "" "" "" OPEN; done
kit_shadow
kit_stubs

# new_scenario <name> — fresh issues and no store.
new_scenario() {
  mkdir -p "$MIXED_BASE/scn/$1"
  cp -R "$TMPDIR_BASE/base/issues" "$MIXED_BASE/scn/$1/"
  cp "$TMPDIR_BASE/head" "$MIXED_BASE/scn/$1/origin-head"
  : >"$MIXED_BASE/scn/$1/fail"
}

# sweep <scenario> <cwd> <session> <args...> — one run of the entry script.
sweep() {
  local d="$MIXED_BASE/scn/$1" cwd="$2" session="$3" rc=0
  shift 3
  ( cd "$cwd" && export F2708_SCN="$d" AGENTS_MAIN_ROOT="$SHADOW" && if [ -n "$session" ]; then export CLAUDE_CODE_SESSION_ID="$session"; fi \
    && run_with_timeout 110 bash "$SHADOW/bin/sweep-issues.sh" --repo "$SLUG" "$@" ) >"$d/out" 2>"$d/err" </dev/null || rc=$?
  echo "$rc" >"$d/rc"
}

# out_value <KEY> — the value of the one line KEY=... of the current scenario.
out_value() {
  local line
  while IFS= read -r line; do
    line="${line%$'\r'}"
    [[ "$line" != "$1="* ]] || printf '%s\n' "${line#*=}"
  done <"$SCN/out"
}
# lines_in <file> — 0 when the file does not exist.
lines_in() {
  local lines=()
  [ ! -f "$1" ] || mapfile -t lines <"$1"
  echo "${#lines[@]}"
}
gh_calls() { lines_in "$SCN/gh-calls.log"; }
# exit_is <label> <want>
exit_is() { check_eq "$1" "$2" "$(<"$SCN/rc")"; }

# surveyed — the number of issues the run handed out, or would hand out.
surveyed() {
  local batch total=0
  if grep -q '^DRY-RUN: would-survey ' "$SCN/out"; then grep -c '^DRY-RUN: would-survey ' "$SCN/out"; return; fi
  while IFS=$'\t' read -r _ batch _; do
    total=$((total + $(grep -o '"suspicious"' "$batch" 2>/dev/null | wc -l)))
  done < <(out_value DISPATCH)
  echo "$total"
}

# options | ACTION | REASON or QUESTION | issues surveyed
MODES='
|dispatch||5
--deep-count 2|dispatch||2
--survey-only|dispatch||5
--survey-only --deep-count 2|dispatch||2
--light|ask|category=tier-1 numbers=900|0
--light --deep-count 2|ask|category=tier-1 numbers=900|0
--light --survey-only|done|survey-only|0
--light --survey-only --deep-count 2|done|survey-only|0
--dry-run|done|dry-run|5
--dry-run --deep-count 2|done|dry-run|2
--dry-run --survey-only|done|dry-run|5
--dry-run --survey-only --deep-count 2|done|dry-run|2
--dry-run --light|done|dry-run|0
--dry-run --light --deep-count 2|done|dry-run|0
--dry-run --light --survey-only|done|dry-run|0
--dry-run --light --survey-only --deep-count 2|done|dry-run|0
'

run_modes() {
  local options i=0 d
  while IFS='|' read -r options _; do
    i=$((i + 1))
    d="$MIXED_BASE/scn/mode-$i"
    new_scenario "mode-$i"
    # shellcheck disable=SC2086  # the options column is a list of words
    sweep "mode-$i" "$REPO" "$SID-$i" --repo-root "$REPO" --store-dir "$d/store" $options &
    [ $((i % 8)) -ne 0 ] || wait
  done < <(printf '%s' "$MODES" | grep '|')
  wait
}
run_modes

# scenario | cwd | --repo-root (- = left out) | the case
HOSTS='
on-gitlab|on-gitlab|-|a cwd on gitlab.com
on-enterprise|on-enterprise|-|a cwd on github.example.com
root-elsewhere|repo|on-gitlab|a cwd on github.com with --repo-root on gitlab.com
'
# run_elsewhere — the runs of the last two cases, at once; the cases wait for them.
run_elsewhere() {
  local name cwd given roots
  while IFS='|' read -r name cwd given _; do
    new_scenario "$name"
    roots=()
    [ "$given" = - ] || roots=(--repo-root "$MIXED_BASE/$given")
    sweep "$name" "$MIXED_BASE/$cwd" "$SID" --store-dir "$MIXED_BASE/scn/$name/store" ${roots[@]+"${roots[@]}"} &
  done < <(printf '%s' "$HOSTS" | grep '|')
  new_scenario cwd-elsewhere
  sweep cwd-elsewhere "$MIXED_BASE/on-gitlab" "$SID" --light --repo-root "$REPO" --store-dir "$MIXED_BASE/scn/cwd-elsewhere/store" &
  new_scenario no-session
  sweep no-session "$REPO" "" --light --repo-root "$REPO" --store-dir "$MIXED_BASE/scn/no-session/store" &
  wait
}
run_elsewhere &

case_begin "mode-combinations" "bin/sweep-issues.sh"
i=0
while IFS='|' read -r options action detail count; do
  [ -n "$action" ] || continue
  i=$((i + 1))
  in_scenario "mode-$i"
  label="[${options:-no option}]"
  exit_is "$label exits 0" 0
  check_eq "$label prints one ACTION= line" "$action" "$(out_value ACTION)"
  case "$action" in
    ask) check_eq "$label asks about tier-1 only" "QUESTION: $detail" "$(grep '^QUESTION: ' "$SCN/out")" ;;
    done) check_eq "$label names the reason" "$detail" "$(out_value REASON)" ;;
  esac
  check_eq "$label surveys $count issues" "$count" "$(surveyed)"
  check_eq "$label writes nothing to GitHub" "0 reads=yes" "$(lines_in "$SCN/writes.log") reads=$([ "$(gh_calls)" -gt 0 ] && echo yes)"
  case "$options" in
    *--dry-run*) ok "$label leaves no store" test "$action" = "$(out_value ACTION)" -a ! -e "$SCN/store" ;;
    *) candidate_is "$label keeps the tier-1 candidate" 900 pending ;;
  esac
done < <(printf '%s' "$MODES")
check_eq "all sixteen combinations ran" 16 "$i"
case_end

case_begin "refused-options" "bin/sweep-issues.sh"
touch "$TMPDIR_BASE/decisions.tsv"
while IFS='|' read -r name options kind; do
  [ -n "$name" ] || continue
  new_scenario refused
  rm -rf "$MIXED_BASE/scn/refused/"{gh-calls.log,writes.log,store}
  read -ra words <<<"${options//FILE/$MIXED_BASE/decisions.tsv}"
  for i in "${!words[@]}"; do [ "${words[i]}" != EMPTY ] || words[i]=""; done
  case "$options" in
    *--store-dir*) sweep refused "$REPO" "$SID" --repo-root "$REPO" "${words[@]}" ;;
    *) sweep refused "$REPO" "$SID" --repo-root "$REPO" --store-dir "$MIXED_BASE/scn/refused/store" "${words[@]}" ;;
  esac
  in_scenario refused
  exit_is "$name: exits 2" 2
  check_eq "$name: gh is not called" 0 "$(gh_calls)"
  ok "$name: no store appears" test ! -e "$SCN/store" -a ! -e "$REPO/relative" -a ! -e "$WORKFLOW_STATE_DIR/sweep-issues"
  case "$kind" in
    removed) ok "$name: the message says what replaced it" grep -qE -- "^.*${words[0]}.*" <(grep -v 'unknown argument' "$SCN/err") ;;
    *) ok "$name: the message names the option" grep -qE -- "ERROR: .*${words[0]}" <(grep -v 'unknown argument' "$SCN/err") ;;
  esac
done <<'TABLE'
--deep is removed|--deep|removed
--deep with --dry-run is removed|--deep --dry-run|removed
--verify-candidates is removed|--verify-candidates FILE|removed
--decisions is removed|--decisions FILE|removed
--deep-count 0|--deep-count 0|value
--deep-count 1|--deep-count 1|value
--deep-count of letters|--deep-count abc|value
--deep-count of a fraction|--deep-count 2.5|value
--deep-count below zero|--deep-count -3|value
--deep-count of an empty value|--deep-count EMPTY|value
--deep-count without a value|--deep-count|value
a relative --store-dir|--store-dir relative/store|value
TABLE
case_end

case_begin "close-batch-refuses-decisions" "bin/sweep-issues/close-batch.sh"
new_scenario decisions
close_batch decisions --decisions "$MIXED_BASE/decisions.tsv"
in_scenario decisions
exit_is "close-batch.sh --decisions exits 2" 2
check_eq "close-batch.sh --decisions calls no gh" 0 "$(gh_calls)"
case_end

case_begin "roots-reach-the-writing-run" "bin/sweep-issues/close-batch.sh"
OTHER="$MIXED_BASE/other-checkout"
cat >"$TMPDIR_BASE/argv-log.js" <<'JS'
if (/pipeline\.js$/.test(process.argv[1] || "")) {
  require("node:fs").appendFileSync(`${process.env.F2708_SCN}/pipeline-argv.log`, `${process.argv.slice(2).join(" ").replace(/\\/g, "/")}\n`);
}
JS
# run_printed <command> — the command a run printed, from a directory that is no checkout.
run_printed() {
  ( cd "$TMPDIR_BASE" && F2708_SCN="$SCN" AGENTS_MAIN_ROOT="$SHADOW" CLAUDE_CODE_SESSION_ID="$SID" \
      NODE_OPTIONS="${NODE_OPTIONS:-} --require $MIXED_BASE/argv-log.js" run_with_timeout 60 bash -c "$1" ) >"$SCN/out" 2>"$SCN/err" </dev/null
}
# names_roots <label> <text> — text holds the checkout and the store given on the first command line.
names_roots() {
  local text="${2//\\//}"
  if [[ "$text" == *--repo-root*"$OTHER"* && "$text" == *--store-dir*"$SCN/store"* ]]; then pass "$1"; else fail "$1" "[$text] $(kit_context)"; fi
}
new_scenario roots
in_scenario roots
cp -R "$SCN/issues/101" "$SCN/issues/905"
printf 905 >"$SCN/issues/900/parent"
printf '900\n' >"$SCN/issues/905/children"
printf -- '- [ ] #900\n- [ ] another row' >"$SCN/issues/905/body"
sweep roots "$REPO" "$SID" --light --repo-root "$OTHER" --store-dir "$SCN/store"
next="$(out_value NEXT)"
names_roots "NEXT= carries both roots" "$next"
run_printed "${next:-false} --category tier-1 --answer all"
check_eq "an approval leads to execute" execute "$(out_value ACTION)"
command_line="$(out_value COMMAND)"
names_roots "COMMAND= carries both roots" "$command_line"
issue_state "nothing is closed before COMMAND= runs" 900 OPEN
printf '\n- [ ] added after the approval' >>"$SCN/issues/905/body"
run_printed "${command_line:-false}"
issue_state "COMMAND= closes the approved issue, though the body of its parent has changed" 900 CLOSED
check_eq "the changed parent gets the checkbox and keeps the new row (#905)" \
  "- [x] #900 / - [ ] another row / - [ ] added after the approval" "$(issue_field 905 body | tr -d '\r' | grep . | paste -sd '~' | sed 's#~# / #g')"
names_roots "the claim gets both roots" "$(grep -E '^claim 900 ' "$SCN/pipeline-argv.log" 2>/dev/null)"
case_end

case_begin "other-hosts-are-skipped" "bin/sweep-issues.sh"
wait
i=0
while IFS='|' read -r name _ _ host; do
  [ -n "$name" ] || continue
  i=$((i + 1))
  in_scenario "$name"
  exit_is "$host: exits 0" 0
  ok "$host: says why" out_has '^INFO: not a GitHub.com remote'
  check_eq "$host: ends with one action" "done skipped" "$(out_value ACTION) $(out_value REASON)"
  check_eq "$host: gh is not called" 0 "$(gh_calls)"
  ok "$host: no store appears" test ! -e "$SCN/store"
done < <(printf '%s' "$HOSTS")
check_eq "all three other hosts ran" 3 "$i"
in_scenario cwd-elsewhere
check_eq "a cwd on gitlab.com with --repo-root on github.com: not skipped" ask "$(out_value ACTION)"
candidate_is "a cwd on gitlab.com with --repo-root on github.com: the tier-1 candidate is kept" 900 pending
case_end

case_begin "no-session" "bin/sweep-issues.sh"
in_scenario no-session
check_eq "without a session nothing is asked" "done no-session" "$(out_value ACTION) $(out_value REASON)"
candidate_is "without a session the tier-1 candidate is kept" 900 pending
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
