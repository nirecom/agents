# shellcheck shell=bash
# Tests: bin/sweep-issues/close-actions.sh
# Tags: sweep, issues, close, guard, table-driven, scope:issue-specific, TL2
# The four close functions called directly, with recording helpers. Each row of the table runs once,
# in its own directory; one log holds its recorded steps and every write attempt, so the order
# between them is visible. The checks after the table read the results of those same runs.
[ "${TEST_FIXTURE_GROUP:-}" = "feature-2708-close-gate" ] || { echo "run through the feature-2708-close-gate entry" >&2; exit 1; }

ACT="$MIXED_BASE/scn/direct"
# shellcheck disable=SC2034  # read by kit_context
SCN="$ACT"

# name | failing write | setting | function and its arguments (R = rationale) | text | sequence | result
# Settings: refuse-start, dry-run, owner-block. Text: `note` is plain, `block` holds a <user> block,
# `token` a blocked word; for a rewrite it is the title file.
IFS= read -r -d '' ACT_TABLE <<'TABLE' || true
completed with a parent update|-|-|do_completed 10 R yes 77|note|>G\+C\+H\+J\+K\+|0;done;K wip-clear;closed=1 skipped=0 partial=0
completed without a parent update|-|-|do_completed 10 R no|note|>C\+H\+J\+K\+|0;done;K wip-clear;closed=1 skipped=0 partial=0
completed leaves the parent alone by default|-|-|do_completed 10 R|note|>C\+H\+J\+K\+|0;done;K wip-clear;closed=1 skipped=0 partial=0
migrated|-|-|do_not_planned 10 migrated 44 R|note|>C\+ECX\+|0;done;close-not-planned;closed=1 skipped=0 partial=0
cancelled|-|-|do_not_planned 10 cancelled - R|note|>C\+ECX\+|0;done;close-not-planned;closed=1 skipped=0 partial=0
a meta target is refused|-|-|do_not_planned 10 migrated 46 R|note||1;refused;;closed=0 skipped=1 partial=0
a closed target is refused|-|-|do_not_planned 10 migrated 45 R|note||1;refused;;closed=0 skipped=1 partial=0
a closed source is refused|-|-|do_not_planned 45 cancelled - R|note||1;refused;;closed=0 skipped=1 partial=0
an action after a refusal|-|-|act_after_refusal R|note|>C\+|0;done;rationale comment;closed=0 skipped=1 partial=0
scope-reduce|-|-|do_scope_reduce 10 R|note|>C\+|0;done;rationale comment;closed=0 skipped=0 partial=0
rewrite-paths|-|-|do_rewrite_paths 10 TITLE BODY|title|>E\+|0;done;gh issue edit;closed=0 skipped=0 partial=0
completed stops when write-start is refused|-|refuse-start|do_completed 10 R yes 77|note|>|1;prewrite-failed;;closed=0 skipped=1 partial=0
not-planned stops when write-start is refused|-|refuse-start|do_not_planned 10 cancelled - R|note|>|1;prewrite-failed;;closed=0 skipped=1 partial=0
scope-reduce stops when write-start is refused|-|refuse-start|do_scope_reduce 10 R|note|>|1;prewrite-failed;;closed=0 skipped=1 partial=0
rewrite-paths stops when write-start is refused|-|refuse-start|do_rewrite_paths 10 TITLE BODY|title|>|1;prewrite-failed;;closed=0 skipped=1 partial=0
completed refuses a user block before the parent is touched|-|-|do_completed 10 R yes 77|block||1;refused;;closed=0 skipped=1 partial=0
not-planned refuses a user block|-|-|do_not_planned 10 cancelled - R|block||1;refused;;closed=0 skipped=1 partial=0
scope-reduce refuses a user block|-|-|do_scope_reduce 10 R|block||1;refused;;closed=0 skipped=1 partial=0
completed refuses a scanned word before the parent is touched|-|-|do_completed 10 R yes 77|token||1;refused;;closed=0 skipped=1 partial=0
not-planned refuses a scanned word|-|-|do_not_planned 10 migrated 44 R|token||1;refused;;closed=0 skipped=1 partial=0
scope-reduce refuses a scanned word|-|-|do_scope_reduce 10 R|token||1;refused;;closed=0 skipped=1 partial=0
rewrite-paths refuses a scanned word in the title|-|-|do_rewrite_paths 10 TITLE BODY|bad-title||1;refused;;closed=0 skipped=1 partial=0
rewrite-paths refuses an issue that holds a user block|-|owner-block|do_rewrite_paths 10 TITLE BODY|title||1;refused;;closed=0 skipped=1 partial=0
the parent update is the first write and fails|parent-body-update|-|do_completed 10 R yes 77|note|>G|1;write-failed;;closed=0 skipped=0 partial=0
the comment fails after the parent update|issue comment|-|do_completed 10 R yes 77|note|>G\+C|1;write-failed;G parent-body-update;closed=0 skipped=0 partial=1
the close fails|close-completed|-|do_completed 10 R yes 77|note|>G\+C\+H|1;write-failed;rationale comment;closed=0 skipped=0 partial=1
the sentinel fails|post-close-sentinels|-|do_completed 10 R yes 77|note|>G\+C\+H\+J|1;write-failed;H close-completed;closed=0 skipped=0 partial=1
only the WIP clear fails|wip-state|-|do_completed 10 R no|note|>C\+H\+J\+K|0;done;J post-close-sentinels;closed=1 skipped=0 partial=0
the not-planned comment is the first write and fails|issue comment|-|do_not_planned 10 cancelled - R|note|>C|1;write-failed;;closed=0 skipped=0 partial=0
the not-planned label fails|issue edit|-|do_not_planned 10 migrated 44 R|note|>C\+E|1;write-failed;rationale comment;closed=0 skipped=0 partial=1
the not-planned close fails|issue close|-|do_not_planned 10 cancelled - R|note|>C\+ECX|1;write-failed;rationale comment;closed=0 skipped=0 partial=1
the not-planned label is the first write and fails|issue edit|-|do_not_planned 10 cancelled - -|note|>E|1;write-failed;;closed=0 skipped=0 partial=0
the scope-reduce comment fails|issue comment|-|do_scope_reduce 10 R|note|>C|1;write-failed;;closed=0 skipped=0 partial=0
the edit fails|issue edit|-|do_rewrite_paths 10 TITLE BODY|title|>E|1;write-failed;;closed=0 skipped=0 partial=0
a migrated target that is not a number|-|-|do_not_planned 10 migrated --web R|note||1;[a-z-]+;;closed=0 skipped=1 partial=0
a parent update without the approved parent|-|-|do_completed 10 R yes|note||1;refused;;closed=0 skipped=1 partial=0
a parent update whose approved parent is a dash|-|-|do_completed 10 R yes -|note||1;refused;;closed=0 skipped=1 partial=0
a parent update whose approved parent is not a bare number|-|-|do_completed 10 R yes 77x|note||1;refused;;closed=0 skipped=1 partial=0
a dry run of completed|-|dry-run|do_completed 10 R yes 77|note||0;[^;]*;[^;]*;closed=0 skipped=0 partial=0
a dry run of not-planned|-|dry-run|do_not_planned 10 cancelled - R|note||0;[^;]*;[^;]*;closed=0 skipped=0 partial=0
a dry run with a meta target|-|dry-run|do_not_planned 10 migrated 46 R|note||0;[^;]*;[^;]*;closed=0 skipped=0 partial=0
TABLE

