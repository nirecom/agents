#!/usr/bin/env bash
# tests/bin/fix-1780-round12-cli-lifecycle.sh
# Tests: bin/request-off-clearance
# Tags: off-clearance, mint, examination, cli-contract, session-id, exit-codes, workflow-dir, audit, security, scope:issue-specific, pwsh-not-required, TL2
# TL3 gap: the real codex examiner (every verdict here is a PATH stub), a real 180s
# wall-clock timeout (driven by a stub exiting 124/142), and real 0600 enforcement
# (Git Bash emulates permissions; that lives in fix-1780-round4-mint-schema.sh S10).
# WHAT THIS FILE DEFENDS (#1658 / #1608 / #1780 round-12): everything BEFORE the
# examiner's verdict in bin/request-off-clearance — argument validation, required-env
# gate, sid resolution, workflow-dir resolution, and each failure's exit code/channel.
# Properties (CPR-SC): A refusals total, B sid decides the filename, C codes contract.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=./lib/request-off-clearance-harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/request-off-clearance-harness.sh"
# shellcheck source=../lib/script-checkout-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/script-checkout-fixture.sh"

offclr_require_script

# ===========================================================================
# A - ARGUMENT VALIDATION. Table-driven per skills/_shared/test-design/parser-regex-tests.md:
# one row per malformed invocation, so a new validation rule is one row and a
# dropped rule is one visible failure. Each row asserts THREE things at once,
# because any one alone is satisfiable by a broken script: the exit code, the
# stderr diagnostic, and — the security-relevant one — that the examiner was
# NEVER INVOKED. A script that validates after shelling out has already spent a
# codex call and already interpolated unvalidated input into a prompt.
# ===========================================================================
run_A_argument_validation() {
    # The harness pins WORKFLOW_STATE_DIR and WORKFLOW_PLANS_DIR together for
    # every run_req below, so nothing reaches the real ~/.workflow-plans (#1799).
    local tmp tn probe rows row args want_rc want_err label invoked
    # rows: <label>|<want_rc>|<stderr regex>|<args...>
    rows='no arguments at all|2|--target must be workflow or worktree|
unknown target value|2|--target must be workflow or worktree|--target sideways --category cleanup --detail x
target given, category missing|2|--category must be one of|--target workflow --detail x
unknown category value|2|--category must be one of|--target workflow --category please --detail x
unknown urgency value|2|--urgency must be normal or urgent|--target workflow --category cleanup --urgency LOUD --detail x
detail missing|2|--detail is required|--target workflow --category cleanup
unknown flag|2|unknown argument|--target workflow --category cleanup --detail x --force
bare positional argument|2|unknown argument|--target workflow --category cleanup --detail x extra'

    while IFS='|' read -r label want_rc want_err args; do
        [ -n "$label" ] || continue
        tmp=$(make_tmp); tn=$(node_path "$tmp")
        probe="$tmp/examiner-was-invoked"
        # The stub records that it ran BEFORE emitting anything, so "the examiner
        # was reached" is observable even when its output is discarded.
        REQ_SID="a-sid"
        # shellcheck disable=SC2086
        run_req "$tn" "#!/usr/bin/env bash
touch '$probe'
exit 0
" $args
        invoked="no"; [ -f "$probe" ] && invoked="yes"
        local ok=1
        [ "$RC" = "$want_rc" ] || ok=0
        echo "$ERR" | grep -qE -- "$want_err" || ok=0
        [ "$(token_count "$tmp")" -eq 0 ] || ok=0
        [ "$invoked" = "no" ] || ok=0
        if [ "$ok" = "1" ]; then
            pass "A [$label] -> exit $want_rc, diagnosed on stderr, examiner never invoked, NO token"
        else
            fail "A [$label] -> want rc=$want_rc/err~$want_err/examiner=no/tokens=0; got rc=$RC invoked=$invoked tokens=$(token_count "$tmp") err=$(printf '%q' "$ERR") out=$(printf '%q' "$OUT")"
        fi
        rm -r -f "$tmp" 2>/dev/null || true
    done <<< "$rows"

    # An explicitly EMPTY --detail is diagnosed like a missing one: the prompt's
    # data section would otherwise be blank and the examiner asked to rule on
    # nothing. Kept out of the table above because a table row cannot carry an
    # empty word through unquoted expansion.
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    probe="$tmp/examiner-was-invoked"
    REQ_SID="a-sid"
    run_req "$tn" "#!/usr/bin/env bash
touch '$probe'
exit 0
" --target workflow --category cleanup --detail ""
    if [ "$RC" -eq 2 ] && echo "$ERR" | grep -q -- "--detail is required" && [ ! -f "$probe" ] && [ "$(token_count "$tmp")" -eq 0 ]; then
        pass "A [--detail \"\"] empty detail -> exit 2, diagnosed on stderr, examiner never invoked, NO token"
    else
        fail "A [--detail \"\"] want rc=2 + '--detail is required' + no examiner; got rc=$RC err=$(printf '%q' "$ERR")"
    fi
    rm -r -f "$tmp" 2>/dev/null || true

    # A TRAILING flag with no value (`... --detail` at the end of argv) is a
    # separate shape: `shift 2` with one argument left fails, and `set -e` aborts
    # the script before the validation block can name the problem. What is
    # asserted here is therefore only what the security contract requires —
    # fail-CLOSED: non-zero, no examiner call, no token. The MISSING diagnostic on
    # this path is a known rough edge, deliberately not blessed by an assertion on
    # the (empty) stderr text.
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    probe="$tmp/examiner-was-invoked"
    REQ_SID="a-sid"
    run_req "$tn" "#!/usr/bin/env bash
touch '$probe'
exit 0
" --target workflow --category cleanup --detail
    if [ "$RC" -ne 0 ] && [ ! -f "$probe" ] && [ "$(token_count "$tmp")" -eq 0 ]; then
        pass "A [trailing --detail with no value] -> fails CLOSED: non-zero, examiner never invoked, NO token"
    else
        fail "A [trailing --detail with no value] want non-zero + no examiner + no token; got rc=$RC tokens=$(token_count "$tmp")"
    fi
    rm -r -f "$tmp" 2>/dev/null || true

    # --help is the one non-error early exit: usage on stderr, exit 0, no examiner.
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    probe="$tmp/examiner-was-invoked"
    REQ_SID="a-sid"
    run_req "$tn" "#!/usr/bin/env bash
touch '$probe'
exit 0
" --help
    if [ "$RC" -eq 0 ] && echo "$ERR" | grep -q "usage: request-off-clearance" && [ ! -f "$probe" ]; then
        pass "A [--help] -> exit 0 with usage on stderr, examiner never invoked"
    else
        fail "A [--help] -> want rc=0 + usage on stderr + no examiner; got rc=$RC err=$(printf '%q' "$ERR")"
    fi
    rm -r -f "$tmp" 2>/dev/null || true
}

