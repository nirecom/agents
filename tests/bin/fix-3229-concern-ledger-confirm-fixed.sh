#!/usr/bin/env bash
# tests/bin/fix-3229-concern-ledger-confirm-fixed.sh
# Tests: bin/concern-ledger-confirm-fixed, bin/lib/concern-ledger/confirm-fixed.sh
# Tags: TL2, concern-ledger, confirm-fixed, codex-review-loop, review-record, security, adversarial, idempotency, regression-3229, scope:issue-specific, pwsh-not-required
#
# #3229 D1 S1: `bin/concern-ledger-confirm-fixed --format F --session S --ids C1,C3` asks a stubbed
# codex about the named open/reopened HIGH concerns only. A `C<N>: RESOLVED <why>` line for a named
# ID resolves it (flag confirmed-fixed, one concern-journal row, producer confirm-fixed); NOT_RESOLVED,
# a missing line, an unnamed ID and a new finding change nothing. A non-HIGH, non-open, unknown or
# malformed ID is exit 2 with the ledger untouched and codex never called. The review record and the
# round counter are never written. TL3 gap: a real codex judging a real fix (TL4 in the detail plan).
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
G1="$(make_tmp)"
readonly G1
trap 'cd / 2>/dev/null; rm -rf "$G1"' EXIT
harness_isolate "$G1/iso"
unset CLAUDE_CODE_SESSION_ID
mkdir -p "$G1/empty-transcripts" "$G1/home" "$G1/cwd" "$G1/mock"
export CLAUDE_TRANSCRIPT_BASE_DIR="$G1/empty-transcripts"
cd "$G1/cwd" || exit 1

CLI="$SCRIPT_CHECKOUT_ROOT/bin/concern-ledger-confirm-fixed"
FMT=detail-plan
P="$WORKFLOW_PLANS_DIR"
export STUB_DIR="$G1/mock"
# The codex stub: records each call and its prompt (stdin), prints reply.txt, exits STUB_RC.
cat > "$G1/mock/codex" <<'STUB'
#!/usr/bin/env bash
cat > "$STUB_DIR/last-prompt.txt"
printf 'call\n' >> "$STUB_DIR/calls.txt"
cat "$STUB_DIR/reply.txt" 2>/dev/null
exit "${STUB_RC:-0}"
STUB
chmod +x "$G1/mock/codex"
# jrows <journal> <text-marker>: j1 rows of producer confirm-fixed with a `resolved` field for that concern.
cat > "$G1/jrows.awk" <<'AWK'
$1 == "j1" && $6 == "confirm-fixed" && index($0, m) > 0 {
    for (i = 1; i <= NF; i++) if ($i == "resolved") { n++; break }
}
END { print n + 0 }
AWK

ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=$2 got=$3"; fi; }
ck_has() { case "$3" in *"$2"*) pass "$1" ;; *) fail "$1" "missing [$2] in: $3" ;; esac; }
ck_lacks() { case "$3" in *"$2"*) fail "$1" "unexpected [$2] in: $3" ;; *) pass "$1" ;; esac; }
ctl() { printf '%s/%s.control' "$WORKFLOW_STATE_DIR" "$1"; }
ledger() { printf '%s/%s-concern-ledger.txt' "$(ctl "$1")" "$FMT"; }
journal() { printf '%s/%s-concern-journal.tsv' "$(ctl "$1")" "$FMT"; }
# seed <sid> <row...>: the plan artifact plus a live ledger; a row is ID:SEV:STATE:DISCRIM:TEXT.
seed() {
    local sid="$1" r id sev st d tx
    shift
    mkdir -p "$(ctl "$sid")"
    printf '# Detail\n\nthe reviewed plan body\n' > "$P/$sid-detail.md"
    printf '#concern-ledger-v2|%s|%s|cycle=1\n' "$FMT" "$sid" > "$(ledger "$sid")"
    for r in "$@"; do
        IFS=: read -r id sev st d tx <<< "$r"
        printf '%s|%s|%s|1|2|plan#s:correctness|%s|review-plan-codex|review-plan-codex|-|%s\n' "$id" "$sev" "$st" "$d" "$tx" >> "$(ledger "$sid")"
    done
}
field() { awk -F'|' -v id="$2" -v n="$3" '$1 == id { print $n }' "$(ledger "$1")" | tr -d '\r'; }
digest() { if [ -f "$1" ]; then cksum < "$1"; else printf 'absent'; fi; }
calls() { if [ -f "$STUB_DIR/calls.txt" ]; then wc -l < "$STUB_DIR/calls.txt" | tr -d ' '; else printf 0; fi; }
jrows() { if [ -f "$(journal "$1")" ]; then awk -F'\t' -v m="$2" -f "$G1/jrows.awk" "$(journal "$1")"; else printf 0; fi; }
# snap <sid>: name + checksum of every control-dir and plans-dir file except the ledger and the
# journal (the review record, the round counter and the artifact must stay byte-identical).
snap() {
    local f
    for f in "$(ctl "$1")"/* "$P"/*; do
        [ -f "$f" ] || continue
        case "${f##*/}" in "$FMT-concern-ledger.txt"|"$FMT-concern-journal.tsv"|*.lock) continue ;; esac
        printf '%s %s\n' "${f##*/}" "$(cksum < "$f")"
    done
}
# cf <reply> <codex-rc> <args...>: one CLI run with the stub first on PATH. Sets CF_RC / CF_OUT.
cf() {
    printf '%b' "$1" > "$STUB_DIR/reply.txt"
    local crc="$2"
    shift 2
    CF_RC=0
    ( export HOME="$G1/home" PATH="$G1/mock:$PATH" STUB_RC="$crc"; run_with_timeout 60 "$CLI" "$@" ) > "$G1/cf.out" 2>&1 || CF_RC=$?
    CF_OUT="$(cat "$G1/cf.out")"
}

