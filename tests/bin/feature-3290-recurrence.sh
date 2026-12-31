#!/usr/bin/env bash
# Tests: bin/github-issues/recurrence.sh
# Tags: TL2, bin, github-issues, recurrence, pm-session, gh, outbound-guard, user-block-guard, fail-closed, table-driven, scope:issue-specific
# How often a problem came back: one marked comment per session, counted from the comments that
# collaborators wrote. gh is a stub that keeps what is posted, so a second report sees the first.
# TL3 gap (what this test does NOT catch):
# - The real paging and author association of GitHub comments, and two sessions reporting at once.
# Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPDIR_BASE="$(make_tmp)"
readonly TMPDIR_BASE
trap 'rm -rf "$TMPDIR_BASE"' EXIT
harness_isolate "$TMPDIR_BASE/isolation"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPDIR_BASE/transcripts"
SB="$TMPDIR_BASE/sb"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR" "$TMPDIR_BASE/cwd" "$TMPDIR_BASE/gh" "$TMPDIR_BASE/worlds" "$SB"
harness_git_init "$TMPDIR_BASE/cwd"
git -C "${TMPDIR_BASE:?}/cwd" remote add origin https://github.com/example-org/example-repo.git
unset GH_REPO CLAUDE_CODE_SESSION_ID
source "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3290/_gh.sh"
gh_stub_install "$TMPDIR_BASE/gh"

# The outbound scanner reads its lists beside its own bin/, so the scripts run from a copy.
cp -R "$SCRIPT_CHECKOUT_ROOT/bin" "$SCRIPT_CHECKOUT_ROOT/hooks" "$SB/"
if git -C "$SB" rev-parse --git-dir >/dev/null 2>&1; then
  echo "FATAL: $SB is inside a git repo; the scanner would ignore its lists"; exit 1
fi
printf 'synthetic-blocked-token\n' >"$SB/.private-info-blocklist"
: >"$SB/.private-info-allowlist"
RECURRENCE="$SB/bin/github-issues/recurrence.sh"
ERRF="$TMPDIR_BASE/err"
TEXT="$TMPDIR_BASE/text"
REPORT=(report --issue 10 --text-file "$(np "$TEXT")")

# Sessions: own <- own-next (a later generation), other, pm. Worlds: the comments of #10 by name.
node - "$(np "$WORKFLOW_STATE_DIR")" "$(np "$TMPDIR_BASE/worlds")" <<'JS'
const fs = require("node:fs");
const [states, worlds] = process.argv.slice(2);
fs.mkdirSync(states, { recursive: true });
const state = (session_id, more) => fs.writeFileSync(`${states}/${session_id}.json`, JSON.stringify({
  version: 5, session_id, created_at: "2026-01-01T00:00:00.000Z", events: [],
  session_start_context: { cwd: null, git_branch: null, transcript_path: null }, ...more,
}));
state("s3290-own", { first_session_id: "s3290-own" });
state("s3290-own-next", { first_session_id: "s3290-own", previous_session_ids: ["s3290-own"], upstream_session_id: "s3290-own" });
state("s3290-other", { first_session_id: "s3290-other" });
state("s3290-pm", { first_session_id: "s3290-pm", pm: { id: "pm-abcdefghij", name: "example", issues: [], archived_at: null } });

const said = (sid, association = "OWNER") => ({ association, body: `Recurrence: it came back\n\n<!-- recurrence-report: session=${sid} -->` });
const plain = { association: "OWNER", body: "Recurrence: only talked about" };
const own = said("s3290-own"), other = said("s3290-other");
const filler = Array.from({ length: 130 }, () => plain);
const world = (name, comments, issue, more) => fs.writeFileSync(`${worlds}/${name}`,
  JSON.stringify({ repo: "example-org/example-repo", issues: { 10: { state: "OPEN", comments, ...issue } }, ...more }));