# ===========================================================================
# B - REQUIRED ENV + SESSION-ID RESOLUTION.
# The token's filename IS its session scope, so WHICH id the script accepts is a
# security property. Since #2270 the script reads no env var itself: it asks
# bin/resolve-session-id, whose contract (docs/architecture/claude-code/
# session-id-resolution.md) knows only CLAUDE_CODE_SESSION_ID as an env
# source. Every former source — a bare SESSION_ID, a
# WORKTREE_NOTES.md sid — is now a NON-source, and each is exercised to prove
# the narrowing happened rather than being documented only.
# ===========================================================================
run_B_env_and_sid() {
    local tmp tn notes

    # B1 the state-dir resolver is a hard precondition: launched from a script
    # checkout that lacks bin/workflow-state-dir, the script cannot resolve the
    # canonical workflow dir, so it must refuse before the examiner and mint nothing.
    local b1co b1saved
    b1co=$(make_tmp)
    script_checkout_fixture_copy "$b1co"
    rm -f "$b1co/bin/workflow-state-dir"
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    REQ_SID="b1sid"; REQ_NO_CFG_ROOT=1
    b1saved="$OFFCLR_REQ"
    OFFCLR_REQ="$b1co/bin/request-off-clearance"
    run_req "$tn" "$(allow_stub)" --target workflow --category workflow-bug --detail "bug"
    OFFCLR_REQ="$b1saved"
    if [ -f "$b1co/bin/request-off-clearance" ] && [ "$RC" -eq 1 ] \
       && echo "$ERR" | grep -q "could not resolve the session state directory" \
       && ! echo "$OUT" | grep -q "Clearance token minted" && [ "$(token_count "$tmp")" -eq 0 ]; then
        pass "B1 checkout without bin/workflow-state-dir -> exit 1 on stderr, NO token"
    else
        fail "B1 want rc=1 + 'could not resolve the session state directory' + no token; got rc=$RC tokens=$(token_count "$tmp") err=$(printf '%q' "$ERR")"
    fi
    rm -r -f "$tmp" "$b1co" 2>/dev/null || true

    # B2 the BRIDGE env source, alone, mints under exactly that sid.
    local val="sid-from-claude_code_session_id"
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    REQ_ENV=("CLAUDE_CODE_SESSION_ID=$val")
    run_req "$tn" "$(allow_stub)" --target workflow --category workflow-bug --detail "bug"
    if [ -f "$tmp/$val.off-clearance" ] && [ "$(token_count "$tmp")" -eq 1 ]; then
        pass "B2 sid source CLAUDE_CODE_SESSION_ID alone -> token minted at <$val>.off-clearance"
    else
        fail "B2 sid source CLAUDE_CODE_SESSION_ID alone did not name the token; rc=$RC files=$(ls "$tmp" 2>/dev/null | tr '\n' ' ') out=$(printf '%q' "$OUT")"
    fi
    rm -r -f "$tmp" 2>/dev/null || true

    # B4 SESSION_ID is a NON-source after #2270. A generic name that any script
    # or CI job may set must never be able to name a clearance token, so with it
    # as the only candidate the run is indistinguishable from "no session at all".
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    REQ_ENV=("SESSION_ID=sid-from-session_id")
    run_req "$tn" "$(allow_stub)" --target workflow --category workflow-bug --detail "bug"
    if [ "$RC" -eq 1 ] && echo "$ERR" | grep -q "session id unresolvable" && [ "$(token_count "$tmp")" -eq 0 ]; then
        pass "B4 bare SESSION_ID is not a sid source -> exit 1, NO token"
    else
        fail "B4 want rc=1 + unresolvable + no token; got rc=$RC files=$(ls "$tmp" 2>/dev/null | tr '\n' ' ') err=$(printf '%q' "$ERR")"
    fi
    rm -r -f "$tmp" 2>/dev/null || true

    # B5 precedence with both set to DIFFERENT values. CLAUDE_CODE_SESSION_ID
    # wins and a stray SESSION_ID changes nothing. Asserted as "exactly one token,
    # and it is that one" — a script that minted under two sids would also satisfy
    # a bare -f check.
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    REQ_ENV=("SESSION_ID=prec-first" "CLAUDE_CODE_SESSION_ID=prec-second")
    run_req "$tn" "$(allow_stub)" --target workflow --category workflow-bug --detail "bug"
    if [ -f "$tmp/prec-second.off-clearance" ] && [ "$(token_count "$tmp")" -eq 1 ]; then
        pass "B5a CLAUDE_CODE_SESSION_ID wins; a stray SESSION_ID cannot displace it"
    else
        fail "B5a precedence wrong; files=$(ls "$tmp" 2>/dev/null | tr '\n' ' ')"
    fi
    rm -r -f "$tmp" 2>/dev/null || true

    # B6 WORKTREE_NOTES.md in $PWD is no longer a sid source. A file lying in the
    # current directory must not decide whose clearance this is — anyone who can
    # drop a WORKTREE_NOTES.md could otherwise mint under a chosen identity.
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    notes=$(make_tmp)
    printf 'Session-ID: notes-sid-42\r\nOther: x\n' > "$notes/WORKTREE_NOTES.md"
    REQ_CWD="$notes"
    run_req "$tn" "$(allow_stub)" --target workflow --category workflow-bug --detail "bug"
    if [ "$RC" -eq 1 ] && [ "$(token_count "$tmp")" -eq 0 ]; then
        pass "B6 WORKTREE_NOTES.md in \$PWD no longer supplies a sid -> exit 1, NO token"
    else
        fail "B6 want rc=1 + no token; got rc=$RC files=$(ls "$tmp" 2>/dev/null | tr '\n' ' ') err=$(printf '%q' "$ERR")"
    fi
    rm -r -f "$tmp" "$notes" 2>/dev/null || true

    # B7 the same for a notes file reached through WORKTREE_PATH: the inference
    # tier is gone entirely, not merely relocated.
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    notes=$(make_tmp)
    printf 'Session-ID: wtpath-sid\n' > "$notes/WORKTREE_NOTES.md"
    REQ_ENV=("WORKTREE_PATH=$notes")
    run_req "$tn" "$(allow_stub)" --target workflow --category workflow-bug --detail "bug"
    if [ "$RC" -eq 1 ] && [ "$(token_count "$tmp")" -eq 0 ]; then
        pass "B7 WORKTREE_PATH notes are not a sid source either -> exit 1, NO token"
    else
        fail "B7 want rc=1 + no token; got rc=$RC files=$(ls "$tmp" 2>/dev/null | tr '\n' ' ')"
    fi
    rm -r -f "$tmp" "$notes" 2>/dev/null || true

    # B8 no sid anywhere -> refuse. Fail-closed: an unresolvable sid must not
    # degrade into a shared/global token.
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    run_req "$tn" "$(allow_stub)" --target workflow --category workflow-bug --detail "bug"
    if [ "$RC" -eq 1 ] && echo "$ERR" | grep -q "session id unresolvable" && [ "$(token_count "$tmp")" -eq 0 ]; then
        pass "B8 sid unresolvable from every source -> exit 1, NO token"
    else
        fail "B8 want rc=1 + 'session id unresolvable' + no token; got rc=$RC tokens=$(token_count "$tmp") err=$(printf '%q' "$ERR")"
    fi
    rm -r -f "$tmp" 2>/dev/null || true

    # B9 a sid that is not [A-Za-z0-9_-]+ is a path-traversal / filename hazard,
    # so it is refused rather than sanitised. Table-driven over the shapes that
    # matter: separators, traversal, spaces, and an absolute path.
    local bad
    for bad in 'has space' '../escape' 'a/b' 'sid;rm' '..' '/tmp/abs'; do
        tmp=$(make_tmp); tn=$(node_path "$tmp")
        REQ_ENV=("CLAUDE_CODE_SESSION_ID=$bad")
        run_req "$tn" "$(allow_stub)" --target workflow --category workflow-bug --detail "bug"
        if [ "$RC" -eq 1 ] && echo "$ERR" | grep -qE "session id unresolvable" && [ "$(token_count "$tmp")" -eq 0 ]; then
            pass "B9 [$bad] malformed sid -> exit 1, NO token (no path-shaped filename accepted)"
        else
            fail "B9 [$bad] want rc=1 + malformed diagnostic + no token; got rc=$RC tokens=$(token_count "$tmp") err=$(printf '%q' "$ERR")"
        fi
        rm -r -f "$tmp" 2>/dev/null || true
    done

    # B10 the resolver FAULTS (rc 3) instead of answering "no session". Only rc 2
    # means "no session"; any other rc is an unknown state, and minting a token
    # whose filename is a guess hands a clearance to the wrong session. The fault
    # is injected where the script actually looks — bin/ beside its own path.
    local fake_script_checkout_root saved_req="$OFFCLR_REQ"
    fake_script_checkout_root="$(make_tmp)/rc3-checkout"
    offclr_fake_checkout_resolver "$fake_script_checkout_root" 3
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    REQ_ENV=("CLAUDE_CODE_SESSION_ID=b10sid")
    OFFCLR_REQ="$fake_script_checkout_root/bin/request-off-clearance"
    run_req "$tn" "$(allow_stub)" --target workflow --category workflow-bug --detail "bug"
    OFFCLR_REQ="$saved_req"
    if [ "$RC" -eq 1 ] && echo "$ERR" | grep -q "resolve-session-id failed (rc 3)" \
       && [ "$(token_count "$tmp")" -eq 0 ]; then
        pass "B10 resolver rc 3 -> exit 1 naming the rc, NO token (a fault is not 'no session')"
    else
        fail "B10 want rc=1 + 'resolve-session-id failed (rc 3)' + no token; got rc=$RC tokens=$(token_count "$tmp") err=$(printf '%q' "$ERR")"
    fi
    rm -r -f "$tmp" "$(dirname "$fake_script_checkout_root")" 2>/dev/null || true
}

