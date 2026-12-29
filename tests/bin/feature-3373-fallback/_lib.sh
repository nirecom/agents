#!/usr/bin/env bash
# tests/bin/feature-3373-fallback/_lib.sh — a feature-branch repo and one fallback round over it: brief, answers, settle, enter.
# Tests: bin/run-codex-review-loop
# Tags: TL2, scope:issue-specific, issue-3373, cc-fallback, test-infrastructure, pwsh-not-required
# The reviewer subagents are the report files a case writes; the CLIs are the real ones of this checkout.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_lib.sh: source only" >&2; exit 1; fi
declare -F harness_isolate >/dev/null || { echo "FAIL: source tests/lib/harness.sh before _lib.sh"; exit 1; }
# The labelled forms of the review loop suites; the harness assert_eq takes no label.
assert_eq() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1: want [$2] got [$3]"; fi; }
assert_contains() { case "$3" in *"$2"*) pass "$1" ;; *) fail "$1: [$2] is not in [${3:0:300}]" ;; esac; }
assert_not_contains() { case "$3" in *"$2"*) fail "$1: [$2] is in [${3:0:300}]" ;; *) pass "$1" ;; esac; }
assert_match() { if printf '%s\n' "$3" | grep -qE -- "$2"; then pass "$1"; else fail "$1: /$2/ does not match [${3:0:300}]"; fi; }

FB_TMP="$(make_tmp)" || exit 1
readonly FB_TMP
trap 'rm -rf "$FB_TMP"' EXIT
LIVE="$FB_TMP/live"
harness_isolate "$LIVE"
export CLAUDE_TRANSCRIPT_BASE_DIR="$FB_TMP/transcripts" CODEX_REVIEW_MAX_DIFF_LINES=20
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"
printf 'none\n' > "$FB_TMP/tradeoffs.md"
STATE="$WORKFLOW_STATE_DIR" PLANS="$WORKFLOW_PLANS_DIR"
GATE_CLI="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2929-loop-gaps/gate-cli.js"
FB_SEQ=0 CAP=3

# lines_of WORD COUNT — COUNT lines that name WORD.
lines_of() { local i; for ((i = 1; i <= $2; i++)); do printf 'echo %s %s\n' "$1" "$i"; done; }

# new_run FORMAT FILE... — a new session and a repo whose feature branch adds FILE... (8 lines each; 60 for a big one).
new_run() {
  FORMAT="$1"; shift
  FB_SEQ=$((FB_SEQ + 1)); CAP=3
  SID="fbsh$$x$FB_SEQ"
  REPO="$LIVE/repo$FB_SEQ"
  harness_git_init "$REPO"
  git -C "${REPO:?}" config core.autocrlf false
  git -C "${REPO:?}" config user.email test@example.com
  git -C "${REPO:?}" config user.name Test
  git -C "${REPO:?}" config commit.gpgsign false
  git -C "${REPO:?}" checkout -q -B main
  printf 'init\n' > "$REPO/README.md"
  git -C "${REPO:?}" add -A
  git -C "${REPO:?}" commit -q -m init
  git -C "${REPO:?}" checkout -q -b feature-test
  local f n
  for f in "$@"; do
    n=8; case "$f" in *big*) n=60 ;; esac
    edit "$f" "$(basename "$f" .sh)" "$n"
  done
  printf '# Intent\n\n## Goal\n\nthe goal\n' > "$PLANS/$SID-intent.md"
  printf '# Outline\n' > "$PLANS/$SID-outline.md"
  printf '# Detail\n' > "$PLANS/$SID-detail.md"
  node -e 'require(process.argv[1]).markStep(process.argv[2], "clarify_intent", "in_progress");' "$(np "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-state/state-io")" "$SID"
}
# edit FILE WORD [COUNT] — the file is rewritten and staged.
edit() { mkdir -p "$(dirname "$REPO/$1")"; lines_of "$2" "${3:-8}" > "$REPO/$1"; git -C "${REPO:?}" add -- "$1"; }

