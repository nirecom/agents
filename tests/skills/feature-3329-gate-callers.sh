#!/usr/bin/env bash
# Tests: skills/issue-create/scripts/eval-confirm-gate.sh, skills/issue-create/scripts/run-placement.sh, bin/github-issues/review-survey-verdict-codex.sh
# Tags: TL2, scope:issue-specific, issue-create, confirm-gate, placement, g0, finding-approval, notes-promotion, verdict-disputed, jev, fail-closed, table-driven, issue-3329, pwsh-not-required
# #3329: what the two callers of G0 print when the user's text could not be judged, and the way back
# to a pass through the dialog they ask for. The user is played through the real hooks
# (feature-3329-gate-callers/user.js); gh and codex are stubs, Jev is off or a loopback stand-in.
# TL3 gap (category: skill-orchestration): whether /issue-create shows the dialog these lines name.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

T_ROOT="$(make_tmp)"
readonly T_ROOT
harness_isolate "$T_ROOT"
JEV_PID=""
trap 'cd /; [[ -n "$JEV_PID" ]] && kill "$JEV_PID" 2>/dev/null; rm -rf "$T_ROOT"' EXIT
unset GH_REPO GITLAB_HOSTNAME GITLAB_SSH_HOSTNAME NODE_OPTIONS CLAUDE_CODE_SESSION_ID JEV_BASE_URL TYPESAFE_API_KEY
export ENFORCE_WORKTREE=on DEFAULT_BRANCHES=main JEV=off
export CLAUDE_TRANSCRIPT_BASE_DIR="$T_ROOT/transcripts" AGENTS_STATE_DIR="$T_ROOT/agents-state"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR" "$AGENTS_STATE_DIR"

GATE="$SCRIPT_CHECKOUT_ROOT/skills/issue-create/scripts/eval-confirm-gate.sh"
PLACE="$SCRIPT_CHECKOUT_ROOT/skills/issue-create/scripts/run-placement.sh"
REVIEW="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/review-survey-verdict-codex.sh"
DIALOG="$(np "$SCRIPT_CHECKOUT_ROOT/bin/filing-approval-dialog")"

REPO="$T_ROOT/repo"
harness_git_init "${REPO:?}"
git -C "${REPO:?}" config user.email t@example.com
git -C "${REPO:?}" config user.name t
git -C "${REPO:?}" config core.autocrlf false
git -C "${REPO:?}" remote add origin https://github.com/example/repo.git
printf 'base\n' > "$REPO/README.md"
git -C "${REPO:?}" add README.md
git -C "${REPO:?}" commit -q -m base
git -C "${REPO:?}" branch -M main
git -C "${REPO:?}" checkout -q -b feature/3329-callers
cd "$REPO" || exit 1

STUB_OUT="$(node "$(np "$SCRIPT_CHECKOUT_ROOT/tests/lib/gh-scripted-stub.js")" setup "$(np "$T_ROOT/stub")")"
STUB_BIN="${STUB_OUT%%$'\n'*}"
PRELOAD="${STUB_OUT#*$'\n'}"
command -v cygpath >/dev/null 2>&1 && STUB_BIN="$(cygpath -u "$STUB_BIN")"
export PATH="$STUB_BIN:$PATH"
F2940_GH_SPEC="$(np "$T_ROOT/spec.json")"; F2940_GH_LOG="$(np "$T_ROOT/gh-calls.jsonl")"
export F2940_GH_SPEC F2940_GH_LOG
if ! [ "$(command -v gh 2>/dev/null)" -ef "$STUB_BIN/gh" ]; then echo "FATAL: gh is not the stub"; exit 1; fi
printf '{"rules":[{"match":"^repo view.*--jq","stdout":"example/repo"},{"match":"^repo view","stdout":{"nameWithOwner":"example/repo"}},{"match":"^issue view 21( |$)","stdout":{"number":21,"state":"OPEN","url":"https://github.com/example/repo/issues/21"}},{"match":"^issue comment","stdout":"https://github.com/example/repo/issues/21#issuecomment-1"}],"fallback":{"exit":1,"stderr":"not found"}}\n' > "$T_ROOT/spec.json"

check() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$3] got=[$2]"; fi; }
TITLE="Save encoding bugs"
B1="Save drops the CRLF ending"; B2="Save rewrites the BOM"
key() { node -e 'process.stdout.write(require("crypto").createHash("sha256").update("BugsFound\n"+process.argv[1]).digest("hex").slice(0,8))' "$1"; }
K1="$(key "$B1")"; K2="$(key "$B2")"
KEYS=(--finding-key "$K1" --finding-key "$K2")
LONG_YES="[p=0.97] $(printf 'x%.0s' {1..4100})"

# new_user — a new session (SID) with nothing typed: an ordinary prompt would itself be a text G0 reads.
N=0
new_user() { N=$((N + 1)); SID="$(printf '3329ca11-0000-4000-8000-%012d' "$N")"; }
USER_JS="$(np "$SCRIPT_CHECKOUT_ROOT/tests/skills/feature-3329-gate-callers/user.js")"
# Git Bash would rewrite the typed "/issue-create" into a Windows path; other systems ignore the variable.
user() {
  local err
  err="$(MSYS2_ARG_CONV_EXCL="/issue-create" node "$USER_JS" "$@" 2>&1 >/dev/null)" && return 0
  fail "the user's $1 goes through the hooks" "$(printf '%s\n' "$err" | grep -m1 -E 'Error' | head -c 300)"
}
# two_answers <name> — the text and the approval are two answers to two dialogs, not one id reused.
two_answers() { check "$1: two answers with two tool_use_ids" "$(node "$USER_JS" answers "$SID" 2>/dev/null)" "2 2"; }
# final <name> <severity> <review status> <reviewer severity|-> — FINAL and the survey artifact CLAIM it names.
final() {
  CLAIM="$(np "$T_ROOT/$1-survey.json")"; FINAL="$(np "$T_ROOT/$1-final.json")"
  node -e 'const fs=require("fs");const [c,f,title,severity,status,rs]=process.argv.slice(1);const body="Two save bugs.\n\n## Severity\nHIGH — data loss on every save";fs.writeFileSync(c,JSON.stringify({verdict:"none",proposal:{title,severity,body}}));const review={status,artifact_path:c,proposal_sha256:require("crypto").createHash("sha256").update(fs.readFileSync(c)).digest("hex")};if(rs!=="-")review.severity=rs;fs.writeFileSync(f,JSON.stringify({verdict:"none",survey:{verdict:"none"},review}));' "$CLAIM" "$FINAL" "$TITLE" "$2" "$3" "$4"
}
# ev <final> [args…] — runs the confirm gate; EV holds its lines but worth_filing, joined by "|".
ev() { EV="$(CLAUDE_CODE_SESSION_ID="$SID" run_with_timeout 60 bash "$GATE" "$@" 2>/dev/null | grep -v '^worth_filing:' | paste -sd'|' -)"; }
# dialog_payload <mode> [args…] — prints a dialog for SID into PAYLOAD.
PAYLOAD="$(np "$T_ROOT/payload.json")"
dialog_payload() {
  : > "$T_ROOT/payload.json"
  CLAUDE_CODE_SESSION_ID="$SID" node "$DIALOG" "$@" > "$T_ROOT/payload.json" 2> "$T_ROOT/dialog.err" && return 0
  fail "filing-approval-dialog $1 prints a dialog" "$(head -c 300 "$T_ROOT/dialog.err" | tr '\n' ' ')"
}
# into — runs the merge route for K1+K2 on #21; OUT is its stdout, ROUTES its ROUTE= / DIALOG= lines.
ART="$(np "$T_ROOT/artifact.json")"
into() {
  rm -f "$T_ROOT/artifact.json" "$T_ROOT/gh-calls.jsonl"
  printf '# Worktree Notes\n\n## BugsFound\n- %s <!-- severity: medium --> <!-- pr-scope: other -->\n- %s <!-- severity: medium --> <!-- pr-scope: other -->\n' "$B1" "$B2" > "$REPO/WORKTREE_NOTES.md"
  printf '{"result":{"options":[{"keys":["%s","%s"],"placement":{"kind":"into","number":"21"}}]}}\n' "$K1" "$K2" > "$WORKFLOW_PLANS_DIR/$SID-followup-consult.json"
  OUT="$(CLAUDE_CODE_SESSION_ID="$SID" NODE_OPTIONS="--require \"$PRELOAD\"" run_with_timeout 90 bash "$PLACE" --placement-into 21 --title "$TITLE" --background "Two save bugs" --changes "Fix both" --out "$ART" --notes "$(np "$REPO/WORKTREE_NOTES.md")" "${KEYS[@]}" 2>/dev/null)"
  ROUTES="$(printf '%s\n' "$OUT" | grep -E '^(ROUTE|DIALOG)=' | paste -sd'|' -)"
}
# act <what> <keys> — the user's part of one table row.
act() {
  if [[ "$1" == command ]]; then user prompt "$SID" "/issue-create"; fi
  if [[ "$1" == prompt ]]; then user prompt "$SID" "yes, file it"; fi
  if [[ "$1" == text && "$2" == 2 ]]; then user text "$SID" "$TITLE" "yes, file it" "$K1" "$K2"; fi
  if [[ "$1" == text && "$2" != 2 ]]; then user text "$SID" "$TITLE" "yes, file it"; fi
}