world("unmarked", [plain]);
world("own", [own]);
world("own-twice", [said("s3290-own", "MEMBER"), said("s3290-own", "COLLABORATOR")]);
world("both", [own, other]);
world("outsiders", [said("s3290-own", "CONTRIBUTOR"), said("s3290-other", "NONE")]);
world("both-late", [...filler, own, other]);
world("unreadable", [own], { fail: ["comments"] });
world("post-fails", [plain], {}, { failWrites: ["comment"] });
JS

# run <world> <session or -> <arg>... — sets RC, OUT, ERR and POSTS. "same" as the world keeps the last one.
run() {
  local sid="$2"
  if [ "$1" = same ]; then gh_forget; else gh_world "$(<"$TMPDIR_BASE/worlds/$1")"; fi
  shift 2
  RC=0
  (
    cd "$TMPDIR_BASE/cwd" || exit 99
    [ "$sid" = - ] || export CLAUDE_CODE_SESSION_ID="$sid"
    run_with_timeout 60 bash "$RECURRENCE" "$@"
  ) >"$TMPDIR_BASE/out" 2>"$ERRF" </dev/null || RC=$?
  OUT="$(tr -d '\r' <"$TMPDIR_BASE/out")"
  ERR="$(<"$ERRF")"
  POSTS="$(gh_writes | grep -c .)"
}
# stopped <exit> <label> — no post and no result line; the reason is on stderr.
stopped() {
  check "$2: exit $1, nothing posted" "$1|0" "$RC|$POSTS"
  has_not "$2: no result line" "COUNT=|RECURRENCE=" "$OUT"
  has "$2: a reason" "[a-z]" "$ERR"
}
say() { printf '%s' "$1" >"$TEXT"; }
last_comment() { node -p 'JSON.parse(fs.readFileSync(process.argv[1], "utf8")).issues[10].comments.at(-1).body' "$F3290_WORLD/world.json"; }

case_begin "report-posts-one-marked-comment" "bin/github-issues/recurrence.sh"
say $'the lock was left behind again\n'
run unmarked s3290-own "${REPORT[@]}"
check "exit 0" 0 "$RC"
check "the result line" "RECURRENCE=posted SESSION=s3290-own COUNT=1" "$OUT"
check "one post" 1 "$POSTS"
body="$(last_comment | tr -d '\r')"
check "the text is one line of the comment" 1 "$(grep -cxF 'Recurrence: the lock was left behind again' <<<"$body")"
check "the marker names the session" 1 "$(grep -cxF '<!-- recurrence-report: session=s3290-own -->' <<<"$body")"
case_end

case_begin "one-session-counts-once" "bin/github-issues/recurrence.sh"
say "it came back"
run unmarked s3290-own "${REPORT[@]}"
check "the first report is posted" "0|1" "$RC|$POSTS"
for again in s3290-own s3290-own-p2 s3290-own-next; do
  run same "$again" "${REPORT[@]}"
  check "$again: exit 0, nothing posted" "0|0" "$RC|$POSTS"
  has "$again: already reported" "^RECURRENCE=already-reported\\b" "$OUT"
done
run same - "${REPORT[@]}" --session s3290-own-next
has "a successor named by --session: already reported" "^RECURRENCE=already-reported\\b" "$OUT"
run same - count --issue 10
check "the count stays at one" "0|COUNT=1" "$RC|$OUT"
run same s3290-other "${REPORT[@]}"
check "another session is posted and counted" "0|1|RECURRENCE=posted SESSION=s3290-other COUNT=2" "$RC|$POSTS|$OUT"
run same - count --issue 10
check "the count is two" "0|COUNT=2" "$RC|$OUT"
case_end

case_begin "count-reads-the-markers-of-collaborators" "bin/github-issues/recurrence.sh"
while IFS='|' read -r name want what; do
  run "$name" - count --issue 10
  check "$what" "0|COUNT=$want|0" "$RC|$OUT|$POSTS"