case_begin "resolved-only-for-named-high-ids" "bin/lib/concern-ledger/confirm-fixed.sh"
S=g1-main
seed "$S" "C1:HIGH:open:a1a1a1a1:alpha-target-one guard missing" "C2:HIGH:open:b2b2b2b2:bravo-target-two retry missing" "C3:HIGH:reopened:c3c3c3c3:charlie-target-three lock missing" "C4:HIGH:open:d4d4d4d4:delta-not-named cache missing" "C5:MEDIUM:open:e5e5e5e5:echo-medium wording"
printf '3\n' > "$(ctl "$S")/$FMT-round-number.txt"
printf '2\n' > "$(ctl "$S")/$FMT-last-round.txt"
printf '{"run_id":"r1","round":1}\n' > "$(ctl "$S")/$FMT-review-rounds.jsonl"
BEFORE="$(snap "$S")"
rm -f "$STUB_DIR/calls.txt"
cf 'C1: RESOLVED the guard is now in place\nC2: NOT_RESOLVED the retry is still missing\nC4: RESOLVED an unnamed id\nC9: RESOLVED a brand new id\n1. [HIGH] a new finding that must be ignored\n' 0 --format "$FMT" --session "$S" --ids C1,C2,C3
ck "codex is asked exactly once" "1" "$(calls)"
PROMPT="$(cat "$STUB_DIR/last-prompt.txt" 2>/dev/null)"
ck_has "the prompt carries the named C1 text" "alpha-target-one" "$PROMPT"
ck_has "the prompt carries the named C2 text" "bravo-target-two" "$PROMPT"
ck_has "the prompt carries the named reopened C3 text" "charlie-target-three" "$PROMPT"
ck_lacks "the prompt omits the unnamed HIGH C4" "delta-not-named" "$PROMPT"
ck_lacks "the prompt omits the MEDIUM C5" "echo-medium" "$PROMPT"
ck "C1 (RESOLVED) becomes resolved" "resolved" "$(field "$S" C1 3)"
ck_has "C1 carries the confirmed-fixed flag" "confirmed-fixed" "$(field "$S" C1 10)"
ck "C2 (NOT_RESOLVED) stays open" "open" "$(field "$S" C2 3)"
ck_lacks "C2 has no confirmed-fixed flag" "confirmed-fixed" "$(field "$S" C2 10)"
ck "C3 (no answer line) stays reopened" "reopened" "$(field "$S" C3 3)"
ck "C4 (answered but not named) stays open" "open" "$(field "$S" C4 3)"
ck "C5 (MEDIUM) stays open" "open" "$(field "$S" C5 3)"
ck "the new finding adds no row" "5" "$(grep -c '^C[0-9]*|' "$(ledger "$S")")"
ck_lacks "no C9 row appears" "C9|" "$(cat "$(ledger "$S")")"
ck "the journal holds one confirm-fixed resolved row for C1" "1" "$(jrows "$S" alpha-target-one)"
ck "the journal holds no resolved row for C2" "0" "$(jrows "$S" bravo-target-two)"
ck "the journal holds no resolved row for C3" "0" "$(jrows "$S" charlie-target-three)"
ck "the journal holds no resolved row for C4" "0" "$(jrows "$S" delta-not-named)"
ck "the review record, round counter and artifact are unchanged" "$BEFORE" "$(snap "$S")"
case_end