case_begin "confirm-gate-prints-the-line-for-each-g0-result" "skills/issue-create/scripts/eval-confirm-gate.sh"
# columns: name | claim severity, review status, reviewer severity | keys | what the user did | gate output
# A final ";" only keeps the trailing space of an empty "reasons: " visible.
while IFS='|' read -r name shape nkeys did want; do
  name="${name//[[:space:]]/}"; nkeys="${nkeys//[[:space:]]/}"; did="${did//[[:space:]]/}"; want="${want# }"; want="${want%;}"
  read -r sev status rsev <<< "$shape"
  final table "$sev" "$status" "$rsev"
  new_user
  act "$did" "$nkeys"
  args=("${KEYS[@]:0:$((nkeys * 2))}")
  ev "$FINAL" ${args[@]+"${args[@]}"}
  check "$name" "$EV" "${want//;/|}"
done <<'TABLE'
confirm-with-unjudged-text       | MEDIUM upheld MEDIUM | 0 | text    | confirm: yes;reasons: G0;text: unjudged
confirm-with-unjudged-prompt     | MEDIUM upheld MEDIUM | 0 | prompt  | confirm: yes;reasons: G0;text: unjudged
confirm-without-text             | MEDIUM upheld MEDIUM | 0 | nothing | confirm: yes;reasons: G0
bundle-defer-with-unjudged-text  | MEDIUM upheld MEDIUM | 2 | text    | confirm: no;reasons: ;defer: yes;dialog: final-list-item
bundle-defer-without-text        | MEDIUM upheld MEDIUM | 2 | nothing | confirm: no;reasons: ;defer: yes
high-defer-with-unjudged-text    | HIGH invalid -       | 1 | text    | confirm: yes;reasons: G4;defer: yes
pass-with-the-command            | MEDIUM upheld MEDIUM | 0 | command | confirm: no;reasons: ;
high-auto-with-unjudged-text     | HIGH upheld HIGH     | 0 | text    | confirm: no;reasons: ;
TABLE
case_end

