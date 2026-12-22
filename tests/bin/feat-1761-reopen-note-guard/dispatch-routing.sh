#!/usr/bin/env bash
# tests/bin/feat-1761-reopen-note-guard/dispatch-routing.sh
# Tests: bin/github-issues/issue-create-dispatch.sh, bin/github-issues/reopen-with-update.sh
# Tags: issue-create, verdict, dispatch, reopen-note, routing, table-driven, scope:issue-specific, pwsh-not-required, TL2
# TL3 gap: the real GitHub comment body after a live reopen (token + network).
# Mitigation: WORKFLOW_USER_VERIFIED preflight (category: skill-orchestration).
# Split out of tests/bin/feat-1761-reopen-note-guard.sh, which asserts what
# reopen-with-update.sh DOES with a note; this file asserts the dispatcher's routing.
# Executed, not grepped: a source grep cannot tell whether `--note` is parsed, survives
# quoting, or leaks into a branch other than `reopen` — on sub-of / make-parent it
# would post an explanation for a decision never made, on someone else's issue.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
DISPATCH="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/issue-create-dispatch.sh"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"

PASS=0; FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1 — $2"; FAIL=$((FAIL + 1)); }
red()  { fail "$1" "RED-EXPECTED: issue-create-dispatch.sh does not support --note yet"; }

DISPATCH_PRESENT=no; [ -f "$DISPATCH" ] && DISPATCH_PRESENT=yes

# #2831: the dispatcher takes a claim on non-reopen verdicts, so the state dirs are pinned here.
WORK="$(mktemp -d)"; readonly WORK; export WORKFLOW_STATE_DIR="$WORK/state" WORKFLOW_PLANS_DIR="$WORK/plans"; unset CLAUDE_CODE_SESSION_ID
trap 'rm -rf "$WORK"' EXIT
MOCKDIR="$WORK/bin"; mkdir -p "$MOCKDIR"

# The dispatcher resolves reopen-with-update.sh, parent-ancestor-reopen.sh and
# issue-create.sh from its own directory (`dirname "${BASH_SOURCE[0]}"`). So the
# script under test is run from a mirror tree: a byte-identical copy of the real
# dispatcher, surrounded by recording shims instead of the real downstream scripts.
# Nothing about the dispatcher itself is stubbed — only what it hands off to.
# #2831: the mirror also carries the dispatcher's private dir and a claim CLI wrapper.
ROOT="$WORK/root/bin/github-issues"; mkdir -p "$ROOT"
DISPATCH_COPY="$ROOT/issue-create-dispatch.sh"; [ "$DISPATCH_PRESENT" = "yes" ] && cp "$DISPATCH" "$DISPATCH_COPY"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/issue-create-artifact-fixture.sh"
ica_mirror_claim "$ROOT"

# Each shim records its full argv, one invocation per line, so the test can assert not
# only "was the note passed" but "to whom, and how many times". `printf %q` keeps
# whitespace and newlines inspectable after the fact.
for s in reopen-with-update.sh issue-create.sh parent-ancestor-reopen.sh; do
    cat > "$ROOT/$s" <<'MOCK'
#!/usr/bin/env bash
{ printf '%s' "$(basename "$0")"; for a in "$@"; do printf ' %q' "$a"; done; printf '\n'; } >> "${ARGV_LOG:-/dev/null}"
echo "https://github.com/test/repo/issues/999"
exit 0
MOCK
    chmod +x "$ROOT/$s"
done

cat > "$MOCKDIR/gh" <<'MOCK'
#!/usr/bin/env bash
case "$*" in
  repo\ view*) echo "nirecom/agents"; exit 0 ;;
esac
exit 0
MOCK
chmod +x "$MOCKDIR/gh"

LOG="$WORK/argv.log"

# run_dispatch <case> <args...> → sets DRC; argv lines land in $LOG
# #2831: each call gets its own reviewed final artifact (the counter keeps the claim keys unique).
run_dispatch() {
    local case="$1" v="none" p="" a; shift; : > "$LOG"
    [ "$DISPATCH_PRESENT" = "yes" ] || { DRC=127; return; }
    for a in "$@"; do [ "$p" = "--verdict" ] && v="$a"; p="$a"; done
    RD_N=$(( ${RD_N:-0} + 1 )); ica_write_artifact "$WORK/final-$RD_N.json" nirecom/agents upheld "$v" "$RD_N"
    ARGV_LOG="$LOG" PATH="$MOCKDIR:$PATH" "$RWT" 30 bash "$DISPATCH_COPY" --final-artifact "$WORK/final-$RD_N.json" "$@" >"$WORK/$case.out" 2>"$WORK/$case.err"
    DRC=$?
}

# grep -c prints 0 AND returns 1 on no-match, so a `|| printf 0` fallback yields the
# string "0\n0" and every numeric comparison below silently misfires.
count_lines() { local n; n=$(grep -c "$1" "$LOG" 2>/dev/null); printf '%s' "${n:-0}"; }
reopen_lines()  { count_lines '^reopen-with-update.sh'; }
reopen_argv()   { grep '^reopen-with-update.sh' "$LOG" 2>/dev/null | head -n 1; }
create_argv()   { grep '^issue-create.sh' "$LOG" 2>/dev/null | head -n 1; }