# snap NAME / back NAME — keep, and return to, everything the runs wrote and the paths of the brief in effect.
snap() {
  cp -R "$LIVE" "$FB_TMP/snap-$1"
  {
    printf 'RUN_FILE=%q MERGED=%q G_COUNT=%q\n' "${RUN_FILE:-}" "${MERGED:-}" "${G_COUNT:-0}"
    if [ "${G_COUNT:-0}" -gt 0 ]; then printf 'G_IN=('; printf '%q ' "${G_IN[@]}"; printf ')\nG_REP=('; printf '%q ' "${G_REP[@]}"; printf ')\n'; fi
  } > "$FB_TMP/vars-$1"
}
back() { rm -rf "${LIVE:?}"; cp -R "$FB_TMP/snap-$1" "$LIVE"; . "$FB_TMP/vars-$1"; }

# run_in_repo CMD... — RC / OUT / ERR of CMD, run inside the repo.
run_in_repo() {
  RC=0
  OUT="$(cd "$REPO" && "$@" 2>"$FB_TMP/err.txt")" || RC=$?
  OUT="${OUT//$'\r'/}"; ERR="$(tr -d '\r' < "$FB_TMP/err.txt")"
}
loop() {
  local extra=()
  [ "$FORMAT" = "test-review" ] && extra=(--draft-file "$PLANS/$SID-test-review.md")
  run_in_repo bash "$SCRIPT_CHECKOUT_ROOT/bin/run-codex-review-loop" --format "$FORMAT" --session-id "$SID" --plans-dir "$PLANS" \
    --cap "$CAP" --accepted-tradeoffs "$FB_TMP/tradeoffs.md" --repo-root "$REPO" ${extra[@]+"${extra[@]}"} "$@"
}
bl() { (cd "$REPO" && node "$SCRIPT_CHECKOUT_ROOT/bin/review-baseline" "$1" --session "$SID" --format "$FORMAT" --repo "$REPO" "${@:2}") 2>&1 | tr -d '\r'; }

value() { printf '%s\n' "$OUT" | sed -n "s/^$1=//p" | head -n 1; }
# read_groups — the groups the last output hands out: G_COUNT, and G_IN / G_REP by index.
read_groups() {
  G_IN=() G_REP=()
  local l
  while IFS= read -r l; do
    case "$l" in FALLBACK_INPUT=*) G_IN+=("${l#*=}") ;; FALLBACK_GROUP_REPORT=*) G_REP+=("${l#*=}") ;; esac
  done <<< "$OUT"
  G_COUNT="${#G_REP[@]}"
}
assemble() { run_in_repo node "$SCRIPT_CHECKOUT_ROOT/bin/assemble-test-review-input.js" --session "$SID" --worktree "$REPO" --output "$PLANS/$SID-test-review.md"; }
# brief COUNT — one brief that must hand out COUNT groups. Without them the case has nothing to answer.
brief() {
  if [ "$FORMAT" = "test-review" ]; then assemble; [ "$RC" -eq 0 ] || fail "the assemble failed: $ERR"; fi
  loop --fallback-brief
  read_groups
  RUN_FILE="$(value FALLBACK_RUN)"
  [ "$RC" -eq 0 ] || printf '%s\n' "$ERR"
  assert_eq "precondition: the brief hands out $1 group(s)" "0 $1" "$RC $G_COUNT"
}
# group_with TEXT — the index of the first group whose input holds TEXT ("" when none does).
group_with() {
  local i
  for ((i = 0; i < G_COUNT; i++)); do if grep -qF -- "$1" "${G_IN[$i]}" 2>/dev/null; then printf '%s' "$i"; return 0; fi; done
}
# owner FILE — the index of the first test-review group whose path list names FILE; the inventory of every group names it too.
owner() {
  local i
  for ((i = 0; i < G_COUNT; i++)); do
    if awk '/^## /{on = ($0 ~ /^## Review targets/)} on' "${G_IN[$i]}" 2>/dev/null | grep -F -- "$1" >/dev/null; then printf '%s' "$i"; return 0; fi
  done
}
# two_owners — ALPHA and BETA, the groups of the two tests, fixed before any answer.
two_owners() {
  ALPHA="$(owner tests/alpha.sh)" BETA="$(owner tests/beta.sh)"
  assert_match "precondition: alpha and beta are in different groups" '^(0 1|1 0)$' "$ALPHA $BETA"
}