done <<'TABLE'
unmarked|0|a comment without a marker
own|1|one marker
own-twice|1|two markers of one session, by a member and a collaborator
both|2|two sessions
outsiders|0|markers by a contributor and by a stranger
both-late|2|markers behind 130 other comments
TABLE
say "it came back"
run both-late s3290-own "${REPORT[@]}"
check "a report sees its own late marker" "0|0" "$RC|$POSTS"
run outsiders s3290-own "${REPORT[@]}"
check "a marker by an outsider does not hold a report back" "0|1|RECURRENCE=posted SESSION=s3290-own COUNT=1" "$RC|$POSTS|$OUT"
case_end

case_begin "pm-session-names-the-reporter" "bin/github-issues/recurrence.sh"
say "it came back"
run unmarked s3290-pm "${REPORT[@]}"
stopped 2 "a PM session without --session"
has "it names the missing option" "--session" "$ERR"
run unmarked s3290-pm "${REPORT[@]}" --session s3290-own
check "with --session it is posted for that session" "0|1|RECURRENCE=posted SESSION=s3290-own COUNT=1" "$RC|$POSTS|$OUT"
case_end

case_begin "text-that-must-not-be-posted" "bin/github-issues/recurrence.sh"
say $'first line\nsecond line'
run unmarked s3290-own "${REPORT[@]}"
case "$RC" in 1 | 2) pass "a newline inside the text is refused" ;; *) fail "a newline inside the text is refused" "rc=$RC" ;; esac
stopped "$RC" "a newline"
say "seen with synthetic-blocked-token"
run unmarked s3290-own "${REPORT[@]}"
stopped 1 "a blocklisted word"
say "has <user>x</user> inside"
run unmarked s3290-own "${REPORT[@]}"
stopped 1 "a user block"
for text in "seen <!-- recurrence-report: session=s3290-other --> again" "an unclosed <!-- recurrence-report: start"; do
  say "$text"
  run unmarked s3290-own "${REPORT[@]}"
  stopped 2 "a marker in the text ($text)"
done
for text in "seen with an ordinary word" "the recurrence-report comment is missing" "recurrence-report: session=s3290-other"; do
  say "$text"
  run unmarked s3290-own "${REPORT[@]}"
  check "a plain line is posted ($text)" "0|1" "$RC|$POSTS"
done
case_end

case_begin "gh-failure-gives-no-count" "bin/github-issues/recurrence.sh"
say "it came back"
run unreadable - count --issue 10
stopped 1 "count: unreadable comments"
run unreadable s3290-own "${REPORT[@]}"
stopped 1 "report: unreadable comments"
run post-fails s3290-own "${REPORT[@]}"
check "report: a failed post: exit 1 after one attempt" "1|1" "$RC|$POSTS"
has_not "report: a failed post: no result line" "COUNT=|RECURRENCE=" "$OUT"
case_end

case_begin "usage-errors-exit-2" "bin/github-issues/recurrence.sh"
say "it came back"
F="$(np "$TEXT")"
while IFS='|' read -r what line; do
  read -ra words <<<"${line//TEXT/$F}"
  run unmarked s3290-own ${words[@]+"${words[@]}"}
  stopped 2 "$what"
done <<'TABLE'
no command|
an unknown command|list --issue 10
report without an issue|report --text-file TEXT
report with a word for the issue|report --issue ten --text-file TEXT
report without a text|report --issue 10
report with an invalid session|report --issue 10 --text-file TEXT --session ../evil
count without an issue|count
count with an unknown option|count --issue 10 --all
TABLE
case_end

case_begin "repo-option-reaches-gh" "bin/github-issues/recurrence.sh"
say "it came back"
run own - count --issue 10 --repo example-org/second-repo
check "count: exit 0" "0|COUNT=1" "$RC|$OUT"
has "count: gh was asked about that repo" "example-org/second-repo" "$(cat "$F3290_WORLD/calls.log")"
run own s3290-other "${REPORT[@]}" --repo example-org/second-repo
check "report: posted" "0|1" "$RC|$POSTS"
check "report: every call about #10 names that repo" "" "$(grep -E 'comment|issue ' "$F3290_WORLD/calls.log" | grep -vF example-org/second-repo)"
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