# offclr_fake_checkout_resolver <dir> <rc> — a fake script checkout (a copy of
# bin hooks skills) whose bin/resolve-session-id is a stub exiting <rc>; every
# other file is the real one, so the ONLY difference from a normal run is the
# bridge's exit code (CPR-SC). The caller launches <dir>/bin/request-off-clearance.
offclr_fake_checkout_resolver() {
    local dir="$1" rc="$2"
    script_checkout_fixture_copy "$dir" || return 1
    printf '#!/usr/bin/env bash\nprintf "resolve-session-id: resolver failed: boom\\n" >&2\nexit %s\n' \
        "$rc" > "$dir/bin/resolve-session-id"
    chmod +x "$dir/bin/resolve-session-id"
}

# ===========================================================================
# C - THE ALLOW PATH, END TO END through the canonical getWorkflowDir().
# #1658's whole point is that the mint location is resolved by the SAME
# getWorkflowDir() the shim reads, not by a bash-side re-implementation. So the
# assertion is not "a token exists somewhere" but "the token is at the exact path
# the script announced, inside the sandbox the harness pins via the
# WORKFLOW_STATE_DIR + WORKFLOW_PLANS_DIR pair (#1799), and nowhere else" — plus
# the operator-facing surface (exit code, clean stderr, the category-binding
# instruction, and the correctly UPPERCASED sentinel name for each target).
# ===========================================================================
run_C_allow_surface() {
    local tmp tn target upper announced
    for target in workflow worktree; do
        upper="$(echo "$target" | tr '[:lower:]' '[:upper:]')"
        tmp=$(make_tmp); tn=$(node_path "$tmp")
        REQ_SID="c-$target"
        run_req "$tn" "$(allow_stub 'the examiner said so')" \
            --target "$target" --category trivial-change --urgency urgent --detail "one-line typo"
        local ok=1
        [ "$RC" -eq 0 ] || ok=0
        [ -z "$ERR" ] || ok=0
        [ "$(token_count "$tmp")" -eq 1 ] || ok=0
        [ -f "$tmp/c-$target.off-clearance" ] || ok=0
        echo "$OUT" | grep -q "Examiner verdict: ALLOW" || ok=0
        echo "$OUT" | grep -q "single-use, expires in 15 minutes" || ok=0
        echo "$OUT" | grep -q "\[trivial-change\]" || ok=0
        echo "$OUT" | grep -q "WORKFLOW_ENFORCE_${upper}_OFF:" || ok=0
        # the announced path must BE the file, not a plausible-looking string
        announced="$(echo "$OUT" | sed -n 's/^Clearance token minted: \(.*\) (single-use.*/\1/p')"
        [ -n "$announced" ] && [ -f "$announced" ] || ok=0
        # and the token's own fields must echo THIS request
        [ "$(offclr_json "$tmp/c-$target.off-clearance" 't.target')" = "$target" ] || ok=0
        [ "$(offclr_json "$tmp/c-$target.off-clearance" 't.urgency')" = "urgent" ] || ok=0
        if [ "$ok" = "1" ]; then
            pass "C [$target] ALLOW -> exit 0, empty stderr, token at the ANNOUNCED path under WORKFLOW_STATE_DIR, ${upper}_OFF guidance"
        else
            fail "C [$target] ALLOW surface wrong; rc=$RC tokens=$(token_count "$tmp") announced=$(printf '%q' "$announced") err=$(printf '%q' "$ERR") out=$(printf '%q' "$OUT")"
        fi
        rm -r -f "$tmp" 2>/dev/null || true
    done

    # C3 the audit trail is written under the SAME sid the token is named for —
    # an examination recorded under a different sid is unauditable.
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    REQ_SID="c3sid"
    run_req "$tn" "$(allow_stub 'audited allow')" --target workflow --category workflow-bug --detail "bug"
    if [ -f "$tmp/c3sid.control/supervisor-state.json" ] && grep -q "off_examination" "$tmp/c3sid.control/supervisor-state.json" \
       && grep -q "verdict=ALLOW" "$tmp/c3sid.control/supervisor-state.json"; then
        pass "C3 ALLOW appends an off_examination finding under the SAME sid as the token"
    else
        fail "C3 audit entry missing/misfiled; files=$(ls "$tmp" 2>/dev/null | tr '\n' ' ')"
    fi
    rm -r -f "$tmp" 2>/dev/null || true
}