# Two actions in one process, as in close-batch.sh; the refusal of the first is kept in $D/first.
act_after_refusal() {
  do_not_planned 10 migrated 46 "$1"
  printf '%s' "${ACTION_REFUSAL:-}" >"$D/first"
  do_scope_reduce 10 "$1"
}

# row_dir <row name> — sets D to the directory of that row's run.
row_dir() { D="$ACT/rows/${1// /-}"; }

act_fixture() {
  local h name rest n state labels dirs=()
  while IFS='|' read -r name rest; do row_dir "$name"; dirs+=("$D"); done <<<"${ACT_TABLE%$'\n'}"
  mkdir -p "$ACT/helpers" "${dirs[@]}"
  # Every row gets a copy: 10 is the issue acted on, 44 a normal target, 45 closed, 46 a meta issue.
  while read -r n state labels; do
    mkdir -p "$ACT/issues/$n/comments"
    printf 'a title' >"$ACT/issues/$n/title"; printf 'a body' >"$ACT/issues/$n/body"
    printf '%s' "$state" >"$ACT/issues/$n/state"; printf '%s' "$labels" >"$ACT/issues/$n/labels"
    printf '2025-01-10T00:00:00.000Z' >"$ACT/issues/$n/created"
    : >"$ACT/issues/$n/parent"; : >"$ACT/issues/$n/children"
  done <<<$'10 OPEN\n44 OPEN\n45 CLOSED\n46 OPEN meta'
  # The libraries beside the helpers are the real ones; only the helper scripts record.
  cp -R "$SHADOW/bin/github-issues/lib" "$ACT/helpers/lib"
  for h in parent-body-update close-completed post-close-sentinels wip-state; do
    cat >"$ACT/helpers/$h.sh" <<STUB
#!/usr/bin/env bash
printf 'helper $h %s [GH_REPO=%s]\n' "\$*" "\${GH_REPO:-}" >>"\$F2708_SCN/writes.log"
failing="\$(<"\$F2708_SCN/fail")"
[ -z "\$failing" ] || ! [[ "$h \$*" =~ \$failing ]]
STUB
  done
  chmod +x "$ACT/helpers/"*.sh
  printf 'a new title' >"$ACT/title"
  printf 'a new body' >"$ACT/body"
  printf 'synthetic-blocked-token' >"$ACT/bad-title"
  node -e '
const issue = { id: "I_10", __typename: "Issue", title: "a title", body: "<user>\nkept words\n</user>", comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } };
process.stdout.write(JSON.stringify({ rules: [{ match: "^api graphql", stdout: { data: { repository: { issue }, node: issue } } }], fallback: { exit: 0 } }));
' >"$ACT/blocked-spec.json"
}

