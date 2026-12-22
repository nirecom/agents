#!/usr/bin/env bash
# Tests: skills/issue-create/scripts/run-placement.sh, skills/issue-create/scripts/make-empty-verdict.sh, skills/issue-create/scripts/run-bulk-dispatch.sh
# Tags: TL2, scope:issue-specific, issue-2831, issue-create, cross-repo, target-repo, artifact, placement, bulk-sub-of, gh-stub
set -uo pipefail

# #2831: the target repository chosen in Phase 0b rides on the artifact (target_repo) from the survey
# artifact to the final artifact, run-placement aims its flag-less gh helpers at it through GH_REPO,
# and the bulk entry forwards --final-artifact to the dispatcher (which owns the claim).
# The cwd repo's origin (example/cwd-repo) differs from the target, as in a cross-repo filing.
# TL3 gap (category: skill-orchestration): /issue-create passing the Phase 0b repo to each script.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

readonly T_ROOT="$(make_tmp)"
harness_isolate "$T_ROOT"
trap 'cd /; rm -rf "$T_ROOT"' EXIT
unset GH_REPO GITLAB_HOSTNAME GITLAB_SSH_HOSTNAME ISSUE_CREATE_CLAIM
export CLAUDE_TRANSCRIPT_BASE_DIR="$T_ROOT/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"
export CLAUDE_CODE_SESSION_ID="2831d00d-0000-4000-8000-000000002831"

SCRIPTS="$SCRIPT_CHECKOUT_ROOT/skills/issue-create/scripts"
TARGET="example-owner/target-repo"

REPO="$T_ROOT/repo"
harness_git_init "${REPO:?}"
git -C "${REPO:?}" remote add origin https://github.com/example/cwd-repo.git
cd "$REPO" || exit 1

check() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$3] got=[$2]"; fi; }
# field <json-file> <expr over a> — prints the expression's value, or "unreadable".
field() { node -e 'try{const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(eval(process.argv[2])))}catch(e){process.stdout.write("unreadable")}' "$(np "$1")" "$2"; }

case_begin "make-empty-verdict writes target_repo; without the flag the key is absent" "skills/issue-create/scripts/make-empty-verdict.sh"
OUT1="$T_ROOT/mev-with.json"
run_with_timeout 60 bash "$SCRIPTS/make-empty-verdict.sh" "$OUT1" none --title "Clean title" --background b --changes c --target-repo "$TARGET" > /dev/null 2> "$T_ROOT/err"
rc=$?
check "with --target-repo: exit 0 ($(head -c 300 "$T_ROOT/err"))" "$rc" "0"
check "with --target-repo: target_repo written" "$(field "$OUT1" 'a.target_repo')" "$TARGET"
check "with --target-repo: verdict kept" "$(field "$OUT1" 'a.verdict')" "none"
OUT2="$T_ROOT/mev-without.json"
run_with_timeout 60 bash "$SCRIPTS/make-empty-verdict.sh" "$OUT2" none --title "Clean title" --background b --changes c > /dev/null 2>&1
check "without --target-repo: exit 0" "$?" "0"
check "without --target-repo: no target_repo key" "$(field "$OUT2" '"target_repo" in a')" "false"
case_end

case_begin "the target_repo survives the review copy on the codex-skip path" "skills/issue-create/scripts/make-empty-verdict.sh"
NO_CODEX_PATH=""
_ifs_save="$IFS"
IFS=:
for d in $PATH; do
    [ -n "$d" ] || continue
    if [ -x "$d/codex" ] || [ -x "$d/codex.exe" ] || [ -x "$d/codex.cmd" ]; then continue; fi
    NO_CODEX_PATH="${NO_CODEX_PATH:+$NO_CODEX_PATH:}$d"
done
IFS="$_ifs_save"
if ! PATH="$NO_CODEX_PATH" command -v node > /dev/null 2>&1; then
    mkdir -p "$T_ROOT/node-shim"
    printf '%s\n' '#!/usr/bin/env bash' "exec \"$(command -v node)\" \"\$@\"" > "$T_ROOT/node-shim/node"
    chmod +x "$T_ROOT/node-shim/node"
    NO_CODEX_PATH="$T_ROOT/node-shim:$NO_CODEX_PATH"