case_begin "all-resolved-exits-0-and-rerun-is-refused-unchanged" "bin/concern-ledger-confirm-fixed"
S=g1-all
seed "$S" "C1:HIGH:open:a1a1a1a1:alpha-all one" "C2:HIGH:reopened:b2b2b2b2:bravo-all two"
cf 'C1: RESOLVED fixed by the new guard\nC2: RESOLVED fixed by the retry\n' 0 --format "$FMT" --session "$S" --ids C1,C2
ck "every named ID resolved exits 0" "0" "$CF_RC"
ck "C1 resolved" "resolved" "$(field "$S" C1 3)"
ck "C2 (reopened) resolved" "resolved" "$(field "$S" C2 3)"
ck "one journal row for C1" "1" "$(jrows "$S" alpha-all)"
ck "one journal row for C2" "1" "$(jrows "$S" bravo-all)"
L_BEFORE="$(digest "$(ledger "$S")")"
J_BEFORE="$(digest "$(journal "$S")")"
rm -f "$STUB_DIR/calls.txt"
cf 'C1: RESOLVED fixed\nC2: RESOLVED fixed\n' 0 --format "$FMT" --session "$S" --ids C1,C2
ck "a re-run on already-resolved IDs is refused with exit 2" "2" "$CF_RC"
ck "the re-run leaves the ledger byte-identical" "$L_BEFORE" "$(digest "$(ledger "$S")")"
ck "the re-run adds no journal row" "$J_BEFORE" "$(digest "$(journal "$S")")"
ck "the re-run never calls codex" "0" "$(calls)"
case_end

case_begin "broken-or-failed-codex-output-resolves-nothing" "bin/lib/concern-ledger/confirm-fixed.sh"
S=g1-broken
seed "$S" "C1:HIGH:open:a1a1a1a1:alpha-broken one" "C2:HIGH:open:b2b2b2b2:bravo-broken two" "C3:HIGH:open:c3c3c3c3:charlie-broken three"
cf 'C1 RESOLVED no colon\nC2: FIXED not a verdict\nC3: RESOLVEDX glued token\nnothing parseable here\n' 0 --format "$FMT" --session "$S" --ids C1,C2,C3
for id in C1 C2 C3; do ck "malformed answer: $id stays open" "open" "$(field "$S" "$id" 3)"; done
ck "malformed answer: no journal row" "0" "$(jrows "$S" broken)"
cf 'C1: RESOLVED looks fine\n' 1 --format "$FMT" --session "$S" --ids C1
ck "codex exiting non-zero: C1 stays open" "open" "$(field "$S" C1 3)"
if [ "$CF_RC" -ne 0 ]; then pass "codex exiting non-zero: the CLI does not report success"; else fail "codex exiting non-zero: the CLI does not report success" "rc=0 out=$CF_OUT"; fi
case_end

