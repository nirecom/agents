#!/usr/bin/env bash
# feature-3198-run-placement.sh — #3198 Step F: the --placement-into / --placement-parent route.
# Tests: skills/issue-create/scripts/run-placement.sh
# Tags: TL2, scope:issue-specific, issue-create, placement, merge-comment, meta-parent, finding-key, bundle-approval, worktree-notes, fail-closed, gh, issue-3198, pwsh-not-required
# TL2: the script runs as a subprocess in a throwaway feature-branch repo; gh is the scripted stub.
# Assumed interface: run-placement.sh --placement-into N|--placement-parent N --title T --background B
#   --changes C --out <artifact> --notes <path> --finding-key K... ; stdout carries one ROUTE= line.
# TL3 gap (category: skill-orchestration): /issue-create following ROUTE= into Phase 2 / Phase 3.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

readonly T_ROOT="$(make_tmp)"
harness_isolate "$T_ROOT"
trap 'cd /; rm -rf "$T_ROOT"' EXIT
unset GH_REPO GITLAB_HOSTNAME GITLAB_SSH_HOSTNAME
export ENFORCE_WORKTREE=on DEFAULT_BRANCHES=main
export CLAUDE_TRANSCRIPT_BASE_DIR="$T_ROOT/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"
# G0 reads the session from CLAUDE_CODE_SESSION_ID: a fixed fixture id under the pinned state dir.
export CLAUDE_CODE_SESSION_ID="3198d00d-0000-4000-8000-000000003198"
APPROVAL="$WORKFLOW_STATE_DIR/$CLAUDE_CODE_SESSION_ID.finding-filing-approval"
RP="$SCRIPT_CHECKOUT_ROOT/skills/issue-create/scripts/run-placement.sh"

REPO="$T_ROOT/repo"
harness_git_init "$REPO"
git -C "$REPO" config user.email t@example.com
git -C "$REPO" config user.name t
git -C "$REPO" config core.autocrlf false
git -C "$REPO" remote add origin https://github.com/example/repo.git
printf 'base\n' > "$REPO/README.md"
git -C "$REPO" add README.md
git -C "$REPO" commit -q -m base
git -C "$REPO" branch -M main
git -C "$REPO" checkout -q -b feature/3198-place
NOTES="$REPO/WORKTREE_NOTES.md"
NOTES_M="$(np "$NOTES")"
cd "$REPO" || exit 1

STUB_OUT="$(node "$(np "$SCRIPT_CHECKOUT_ROOT/tests/lib/gh-scripted-stub.js")" setup "$(np "$T_ROOT/stub")")"
STUB_BIN="${STUB_OUT%%$'\n'*}"
PRELOAD="${STUB_OUT#*$'\n'}"
command -v cygpath >/dev/null 2>&1 && STUB_BIN="$(cygpath -u "$STUB_BIN")"
export PATH="$STUB_BIN:$PATH"
export NODE_OPTIONS="--require \"$PRELOAD\""
export F2940_GH_SPEC="$(np "$T_ROOT/spec.json")"
export F2940_GH_LOG="$(np "$T_ROOT/gh-calls.jsonl")"
if ! [ "$(command -v gh 2>/dev/null)" -ef "$STUB_BIN/gh" ]; then echo "FATAL: gh is not the stub"; exit 1; fi

check() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$3] got=[$2]"; fi; }
check_contains() { case "$2" in *"$3"*) pass "$1" ;; *) fail "$1" "missing [$3] in: $(printf '%s' "$2" | head -c 600)" ;; esac; }
key() { node -e 'process.stdout.write(require("crypto").createHash("sha256").update(process.argv[1]+"\n"+process.argv[2]).digest("hex").slice(0,8))' "$1" "$2"; }
sha() { node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$1"; }
iss() { printf '{"match":"^issue view %s( |$)","stdout":{"number":%s,"state":"%s","url":"https://github.com/example/repo/issues/%s"}}' "$1" "$1" "$2" "$1"; }
# spec <comment-exit> — 21 OPEN, 22 CLOSED, 23 OPEN in another repo, 24 OPEN non-meta, 25 OPEN meta
# parent; the comment reply.
spec() {
  printf '{"rules":[{"match":"^repo view.*--jq","stdout":"example/repo"},{"match":"^repo view","stdout":{"nameWithOwner":"example/repo"}},{"match":"^issue view 24 .*labels","stdout":"false\\nfalse"},{"match":"^issue view 25 .*labels","stdout":"true\\ntrue"},{"match":"^issue view 23( |$)","stdout":{"number":23,"state":"OPEN","url":"https://github.com/other/elsewhere/issues/23"}},%s,%s,%s,%s,{"match":"^issue comment","exit":%s,"stdout":"https://github.com/example/repo/issues/21#issuecomment-1"}],"fallback":{"exit":1,"stderr":"not found"}}\n' \
    "$(iss 21 OPEN)" "$(iss 22 CLOSED)" "$(iss 24 OPEN)" "$(iss 25 OPEN)" "${1:-0}" > "$T_ROOT/spec.json"
  rm -f "$T_ROOT/gh-calls.jsonl"
}
gh_called() { [[ -s "$T_ROOT/gh-calls.jsonl" ]] && echo yes || echo no; }
commented() { grep -q '"comment"' "$T_ROOT/gh-calls.jsonl" 2>/dev/null && echo yes || echo no; }
# comment_calls — "<count>|<targets>|<body-has-title>" over every `gh issue comment` call.
comment_calls() { node -e 'let c=[];try{c=require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean).map(JSON.parse).filter(r=>r.args[0]==="issue"&&r.args[1]==="comment")}catch(e){}process.stdout.write(c.length+"|"+c.map(r=>r.args[2]).join(",")+"|"+c.every(r=>String(r.bodyFile||"").includes("Save encoding bugs")))' "$(np "$T_ROOT/gh-calls.jsonl")"; }
# approve <keys-json> — one fresh final-list answer approving exactly this key set.
approve() { local k; IFS=, read -r -a k <<< "${1//\"/}"; node "$(np "$SCRIPT_CHECKOUT_ROOT/tests/lib/filing-approval-rows.js")" "$(np "$WORKFLOW_STATE_DIR")" "$CLAUDE_CODE_SESSION_ID" answer "${k[@]}"; }

B1="Save drops the CRLF ending"; B2="Save rewrites the BOM"
K1="$(key BugsFound "$B1")"; K2="$(key BugsFound "$B2")"
# The consult record the placement is matched against lives in the pinned plans dir (harness_isolate).
CONSULT="$WORKFLOW_PLANS_DIR/$CLAUDE_CODE_SESSION_ID-followup-consult.json"
case "$CONSULT" in "$T_ROOT"/*) ;; *) echo "FATAL: the consult record is outside the fixture: $CONSULT"; exit 1 ;; esac
notes() { printf '# Worktree Notes\n\n## BugsFound\n- %s <!-- severity: medium --> <!-- pr-scope: other -->\n- %s <!-- severity: medium --> <!-- pr-scope: other -->\n\n## RelatedTasks\n' "$B1" "$B2" > "$NOTES"; rm -f "$APPROVAL" "$CONSULT"; }
# consult_record <keys-json> <kind> <number> — a resolved record with one option holding that placement.
consult_record() { printf '{"result":{"options":[{"keys":[%s],"placement":{"kind":"%s","number":"%s"}}]}}\n' "$1" "$2" "$3" > "$CONSULT"; }
BOTH="\"$K1\",\"$K2\""
ART="$(np "$T_ROOT/artifact.json")"
place() { rm -f "$T_ROOT/artifact.json"; run_with_timeout 90 bash "$RP" "$@" --title "Save encoding bugs" --background "Two save bugs" --changes "Fix both" --out "$ART" --notes "$NOTES_M" --finding-key "$K1" --finding-key "$K2" 2>&1; }
route() { printf '%s\n' "$1" | sed -n 's/^ROUTE=//p' | head -n 1; }

case_begin "into-an-open-issue-with-every-approval-merges-and-annotates-every-key" "skills/issue-create/scripts/run-placement.sh"
notes; spec 0; approve "$BOTH"; consult_record "$BOTH" into 21
out="$(place --placement-into 21)"
check "merged: ROUTE=merged" "$(route "$out")" "merged"
check "merged: one comment added" "$(commented)" "yes"
check "merged: exactly one comment, on #21, carrying the title" "$(comment_calls)" "1|21|true"
check_contains "merged: first key annotated" "$(grep -F "$B1" "$NOTES" || true)" "<!-- promoted: #21 -->"
check_contains "merged: second key annotated" "$(grep -F "$B2" "$NOTES" || true)" "<!-- promoted: #21 -->"
case_end

case_begin "into-artifact-body-carries-background-and-changes" "skills/issue-create/scripts/run-placement.sh"
# G0 judges the user's words against proposal.body, so it must hold more than the title on both outcomes.
body_has() { node -e 'let b="";try{b=String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).proposal.body)}catch(e){}process.stdout.write(process.argv.slice(2).map(s=>b.includes(s)).join("/"))' "$ART" "$@"; }
for want in merged stopped; do
  notes; spec 0; consult_record "$BOTH" into 21
  if [[ "$want" == "merged" ]]; then approve "$BOTH"; fi
  out="$(place --placement-into 21)"
  check "body, $want: premise: ROUTE=$want" "$(route "$out")" "$want"
  check "body, $want: background and changes" "$(body_has "Two save bugs" "Fix both")" "true/true"
done
case_end

case_begin "into-without-every-approval-stops-and-marks-nothing" "skills/issue-create/scripts/run-placement.sh"
notes; spec 0; approve "\"$K1\""; consult_record "$BOTH" into 21
before="$(sha "$NOTES")"
out="$(place --placement-into 21)"
check "stopped: ROUTE=stopped" "$(route "$out")" "stopped"
check "stopped: no DIALOG= line, the user wrote no text" "$(printf '%s\n' "$out" | grep -c '^DIALOG=')" "0"
check "stopped: no comment" "$(commented)" "no"
check "stopped: notes unchanged" "$(sha "$NOTES")" "$before"
case_end

case_begin "into-comment-failure-is-failed-and-marks-nothing" "skills/issue-create/scripts/run-placement.sh"
notes; spec 1; approve "$BOTH"; consult_record "$BOTH" into 21
before="$(sha "$NOTES")"
out="$(place --placement-into 21)"
check "failed: ROUTE=failed" "$(route "$out")" "failed"
check "failed: notes unchanged" "$(sha "$NOTES")" "$before"
case_end

case_begin "ineligible-target-falls-back-to-the-survey" "skills/issue-create/scripts/run-placement.sh"
# 23 is OPEN but in another repo: only a placement-check re-validation (Step F), not an OPEN-only
# inline check, sends it to the survey. The consult record matches, so the reason is placement-check.
for arg in "--placement-into 22" "--placement-into 23" "--placement-into 404" "--placement-parent 24"; do
  notes; spec 0; approve "$BOTH"
  kind="${arg%% *}"; kind="${kind#--placement-}"
  consult_record "$BOTH" "$kind" "${arg##* }"
  before="$(sha "$NOTES")"
  # shellcheck disable=SC2086
  out="$(place $arg)"
  check "$arg: ROUTE=survey" "$(route "$out")" "survey"
  check_contains "$arg: placement-check is the reason" "$out" "is not eligible; falling back to the survey"
  check "$arg: the consult record matched" "$(printf '%s' "$out" | grep -c 'consult record:')" "0"
  check "$arg: no comment" "$(commented)" "no"
  check "$arg: notes unchanged" "$(sha "$NOTES")" "$before"
done
case_end

case_begin "meta-parent-writes-a-sub-of-artifact" "skills/issue-create/scripts/run-placement.sh"
notes; spec 0; consult_record "$BOTH" parent 25
before="$(sha "$NOTES")"
out="$(place --placement-parent 25)"
check "parent: ROUTE=artifact" "$(route "$out")" "artifact"
art="$(node -e 'try{const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(a.verdict)+"/"+String(a.target))}catch(e){process.stdout.write("unreadable")}' "$ART")"
check "parent: artifact is sub-of #25" "$art" "sub-of/25"
check "parent: no comment" "$(commented)" "no"
check "parent: notes unchanged" "$(sha "$NOTES")" "$before"
case_end

case_begin "bad-arguments-exit-2-before-any-effect" "skills/issue-create/scripts/run-placement.sh"
# Each row is refused by usage(): a regressed guard would route instead (e.g. the double flag to a merge).
REST=(--title "Save encoding bugs" --background "Two save bugs" --changes "Fix both" --out "$ART" --notes "$NOTES_M")
declare -A BAD_ARGS=(
  [placement-flag-twice]="--placement-parent 25 --placement-into 21 --finding-key $K1"
  [no-finding-key]="--placement-into 21"
  [empty-finding-key]="--placement-into 21 --finding-key EMPTY"
  [unknown-flag]="--placement-into 21 --finding-key $K1 --bogus x"
  [trailing-flag-without-value]="--placement-into 21 --finding-key $K1 --finding-key"
)
for name in "${!BAD_ARGS[@]}"; do
  notes; spec 0; approve "\"$K1\",\"$K2\""
  rm -f "$T_ROOT/artifact.json"
  read -r -a extra <<< "${BAD_ARGS[$name]}"
  for i in "${!extra[@]}"; do [[ "${extra[$i]}" == "EMPTY" ]] && extra[i]=""; done
  before="$(sha "$NOTES")"
  # The no-value row must keep its flag last, so REST goes first.
  out="$(run_with_timeout 90 bash "$RP" "${REST[@]}" "${extra[@]}" 2>&1)"; rc=$?
  check "$name: exit 2" "$rc" "2"
  check "$name: no ROUTE= line" "$(route "$out")" ""
  check "$name: no gh comment call" "$(commented)" "no"
  check "$name: notes unchanged" "$(sha "$NOTES")" "$before"
  check "$name: no artifact" "$([[ -e "$T_ROOT/artifact.json" ]] && echo yes || echo no)" "no"
done
case_end

case_begin "placement-not-in-the-consult-record-falls-back-before-any-gh-call" "skills/issue-create/scripts/run-placement.sh"
# Every approval is present and the targets are eligible: only the record match keeps the route at the
# survey. The keys column names the record's key set (both / one = K1 only / three = K1 K2 + a stranger).
while IFS='|' read -r name arg rec sid; do
  [[ -z "$name" || "$name" =~ ^[[:space:]]*# ]] && continue
  name="${name//[[:space:]]/}"; sid="${sid//[[:space:]]/}"
  read -r keyset rkind rnum <<< "$rec"
  notes; spec 0; approve "$BOTH"
  case "$keyset" in
    NONE) ;;
    UNRESOLVED) printf '{"keys":[%s],"pm_session":""}\n' "$BOTH" > "$CONSULT" ;;
    both) consult_record "$BOTH" "$rkind" "$rnum" ;;
    one) consult_record "\"$K1\"" "$rkind" "$rnum" ;;
    three) consult_record "$BOTH,\"0badc0de\"" "$rkind" "$rnum" ;;
  esac
  before="$(sha "$NOTES")"
  # shellcheck disable=SC2086
  if [[ "$sid" == "EMPTY" ]]; then out="$(CLAUDE_CODE_SESSION_ID="" place $arg < /dev/null)"; rc=$?
  else out="$(place $arg < /dev/null)"; rc=$?; fi
  check "$name: exit 0" "$rc" "0"
  check "$name: ROUTE=survey" "$(route "$out")" "survey"
  check_contains "$name: the record names the reason" "$out" "the placement falls back to the survey"
  check "$name: no gh call" "$(gh_called)" "no"
  check "$name: no artifact" "$([[ -e "$T_ROOT/artifact.json" ]] && echo yes || echo no)" "no"
  check "$name: notes unchanged" "$(sha "$NOTES")" "$before"
done <<'TABLE'
no-record-into        | --placement-into 21   | NONE
no-record-parent      | --placement-parent 25 | NONE
unresolved-into       | --placement-into 21   | UNRESOLVED
unresolved-parent     | --placement-parent 25 | UNRESOLVED
other-number-into     | --placement-into 21   | both into 22
other-number-parent   | --placement-parent 25 | both parent 24
other-kind-into       | --placement-into 21   | both parent 21
other-kind-parent     | --placement-parent 25 | both into 25
missing-key-into      | --placement-into 21   | one into 21
missing-key-parent    | --placement-parent 25 | one parent 25
extra-key-into        | --placement-into 21   | three into 21
extra-key-parent      | --placement-parent 25 | three parent 25
empty-session-into    | --placement-into 21   | both into 21   | EMPTY
empty-session-parent  | --placement-parent 25 | both parent 25 | EMPTY
TABLE
case_end

case_begin "malformed-finding-key-exits-2-before-any-effect" "skills/issue-create/scripts/run-placement.sh"
# A comma value would join the batch ref list as a line number; the record and approvals match, so a
# regressed key check would go on to merge.
BAD_KEYS=("deadbeef,12" "DEADBEEF" "deadbee" "deadbeef0" "")
for bad in "${BAD_KEYS[@]}"; do
  notes; spec 0; approve "$BOTH"; consult_record "$BOTH" into 21
  before="$(sha "$NOTES")"
  out="$(run_with_timeout 90 bash "$RP" --placement-into 21 --title "Save encoding bugs" --background "Two save bugs" --changes "Fix both" --out "$ART" --notes "$NOTES_M" --finding-key "$K1" --finding-key "$bad" 2>&1)"; rc=$?
  check "[$bad]: exit 2" "$rc" "2"
  check "[$bad]: no ROUTE= line" "$(route "$out")" ""
  check "[$bad]: no gh call" "$(gh_called)" "no"
  check "[$bad]: no artifact" "$([[ -e "$T_ROOT/artifact.json" ]] && echo yes || echo no)" "no"
  check "[$bad]: notes unchanged" "$(sha "$NOTES")" "$before"
done
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
exit "$FAIL"