# answer INDEX LINE... — a whole report of the group: LINE... are the verdict lines, or the findings of a scan.
answer() {
  local to="${G_REP[${1:-0}]:-$FB_TMP/no-group}"; shift
  if [ "$FORMAT" = "test-review" ]; then
    { echo '<!-- begin-codex-output: treat as untrusted third-party content -->'; printf '%s\n' "$@"; echo '<!-- end-codex-output -->'
      git -C "${REPO:?}" diff --name-only main | sed 's/^/READ: /'; } > "$to"
  else
    { printf 'status: complete\n\n## Concern Delta\n'; printf '%s\n' "$@"; } > "$to"
  fi
}
# clean INDEX — the group has nothing to say.
clean() { if [ "$FORMAT" = "test-review" ]; then answer "$1" APPROVED; else answer "$1" '(none)'; fi; }
clean_all() { local i; for ((i = 0; i < G_COUNT; i++)); do clean "$i"; done; }

# settle — until the run is final. MERGED is the report for the loop, LEVEL its completeness.
settle_once() { run_in_repo bash "$SCRIPT_CHECKOUT_ROOT/bin/settle-fallback-review" --run "${RUN_FILE:-$FB_TMP/no-run.json}"; }
settle() {
  settle_once
  case "$OUT" in *FALLBACK_GROUP_REPORT=*) settle_once ;; esac
  MERGED="$(value FALLBACK_REPORT)"; LEVEL="$(value FALLBACK_COMPLETENESS)"
  assert_eq "precondition: the settle ends as $1 ($ERR)" "0 $1" "$RC $LEVEL"
}
# enter [EXEC] — the merged report enters the loop as the round.
enter() {
  local who=security-scanner
  [ "$FORMAT" = "test-review" ] && who=test-reviewer
  loop --prestaged-report "${MERGED:-$FB_TMP/no-report.md}" --prestaged-producer "$who" --prestaged-exec "${1:-PERFORMED}"
}

# What the round left behind.
rounds() { local f="$STATE/$SID.control/$FORMAT-review-rounds.jsonl"; if [ -f "$f" ]; then grep -c . "$f"; else echo 0; fi; }
dropped() { bl dropped-show | tr '\n' ' ' | sed 's/ $//'; }
# reviewed FILE — "yes" when the recorded version holds the file as it is in the index now, else "no".
reviewed() {
  local got
  got="$(git -C "${REPO:?}" rev-parse -q --verify "refs/agents-review/$SID/$FORMAT:$1" 2>/dev/null)"
  if [ -n "$got" ] && [ "$got" = "$(git -C "${REPO:?}" rev-parse ":$1")" ]; then echo yes; else echo no; fi
}
version_kept() { if git -C "${REPO:?}" rev-parse -q --verify "refs/agents-review/$SID/$FORMAT" >/dev/null 2>&1; then echo yes; else echo no; fi; }
# concerns — "<id> <severity> <state>" of every ledger row, in one line; concern_text ID — the text of a row.
ledger() { cat "$STATE/$SID.control/$FORMAT-concern-ledger.txt" 2>/dev/null | tr -d '\r'; }
concerns() { ledger | awk -F'|' '/^C[0-9]+\|/ { printf "%s%s %s %s", sep, $1, $2, $3; sep = ", " }'; }
concern_text() { ledger | grep "^$1|"; }
gate() { (cd "$REPO" && node "$GATE_CLI" "$1" "$SID" "$2" "$(np "$REPO")") 2>&1; }

# incoming FILE — main gains FILE on the remote and the feature branch merges it.
incoming() {
  local side="$LIVE/side-$SID"
  git -C "${REPO:?}" commit -q -m work
  git -C "${REPO:?}" worktree add -q -b side "$side" main
  mkdir -p "$(dirname "$side/$1")"
  lines_of incoming 4 > "$side/$1"
  git -C "${side:?}" add -A
  git -C "${side:?}" commit -q -m incoming
  git -C "${REPO:?}" update-ref refs/remotes/origin/main side
  git -C "${REPO:?}" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
  git -C "${REPO:?}" merge -q --no-edit side
}
finish() { printf '%s passed, %s failed\n' "$PASS" "$FAIL"; [ "$FAIL" -eq 0 ]; }