NOTE='survey verdict none -> review verdict reopen (replaced) — same root cause'

echo "=== D1: the note reaches reopen-with-update.sh, exactly once ==="
if [ "$DISPATCH_PRESENT" != "yes" ]; then
    red "D1-note-delivered"; red "D1-single-invocation"
else
    run_dispatch d1 --verdict reopen --target 4242 --note "$NOTE" -- --title t --body b
    N=$(reopen_lines)
    if printf '%s' "$(reopen_argv)" | grep -qF 'same root cause'; then
        pass "D1-note-delivered"
    else
        fail "D1-note-delivered" "the note never reached reopen-with-update.sh (rc=$DRC argv: $(reopen_argv); stderr: $(head -n 1 "$WORK/d1.err" 2>/dev/null))"
    fi
    # A note posted twice is two comments on someone's issue — a duplicate is a
    # user-visible defect, not an internal inefficiency.
    if [ "$N" = "1" ]; then pass "D1-single-invocation"
    else fail "D1-single-invocation" "reopen-with-update.sh was invoked $N time(s), want exactly 1"; fi
fi

echo ""
echo "=== D2: --note is inert on every non-reopen verdict ==="
# The dispatcher may reject the combination or ignore the flag; what it may not do is
# forward the note into a branch that creates or re-parents an issue.
if [ "$DISPATCH_PRESENT" != "yes" ]; then
    for t in D2a-none D2b-sub-of D2c-make-parent D2d-sibling; do red "$t"; done
else
    while IFS='|' read -r name verdict extra; do
        [[ -z "${name// /}" || "$name" =~ ^[[:space:]]*# ]] && continue
        name="${name//[[:space:]]/}"; verdict="${verdict//[[:space:]]/}"; extra="${extra//[[:space:]]/}"
        # shellcheck disable=SC2086
        run_dispatch "$name" --verdict "$verdict" $extra --note "$NOTE" -- --title t --body b
        if [ "$(reopen_lines)" != "0" ]; then
            fail "$name" "a non-reopen verdict invoked reopen-with-update.sh"
        elif printf '%s' "$(create_argv)" | grep -qF 'same root cause'; then
            fail "$name" "the reopen note leaked into the issue-create.sh arguments (argv: $(create_argv))"
        else
            pass "$name"
        fi
    done <<'TABLE'
D2a-none        | none        |
D2b-sub-of      | sub-of      | --parent 99
D2c-make-parent | make-parent | --children 10,11
D2d-sibling     | sibling     | --related 10
TABLE
fi

echo ""
echo "=== D3: degenerate note values must not corrupt the argument vector ==="
# The note is assembled upstream from a review reason, so it can arrive empty, padded,
# or multi-line. The failure this guards against is not a bad comment body — it is the
# note being word-split into extra positional arguments, which silently shifts every
# later argument the dispatcher passes on.
if [ "$DISPATCH_PRESENT" != "yes" ]; then
    for t in D3a-empty D3b-whitespace-only D3c-embedded-newline D3d-leading-dashes D3e-quotes-and-spaces; do red "$t"; done
else
    while IFS='|' read -r name note; do
        [[ -z "${name// /}" || "$name" =~ ^[[:space:]]*# ]] && continue
        name="${name//[[:space:]]/}"
        case "$name" in
            D3a-empty)            NV='' ;;
            D3b-whitespace-only)  NV='   ' ;;
            D3c-embedded-newline) NV=$'line1\nline2' ;;
            D3d-leading-dashes)   NV='--target 1 --note pwned' ;;
            D3e-quotes-and-spaces) NV="it's a \"quoted\"  note" ;;
        esac
        run_dispatch "$name" --verdict reopen --target 4242 --note "$NV" -- --title t --body b
        ARGV="$(reopen_argv)"
        # The target is the load-bearing argument: whatever the note contains, #4242
        # must remain the issue being reopened. D3d is the pointed case — a note that
        # looks like flags must not be re-read as flags.
        if [ "$(reopen_lines)" != "1" ]; then
            fail "$name" "want exactly 1 reopen invocation, got $(reopen_lines) (rc=$DRC)"
        elif printf '%s' "$ARGV" | grep -qE '(^| )4242( |$)'; then
            pass "$name"
        else
            fail "$name" "the target argument was displaced by the note value (argv: $ARGV)"
        fi
    done <<'TABLE'
D3a-empty             |
D3b-whitespace-only   |
D3c-embedded-newline  |
D3d-leading-dashes    |
D3e-quotes-and-spaces |
TABLE
fi

echo ""
echo "=== D4: omitting --note leaves the reopen call in its pre-#1761 shape ==="
if [ "$DISPATCH_PRESENT" != "yes" ]; then
    red "D4-no-note-single-arg-form"
else
    run_dispatch d4 --verdict reopen --target 4242 -- --title t --body b
    ARGV="$(reopen_argv)"
    if [ "$(reopen_lines)" = "1" ] && printf '%s' "$ARGV" | grep -qE '(^| )4242( |$)' \
       && ! printf '%s' "$ARGV" | grep -qF 'same root cause'; then
        pass "D4-no-note-single-arg-form"
    else
        fail "D4-no-note-single-arg-form" "the note-less form must still reopen #4242 with no note argument (argv: $ARGV rc=$DRC)"
    fi
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