# run_row <failing write> <setting> <text> <function> <args...> — one row, in the subshell that
# act_rows started for it. Leaves $D/{writes.log,result}; the caller redirects to $D/{out,err}.
run_row() {
  local failing="$1" text="$3" rc=0 i
  setting="$2"
  shift 3
  local words=("$@")
  for i in "${!words[@]}"; do
    case "${words[i]}:$text" in
      R:block) words[i]=$'done <user>\nprivate words\n</user>' ;;
      R:token) words[i]="done synthetic-blocked-token" ;;
      R:*) words[i]="done in a merged change" ;;
      TITLE:*) words[i]="$ACT/$text" ;;
      BODY:*) words[i]="$ACT/body" ;;
    esac
  done
  export F2708_SCN="$D"
  : >"$D/writes.log"; : >"$D/fail"
  [ "$failing" = - ] || printf '%s\n' "$failing" >"$D/fail"
  cp -R "$ACT/issues" "$D/"
  [ "$setting" != owner-block ] || export F2940_GH_SPEC="$ACT/blocked-spec.json"
  # shellcheck disable=SC2034  # read by the sourced file
  [ "$setting" != dry-run ] || DRY_RUN=1
  "${words[@]}" || rc=$?
  printf '%s|%s|%s|closed=%s skipped=%s partial=%s\n' "$rc" "$ACTION_OUTCOME" "$ACTION_LAST_STEP" "$CLOSED" "$SKIPPED" "$PARTIAL" >"$D/result"
  printf '%s' "${ACTION_REFUSAL:-}" >"$D/refusal"
}

# act_rows — sources close-actions.sh once, then runs every row in its own subshell, eight at a time.
act_rows() (
  cd "$TMPDIR_BASE" || exit 70
  export GH_REPO="$SLUG"
  # shellcheck disable=SC2034  # read by the sourced file
  HELPER_DIR="$ACT/helpers" DRY_RUN=0 CLOSED=0 SKIPPED=0 PARTIAL=0 ACTION_OUTCOME="" ACTION_LAST_STEP=""
  # shellcheck disable=SC1091
  source "$SHADOW/bin/sweep-issues/close-actions.sh" || exit 70
  close_actions_step() {
    printf 'step %s\n' "$2" >>"$D/writes.log"
    [ "$setting" != refuse-start ] || [ "$2" != write-start ]
  }
  started=0
  while IFS='|' read -r name failing setting call text _; do
    row_dir "$name"
    read -ra words <<<"$call"
    run_row "$failing" "$setting" "$text" "${words[@]}" >"$D/out" 2>"$D/err" </dev/null &
    started=$((started + 1))
    [ $((started % 8)) -ne 0 ] || wait
  done <<<"${ACT_TABLE%$'\n'}"
  wait
)

# act_sequence — sets SEQ to D's log as one line: G C H J K E X for the writes, > for write-start,
# + for a recorded step.
act_sequence() {
  local line
  SEQ=""
  [ -e "$D/writes.log" ] || return 0
  while IFS= read -r line; do
    case "$line" in
      "step write-start") SEQ+=">" ;;
      "step "*) SEQ+="+" ;;
      "helper parent-body-update "*) SEQ+=G ;;
      "helper close-completed "*) SEQ+=H ;;
      "helper post-close-sentinels "*) SEQ+=J ;;
      "helper wip-state "*) SEQ+=K ;;
      "gh issue close "*) SEQ+=X ;;
      "gh issue comment "*) SEQ+=C ;;
      "gh issue edit "*) SEQ+=E ;;
      *) SEQ+="[$line]" ;;
    esac
  done <"$D/writes.log"
}