case_begin "placement-names-the-dialog-only-for-unjudged-text" "skills/issue-create/scripts/run-placement.sh"
new_user; into
check "no approval and no text: stopped only" "$ROUTES" "ROUTE=stopped"
user prompt "$SID" "/issue-create"; into
check "the command: merged only" "$ROUTES" "ROUTE=merged"
new_user; user text "$SID" "$TITLE" "yes, file it" "$K1" "$K2"; into
check "unjudged text: stopped, then the dialog" "$ROUTES" "ROUTE=stopped|DIALOG=final-list-item"
check "unjudged text: the dialog line follows the route line" "$(printf '%s\n' "$OUT" | grep -A1 '^ROUTE=stopped' | tail -n 1)" "DIALOG=final-list-item"
case_end

case_begin "placement-merges-after-its-dialog-is-approved" "skills/issue-create/scripts/run-placement.sh"
new_user; user text "$SID" "$TITLE" "yes, file it" "$K1" "$K2"; into
check "first run asks for the dialog" "$ROUTES" "ROUTE=stopped|DIALOG=final-list-item"
dialog_payload final-list-item --claim "$ART" "${KEYS[@]}" --text-unjudged
user approve "$SID" "$PAYLOAD"; two_answers "placement"; into
check "after the approval: merged" "$ROUTES" "ROUTE=merged"
into
check "one approval merges once" "$ROUTES" "ROUTE=stopped"
case_end

case_begin "bundle-defer-passes-after-its-dialog-is-approved" "skills/issue-create/scripts/eval-confirm-gate.sh"
final bundle MEDIUM upheld MEDIUM
new_user; user text "$SID" "$TITLE" "yes, file it" "$K1" "$K2"
ev "$FINAL" "${KEYS[@]}"
check "first run defers and asks for the dialog" "$EV" "confirm: no|reasons: |defer: yes|dialog: final-list-item"
dialog_payload final-list-item --claim "$CLAIM" "${KEYS[@]}" --text-unjudged
user approve "$SID" "$PAYLOAD"; two_answers "bundle"; ev "$FINAL" "${KEYS[@]}"
check "after the approval: neither confirm nor defer" "$EV" "confirm: no|reasons: "
case_end

case_begin "g0-reason-goes-away-after-the-approval" "skills/issue-create/scripts/eval-confirm-gate.sh"
final single MEDIUM upheld MEDIUM
new_user; ev "$FINAL"
check "before: G0 asks" "$EV" "confirm: yes|reasons: G0"
dialog_payload confirm-gate --final "$FINAL" --claim "$CLAIM" --reasons G0
user approve "$SID" "$PAYLOAD"; ev "$FINAL"
check "after: G0 is gone" "$EV" "confirm: no|reasons: "
case_end

case_begin "g3-approval-used-after-review-rerun" "skills/issue-create/scripts/eval-confirm-gate.sh"
final rerun MEDIUM upheld MEDIUM
mv "$T_ROOT/rerun-final.json" "$T_ROOT/rerun-good.json"
new_user; ev "$FINAL"
check "no final artifact: G3 asks" "$EV" "confirm: yes|reasons: G3"
dialog_payload confirm-gate --final "$FINAL" --claim "$CLAIM" --reasons G3
user approve "$SID" "$PAYLOAD"
mv "$T_ROOT/rerun-good.json" "$T_ROOT/rerun-final.json"
ev "$FINAL"
check "with the final artifact in place: G0 does not ask again" "$EV" "confirm: no|reasons: "
case_end

# Jev is up here and would say yes, so only the length of the text can leave it unjudged.
node "$(np "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3329-filing-gate/jev-server.js")" "$(np "$T_ROOT/jev-port")" "$(np "$T_ROOT/jev-log")" > /dev/null 2>&1 &
JEV_PID=$!
for _ in {1..100}; do [[ -s "$T_ROOT/jev-port" ]] && break; sleep 0.1; done
JEV_URL="http://127.0.0.1:$(cat "$T_ROOT/jev-port")"
export JEV=on TYPESAFE_API_KEY=jev-test-sentinel-key-2460 JEV_BASE_URL="$JEV_URL"