# ===========================================================================
# D - EVERY NON-ALLOW OUTCOME. Table-driven over the five ways the examination
# can end without a grant, asserting the trio a caller actually branches on:
# exit code, the narrative channel, and (always) zero tokens. They are separate
# rows and not one "it rejected" assertion because they are operationally
# different events: a REJECT is a decision, a timeout/crash is a broken examiner,
# and only the latter may point the operator at the EMERGENCY sentinel.
# Collapsing them would let a broken examiner read as a policy decision — or,
# worse, let a policy REJECT advertise the emergency bypass.
# ===========================================================================
run_D_refusal_matrix() {
    local tmp tn label ok

    # D1 authentic REJECT: a decision. No emergency hint, no stderr alarm.
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    REQ_SID="d1sid"
    run_req "$tn" "$(reject_stub 'use /sweep-worktrees instead')" --target worktree --category cleanup --detail "leftovers"
    ok=1
    [ "$RC" -ne 0 ] || ok=0
    [ "$(token_count "$tmp")" -eq 0 ] || ok=0
    echo "$OUT" | grep -q "Examiner verdict: REJECT" || ok=0
    echo "$OUT" | grep -q "No clearance token minted" || ok=0
    echo "$OUT" | grep -q "use /sweep-worktrees instead" || ok=0
    ! echo "$OUT$ERR" | grep -q "EMERGENCY" || ok=0
    grep -q "verdict=REJECT" "$tmp/d1sid.control/supervisor-state.json" 2>/dev/null || ok=0
    if [ "$ok" = "1" ]; then
        pass "D1 authentic REJECT -> non-zero, examiner's reason on stdout, audited, NO emergency hint, NO token"
    else
        fail "D1 REJECT surface wrong; rc=$RC tokens=$(token_count "$tmp") out=$(printf '%q' "$OUT") err=$(printf '%q' "$ERR")"
    fi
    rm -r -f "$tmp" 2>/dev/null || true

    # D2/D3 the two timeout exit codes bin/run-with-timeout.sh can produce
    # (124 = GNU timeout, 142 = 128+SIGALRM perl fallback). Both must land on the
    # timeout branch; a suite that only covers 124 leaves the macOS/perl path
    # falling through to the generic "examiner failed" message.
    local code
    for code in 124 142; do
        tmp=$(make_tmp); tn=$(node_path "$tmp")
        REQ_SID="d-$code"
        run_req "$tn" "#!/usr/bin/env bash
exit $code
" --target workflow --category workflow-bug --detail "bug"
        ok=1
        [ "$RC" -ne 0 ] || ok=0
        [ "$(token_count "$tmp")" -eq 0 ] || ok=0
        echo "$ERR" | grep -q "Examiner unavailable (reason: timeout)" || ok=0
        echo "$OUT" | grep -q "WORKFLOW_ENFORCE_WORKFLOW_OFF_EMERGENCY" || ok=0
        grep -q "examiner=timeout" "$tmp/d-$code.control/supervisor-state.json" 2>/dev/null || ok=0
        if [ "$ok" = "1" ]; then
            pass "D2 examiner exit $code -> timeout fallback, UNAVAILABLE audited, emergency escalation offered, NO token"
        else
            fail "D2 exit $code did not take the timeout branch; rc=$RC out=$(printf '%q' "$OUT") err=$(printf '%q' "$ERR")"
        fi
        rm -r -f "$tmp" 2>/dev/null || true
    done

    # D4 a crashing examiner: UNAVAILABLE, and its stderr is relayed to the
    # operator's stderr (not swallowed, and not mixed into stdout where the
    # verdict lives).
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    REQ_SID="d4sid"
    run_req "$tn" "#!/usr/bin/env bash
echo 'codex: model overloaded' >&2
exit 7
" --target workflow --category workflow-bug --detail "bug"
    ok=1
    [ "$RC" -ne 0 ] || ok=0
    [ "$(token_count "$tmp")" -eq 0 ] || ok=0
    echo "$ERR" | grep -q "Examiner unavailable" || ok=0
    echo "$ERR" | grep -q -- "--- examiner stderr ---" || ok=0
    echo "$ERR" | grep -q "model overloaded" || ok=0
    ! echo "$OUT" | grep -q "model overloaded" || ok=0
    grep -q "UNAVAILABLE" "$tmp/d4sid.control/supervisor-state.json" 2>/dev/null || ok=0
    if [ "$ok" = "1" ]; then
        pass "D4 examiner exit 7 -> UNAVAILABLE, its stderr relayed on STDERR only, audited, NO token"
    else
        fail "D4 crash surface wrong; rc=$RC out=$(printf '%q' "$OUT") err=$(printf '%q' "$ERR")"
    fi
    rm -r -f "$tmp" 2>/dev/null || true

    # D5 no examiner on PATH at all.
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    REQ_SID="d5sid"; REQ_NO_EXAMINER=1
    run_req "$tn" "" --target worktree --category cleanup --detail "leftovers"
    ok=1
    [ "$RC" -ne 0 ] || ok=0
    [ "$(token_count "$tmp")" -eq 0 ] || ok=0
    echo "$ERR" | grep -q "Examiner unavailable (reason: not-found)" || ok=0
    echo "$OUT" | grep -q "WORKFLOW_ENFORCE_WORKTREE_OFF_EMERGENCY" || ok=0
    grep -q "examiner=not-found" "$tmp/d5sid.control/supervisor-state.json" 2>/dev/null || ok=0
    if [ "$ok" = "1" ]; then
        pass "D5 codex absent from PATH -> UNAVAILABLE, audited, WORKTREE emergency escalation offered, NO token"
    else
        fail "D5 absent-examiner surface wrong; rc=$RC out=$(printf '%q' "$OUT") err=$(printf '%q' "$ERR") files=$(ls "$tmp" 2>/dev/null | tr '\n' ' ')"
    fi
    rm -r -f "$tmp" 2>/dev/null || true

    # D6 the missing timeout wrapper is a REFUSAL, not a fallback to an unbounded
    # codex call. Simulated by launching the script from a fake script checkout
    # (a copy of bin hooks skills) with only run-with-timeout.sh removed.
    local fakebin
    fakebin=$(make_tmp)
    script_checkout_fixture_copy "$fakebin"
    # The fixture copy takes tracked files only; a missing launch library would refuse first.
    cp -R "$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-launch.sh" "$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-launch" "$fakebin/bin/lib/"
    rm -f "$fakebin/bin/run-with-timeout.sh"
    tmp=$(make_tmp); tn=$(node_path "$tmp")
    REQ_SID="d6sid"
    local saved="$OFFCLR_REQ"
    OFFCLR_REQ="$fakebin/bin/request-off-clearance"
    run_req "$tn" "$(allow_stub)" --target workflow --category workflow-bug --detail "bug"
    OFFCLR_REQ="$saved"
    ok=1
    [ "$RC" -ne 0 ] || ok=0
    [ "$(token_count "$tmp")" -eq 0 ] || ok=0
    echo "$ERR" | grep -q "timeout wrapper not found" || ok=0
    if [ "$ok" = "1" ]; then
        pass "D6 run-with-timeout.sh missing -> UNAVAILABLE, NO token (never an unbounded examiner call)"
    else
        fail "D6 missing-wrapper surface wrong; rc=$RC out=$(printf '%q' "$OUT") err=$(printf '%q' "$ERR")"
    fi
    rm -r -f "$tmp" "$fakebin" 2>/dev/null || true
}

run_A_argument_validation
run_B_env_and_sid
run_C_allow_surface
run_D_refusal_matrix

offclr_report