fi
# The survey artifact is built here (legacy output + target_repo) so this case does not hang on the
# make-empty-verdict case above: review-survey-verdict-codex.sh is unchanged by #2831.
SURVEY="$T_ROOT/survey.json"
node -e 'const fs=require("fs");const a=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));a.target_repo=process.argv[3];fs.writeFileSync(process.argv[2],JSON.stringify(a,null,2)+"\n")' "$(np "$OUT2")" "$(np "$SURVEY")" "$TARGET"
FINAL="$T_ROOT/final.json"
out="$(PATH="$NO_CODEX_PATH" run_with_timeout 60 bash "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/review-survey-verdict-codex.sh" --artifact "$SURVEY" --out "$FINAL" --no-log 2>&1)"
check "codex skip: review_result skipped" "$(printf '%s\n' "$out" | sed -n 's/^review_result: //p' | tail -n 1)" "skipped"
check "codex skip: final keeps target_repo" "$(field "$FINAL" 'a.target_repo')" "$TARGET"
check "codex skip: review.status skipped" "$(field "$FINAL" 'a.review && a.review.status')" "skipped"
case_end

# gh scripted stub (logs args + GH_REPO per call). #25 is an OPEN meta parent in the TARGET repo; the cwd
# repo is another repo, so placement-check passes only when its gh calls are aimed at the target.
STUB_OUT="$(node "$(np "$SCRIPT_CHECKOUT_ROOT/tests/lib/gh-scripted-stub.js")" setup "$(np "$T_ROOT/stub")")"
STUB_BIN="${STUB_OUT%%$'\n'*}"
PRELOAD="${STUB_OUT#*$'\n'}"
command -v cygpath > /dev/null 2>&1 && STUB_BIN="$(cygpath -u "$STUB_BIN")"
export PATH="$STUB_BIN:$PATH"
export NODE_OPTIONS="--require \"$PRELOAD\""
export F2940_GH_SPEC="$(np "$T_ROOT/spec.json")"
export F2940_GH_LOG="$(np "$T_ROOT/gh-calls.jsonl")"
if ! [ "$(command -v gh 2>/dev/null)" -ef "$STUB_BIN/gh" ]; then echo "FATAL: gh is not the stub"; exit 1; fi
printf '{"rules":[{"match":"^repo view.*--jq","stdout":"%s"},{"match":"^repo view","stdout":{"nameWithOwner":"%s"}},{"match":"^issue view 25 .*labels","stdout":"true\\ntrue"},{"match":"^issue view 25( |$)","stdout":{"number":25,"state":"OPEN","url":"https://github.com/%s/issues/25"}}],"fallback":{"exit":1,"stderr":"not found"}}\n' "$TARGET" "$TARGET" "$TARGET" > "$T_ROOT/spec.json"
key() { node -e 'process.stdout.write(require("crypto").createHash("sha256").update(process.argv[1]+"\n"+process.argv[2]).digest("hex").slice(0,8))' "$1" "$2"; }
K1="$(key BugsFound "Save drops the CRLF ending")"
CONSULT="$WORKFLOW_PLANS_DIR/$CLAUDE_CODE_SESSION_ID-followup-consult.json"
case "$CONSULT" in "$T_ROOT"/*) ;; *) echo "FATAL: the consult record is outside the fixture: $CONSULT"; exit 1 ;; esac
NOTES="$REPO/WORKTREE_NOTES.md"
printf '# Worktree Notes\n\n## BugsFound\n- Save drops the CRLF ending <!-- severity: medium --> <!-- pr-scope: other -->\n' > "$NOTES"

case_begin "run-placement --target-repo aims placement-check at the target and stamps the artifact" "skills/issue-create/scripts/run-placement.sh"
printf '{"result":{"options":[{"keys":["%s"],"placement":{"kind":"parent","number":"25"}}]}}\n' "$K1" > "$CONSULT"
rm -f "$T_ROOT/gh-calls.jsonl" "$T_ROOT/place.json"
ART="$(np "$T_ROOT/place.json")"
out="$(run_with_timeout 90 bash "$SCRIPTS/run-placement.sh" --target-repo "$TARGET" --placement-parent 25 --title "Save encoding bugs" --background "Two save bugs" --changes "Fix both" --out "$ART" --notes "$(np "$NOTES")" --finding-key "$K1" 2>&1)"
check "placement: ROUTE=artifact ($(printf '%s' "$out" | head -c 300))" "$(printf '%s\n' "$out" | sed -n 's/^ROUTE=//p' | head -n 1)" "artifact"
check "placement: artifact is sub-of #25" "$(field "$T_ROOT/place.json" 'a.verdict + "/" + a.target')" "sub-of/25"
check "placement: artifact carries target_repo" "$(field "$T_ROOT/place.json" 'a.target_repo')" "$TARGET"
GHREPOS="$(node -e 'let c=[];try{c=require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean).map(JSON.parse)}catch(e){}process.stdout.write(c.length+"|"+[...new Set(c.map(r=>String(r.ghRepo)))].join(","))' "$(np "$T_ROOT/gh-calls.jsonl")")"
case "$GHREPOS" in
    0\|*) fail "placement: placement-check made no gh call" "$GHREPOS" ;;
    *\|"$TARGET") pass "placement: every gh call saw GH_REPO=$TARGET" ;;
    *) fail "placement: a gh call missed GH_REPO" "$GHREPOS" ;;
esac
case_end

# A checkout copy whose dispatcher only records its argv: the bulk entry is the unit under test.
CO="$T_ROOT/co"
mkdir -p "$CO/skills/issue-create/scripts" "$CO/bin/github-issues"
cp -p "$SCRIPTS/run-bulk-dispatch.sh" "$CO/skills/issue-create/scripts/"
printf '%s\n' '#!/usr/bin/env bash' 'printf "%s\n" "$@" > "$BULK_ARGV_LOG"' 'echo https://github.com/example-owner/target-repo/issues/301' > "$CO/bin/github-issues/issue-create-dispatch.sh"
chmod +x "$CO/bin/github-issues/issue-create-dispatch.sh"
export BULK_ARGV_LOG="$T_ROOT/bulk-argv.txt"
MANIFEST="$WORKFLOW_PLANS_DIR/$CLAUDE_CODE_SESSION_ID-bulk-dispatch-9.tsv"
FA="$(np "$FINAL")"

case_begin "run-bulk-dispatch forwards --final-artifact to the dispatcher" "skills/issue-create/scripts/run-bulk-dispatch.sh"
rm -f "$BULK_ARGV_LOG"
printf 'child one\tbody one\n' | run_with_timeout 60 bash "$CO/skills/issue-create/scripts/run-bulk-dispatch.sh" "$MANIFEST" 9 --final-artifact "$FA" -- --origin-session "$CLAUDE_CODE_SESSION_ID" > "$T_ROOT/bulk-out" 2> "$T_ROOT/bulk-err"
check "bulk: exit 0 ($(head -c 300 "$T_ROOT/bulk-err"))" "$?" "0"
ARGV="$(tr '\n' ' ' < "$BULK_ARGV_LOG" 2>/dev/null)"
# Split at the first standalone `--`: the flag must be a dispatcher option, not passthrough.
HEAD_ARGS="$(awk '$0=="--"{exit} {printf "%s ", $0}' "$BULK_ARGV_LOG" 2>/dev/null)"
TAIL_ARGS="$(awk 'seen{printf "%s ", $0} $0=="--"{seen=1}' "$BULK_ARGV_LOG" 2>/dev/null)"
case "$HEAD_ARGS" in
    *"--final-artifact $FA "*) pass "bulk: --final-artifact reaches the dispatcher before --" ;;
    *) fail "bulk: --final-artifact not a dispatcher option" "argv=[$ARGV]" ;;
esac
case "$TAIL_ARGS" in
    *--final-artifact*) fail "bulk: --final-artifact leaked into the passthrough" "argv=[$ARGV]" ;;
    *) pass "bulk: passthrough carries no --final-artifact" ;;
esac
case "$ARGV" in
    *"--verdict bulk-sub-of --parent 9 "*) pass "bulk: verdict and parent kept" ;;
    *) fail "bulk: verdict/parent lost" "argv=[$ARGV]" ;;
esac
case "$ARGV" in
    *"-- --origin-session $CLAUDE_CODE_SESSION_ID "*) pass "bulk: passthrough kept after --" ;;
    *) fail "bulk: passthrough lost" "argv=[$ARGV]" ;;
esac
check "bulk: manifest holds the stdin rows" "$(cat "$MANIFEST" 2>/dev/null)" "$(printf 'child one\tbody one')"
case_end

case_begin "run-bulk-dispatch without --final-artifact adds none (WORKFLOW_OFF exit stays open)" "skills/issue-create/scripts/run-bulk-dispatch.sh"
rm -f "$BULK_ARGV_LOG"
printf 'child one\tbody one\n' | run_with_timeout 60 bash "$CO/skills/issue-create/scripts/run-bulk-dispatch.sh" "$MANIFEST" 9 -- --origin-session "$CLAUDE_CODE_SESSION_ID" > /dev/null 2>&1
check "bulk legacy: exit 0" "$?" "0"
ARGV="$(tr '\n' ' ' < "$BULK_ARGV_LOG" 2>/dev/null)"
case "$ARGV" in
    *--final-artifact*) fail "bulk legacy: an unrequested --final-artifact appeared" "argv=[$ARGV]" ;;
    *"--manifest "*"-- --origin-session"*) pass "bulk legacy: argv unchanged" ;;
    *) fail "bulk legacy: argv shape changed" "argv=[$ARGV]" ;;
esac
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
exit "$FAIL"