# act_has <label> <row name> <file> <regex> — a line of that run's file matches.
act_has() {
  local line
  row_dir "$2"
  if [ -e "$D/$3" ]; then
    while IFS= read -r line; do
      if [[ "$line" =~ $4 ]]; then pass "$1"; return; fi
    done <"$D/$3"
  fi
  fail "$1" "no line of $3 matches $4"
}

act_fixture
act_rows 2>"$ACT/err"

while IFS='|' read -r name _ _ _ _ seq result; do
  row_dir "$name"
  act_sequence
  got=""
  [ ! -e "$D/result" ] || got="$(<"$D/result")"
  # Both patterns match the whole value.
  if [[ "$SEQ" =~ ^($seq)$ && "$got" =~ ^(${result//;/\\|})$ ]]; then
    pass "$name"
  else
    fail "$name" "sequence=[$SEQ] want=[$seq] result=[${got:-none}] want=[$result] err=$(cat "$ACT/err" "$D/err" 2>/dev/null | tail -n 1)"
  fi
done <<<"${ACT_TABLE%$'\n'}"

row="completed with a parent update"
act_has "the parent helper gets the repo, the child and the approved parent" "$row" writes.log "^helper parent-body-update $SLUG 10 77 \[GH_REPO=$SLUG\]"
act_has "the sentinel helper gets the number only" "$row" writes.log "^helper post-close-sentinels 10 \[GH_REPO=$SLUG\]"
act_has "the recorded step names are the contract's" "$row" writes.log '^step J post-close-sentinels$'
act_has "a completed close is reported" "$row" out '^CLOSED: issue=10 action=completed$'
act_has "migrated sets its label" migrated writes.log '^gh issue edit 10 --add-label status:migrated$'
act_has "migrated names the target" migrated writes.log '^gh issue comment 10 --body Closing as migrated .*#44\.$'
act_has "migrated closes as not planned" migrated writes.log '^gh issue close 10 --reason not planned$'
act_has "cancelled sets its label" cancelled writes.log '^gh issue edit 10 --add-label status:cancelled$'
act_has "a migrated close is reported" migrated out '^CLOSED: issue=10 action=migrated$'
# What the settled record will say about each refusal; empty leaves the reason to the caller.
while IFS='|' read -r row file want; do
  row_dir "$row"
  check_eq "ACTION_REFUSAL ($file): $row" "[$want]" "[$(cat "$D/$file" 2>&1)]"
done <<'TABLE'
a meta target is refused|refusal|migrated-target
a closed target is refused|refusal|precondition
a closed source is refused|refusal|precondition
not-planned refuses a user block|refusal|
an action after a refusal|first|migrated-target
an action after a refusal|refusal|
TABLE
act_has "the refusal line names the meta target" "a meta target is refused" err '^SKIP: issue=10 .*#46'
row_dir "a meta target is refused"
ok "gh was asked about the target (control)" grep -q 46 "$D/gh-calls.log"
row_dir "a dry run with a meta target"
ok "a dry run asks gh nothing" test ! -s "$D/gh-calls.log"
# A refusal over the parent number would leave the same result as one by the guards.
for row in "completed refuses a user block before the parent is touched" "completed refuses a scanned word before the parent is touched"; do
  act_has "the guards are what refused: $row" "$row" err '^SKIP: issue=10 text refused by '
done
act_has "the missing approved parent is what refused" "a parent update without the approved parent" err '^SKIP: issue=10 the parent update requires the approved parent number'
row_dir "only the WIP clear fails"
ok "a failed WIP clear is a warning" grep -qhE '^WARNING: issue=10 ' "$D/out" "$D/err"
act_has "a failure after the first step is PARTIAL" "the not-planned close fails" out '^PARTIAL: issue=10 last_successful_step=rationale comment'
act_has "a failed first write is WRITE-FAILED" "the edit fails" out '^WRITE-FAILED: issue=10 step=gh issue edit$'
row_dir rewrite-paths
check_eq "the edit carries the title and the body" "a new title / a new body" "$(<"$D/issues/10/title") / $(<"$D/issues/10/body")"

direct_rc=0
direct="$(bash "$SHADOW/bin/sweep-issues/close-actions.sh" do_completed 10 x yes 2>&1)" || direct_rc=$?
check_eq "running the file directly exits 1" 1 "$direct_rc"
case "$direct" in *"source only"*) pass "running the file directly says it is source only" ;; *) fail "running the file directly says it is source only" "$direct" ;; esac