case_begin "code-review-format-passes-the-current-diff" "bin/lib/concern-ledger/confirm-fixed.sh"
# A code review's target is the uncommitted change (staged + unstaged), never the plan artifact.
S=g1-code
R="$G1/code-repo"
harness_git_init "$R"
git -C "$R" config user.email t@example.com
git -C "$R" config user.name t
printf 'base line\n' > "$R/a.txt"
printf 'base line\n' > "$R/b.txt"
git -C "$R" add -A
git -C "$R" commit -q -m base
printf 'base line\nstaged-diff-marker-3229\n' > "$R/a.txt"
git -C "$R" add a.txt
printf 'base line\nunstaged-diff-marker-3229\n' > "$R/b.txt"
FMT=security-code
seed "$S" "C1:HIGH:open:a1a1a1a1:alpha-code-target missing check"
cd "$R" || exit 1
cf 'C1: RESOLVED the check is now in the diff\n' 0 --format "$FMT" --session "$S" --ids C1
cd "$G1/cwd" || exit 1
PROMPT="$(cat "$STUB_DIR/last-prompt.txt" 2>/dev/null)"
ck "security-code: confirm-fixed exits 0" "0" "$CF_RC"
ck_has "security-code: the prompt carries the named C1 text" "alpha-code-target" "$PROMPT"
ck_has "security-code: the prompt carries the staged diff" "staged-diff-marker-3229" "$PROMPT"
ck_has "security-code: the prompt carries the unstaged diff" "unstaged-diff-marker-3229" "$PROMPT"
ck_lacks "security-code: the prompt omits the plan artifact" "the reviewed plan body" "$PROMPT"
ck "security-code: C1 becomes resolved" "resolved" "$(field "$S" C1 3)"
FMT=detail-plan
case_end

case_begin "invalid-ids-exit-2-without-codex" "bin/concern-ledger-confirm-fixed"
S=g1-reject
seed "$S" "C1:HIGH:open:a1a1a1a1:alpha-valid one" "C5:MEDIUM:open:e5e5e5e5:echo-medium" "C6:HIGH:resolved:f6f6f6f6:foxtrot-resolved" "C7:HIGH:rejected:a7a7a7a7:golf-rejected" "C8:LOW:open:b8b8b8b8:hotel-low"
L_BEFORE="$(digest "$(ledger "$S")")"
rm -f "$STUB_DIR/calls.txt"
for ids in C5 C8 C1,C5 C6 C7 C99 'C1;touch pwned1' 'C1,$(touch pwned2)' 'C1 C2' '../C1' ''; do
    cf 'C1: RESOLVED fixed\n' 0 --format "$FMT" --session "$S" --ids "$ids"
    ck "--ids '$ids' is refused with exit 2" "2" "$CF_RC"
    ck "--ids '$ids' leaves the ledger byte-identical" "$L_BEFORE" "$(digest "$(ledger "$S")")"
done
ck "no refused call reaches codex" "0" "$(calls)"
ck "a shell metacharacter in an ID runs nothing" "absent absent" "$(digest pwned1) $(digest pwned2)"
cf 'C1: RESOLVED fixed\n' 0 --format "$FMT" --session "$S"
ck "a missing --ids is exit 2" "2" "$CF_RC"
cf 'C1: RESOLVED fixed\n' 0 --format "../$FMT" --session "$S" --ids C1
ck "a path-like --format is exit 2" "2" "$CF_RC"
cf 'C1: RESOLVED fixed\n' 0 --format "$FMT" --session 'g1;x' --ids C1
ck "an unsafe --session is exit 2" "2" "$CF_RC"
ck "the ledger is still byte-identical" "$L_BEFORE" "$(digest "$(ledger "$S")")"
ck "C1 is still open" "open" "$(field "$S" C1 3)"
case_end

echo ""
echo "=== Results: $PASS passed, $FAIL failed, $SKIP skipped ==="
[ "$FAIL" -eq 0 ]