case_begin "too-long-text-in-the-confirm-gate-becomes-a-dialog" "skills/issue-create/scripts/eval-confirm-gate.sh"
final long MEDIUM upheld MEDIUM
new_user; user text "$SID" "$TITLE" "[p=0.97] yes, file it"; ev "$FINAL"
check "control: Jev approves a short text" "$EV" "confirm: no|reasons: "
new_user; user text "$SID" "$TITLE" "$LONG_YES"; ev "$FINAL"
check "one finding: unjudged" "$EV" "confirm: yes|reasons: G0|text: unjudged"
new_user; user text "$SID" "$TITLE" "$LONG_YES" "$K1" "$K2"; ev "$FINAL" "${KEYS[@]}"
check "bundle: the dialog" "$EV" "confirm: no|reasons: |defer: yes|dialog: final-list-item"
case_end

case_begin "too-long-text-in-the-placement-becomes-a-dialog" "skills/issue-create/scripts/run-placement.sh"
new_user; user text "$SID" "$TITLE" "$LONG_YES" "$K1" "$K2"; into
check "placement: the dialog" "$ROUTES" "ROUTE=stopped|DIALOG=final-list-item"
case_end

export JEV=off
unset TYPESAFE_API_KEY JEV_BASE_URL
mkdir -p "$T_ROOT/codex-bin"
printf '#!/usr/bin/env bash\ncat > /dev/null\ncat "$CODEX_MOCK_OUT"\n' > "$T_ROOT/codex-bin/codex"
chmod +x "$T_ROOT/codex-bin/codex"
CANDIDATE='{"number":%s,"title":"c","state":"open","labels":[],"body":"b","relation_status":"resolved","parent_number":null,"parent_is_meta":false,"has_sub_issues":false}'
# reviewed <name> <survey verdict fields> <reviewer verdict fields> — FINAL by the real review script.
reviewed() {
  FINAL="$(np "$T_ROOT/$1-final.json")"
  # shellcheck disable=SC2059
  printf '{"schema_version":3,"proposal":{"title":"%s","severity":"MEDIUM","body":"b","background":"BG","changes":"CH"},%s,"same_fix":false,"reason":"r","relations_mode":"batched","relation_errors":[],"candidates":['"$CANDIDATE,$CANDIDATE"']}\n' "$TITLE" "$2" 10 11 > "$T_ROOT/$1-survey.json"
  printf '{%s,"same_fix":false,"worth_filing":true,"severity":"MEDIUM","reason":"r"}\n' "$3" > "$T_ROOT/$1-codex.txt"
  CODEX_MOCK_OUT="$T_ROOT/$1-codex.txt" PATH="$T_ROOT/codex-bin:$PATH" run_with_timeout 60 bash "$REVIEW" --artifact "$(np "$T_ROOT/$1-survey.json")" --out "$FINAL" --no-log > /dev/null 2>&1
}

case_begin "related-only-difference-no-confirm" "bin/github-issues/review-survey-verdict-codex.sh"
reviewed related '"verdict":"sibling","target":null,"children":[],"related":[10]' '"verdict":"sibling","target":null,"children":[],"related":[11]'
new_user; user prompt "$SID" "/issue-create"; ev "$FINAL"
check "a different related list alone asks nothing" "$EV" "confirm: no|reasons: "
case_end

case_begin "disputed-still-confirms" "bin/github-issues/review-survey-verdict-codex.sh"
reviewed disputed '"verdict":"none","target":null,"children":[],"related":[]' '"verdict":"sibling","target":null,"children":[],"related":[11]'
new_user; user prompt "$SID" "/issue-create"; ev "$FINAL"
check "a different verdict asks through G2" "$EV" "confirm: yes|reasons: G2"
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
exit "$FAIL"
