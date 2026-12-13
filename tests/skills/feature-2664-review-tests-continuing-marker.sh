#!/usr/bin/env bash
# tests/skills/feature-2664-review-tests-continuing-marker.sh
# Tests: skills/review-tests/scripts/run-codex-review-loop.sh, bin/lib/codex-review-loop/review-wrapper-control.sh
# Tags: review-tests, review-loop, continuing-marker, fingerprint, warnings-accepted, accept-answer, recovery, scope:issue-specific, pwsh-not-required, TL2, feature-2478
#
# #2664: a review that ends on exit 1 (round continuing) leaves evidence for the
# WARNINGS_ACCEPTED recovery: <sid>.control/test-review-continuing.txt, line 1 = rc,
# line 2 = review-scope fingerprint. Other exits never write it, the next start removes a stale
# one, the terminal guard keeps its behavior. #2842: unreviewed marker cleared pre-review, exit 8 exit.
# TL3 gap: a real /review-tests run with live codex ending on exit 1 — checked at the
# WORKFLOW_USER_VERIFIED preflight.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/lib/script-checkout-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/script-checkout-fixture.sh"
SCRIPT_REL="skills/review-tests/scripts/run-codex-review-loop.sh"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"
EVIDENCE_N="$(np "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-gate/review-tests-evidence.js")"
SID="sid2664"

PASS=0; FAIL=0; SKIP=0

unset CLAUDE_CODE_SESSION_ID
ISO_ROOT="$(make_tmp)"
readonly ISO_ROOT
trap 'rm -rf "$ISO_ROOT" 2>/dev/null || true' EXIT
mkdir -p "$ISO_ROOT/home"
export HOME="$ISO_ROOT/home" USERPROFILE="$ISO_ROOT/home"
harness_isolate "$ISO_ROOT"
cd "$ISO_ROOT" || exit 1

if ! command -v git >/dev/null 2>&1; then
    skip "git unavailable — cannot exercise the fingerprint line"
    echo ""; echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"; exit 0
fi

# Fake checkout: the real wrapper + bin/lib + evidence.js, stubbed bin entrypoints.
build_fake_config() {
    local fake; fake=$(make_tmp)
    # hooks/workflow-state: #3143 S6's detailElement reads the session state through it.
    script_checkout_fixture_copy "$fake" bin/lib hooks/lib hooks/workflow-state skills/review-tests/scripts >&2 || return 1
    mkdir -p "$fake/bin" "$fake/hooks/workflow-gate"
    # STUB_LOG records that the review itself was launched; STUB_CC_SID lets a case make CC sid != SESSION_ID.
    printf '#!/usr/bin/env bash\n[ -z "${STUB_LOG:-}" ] || echo ran >> "$STUB_LOG"\nexit "${STUB_RC:-0}"\n' > "$fake/bin/run-codex-review-loop"
    printf '#!/usr/bin/env bash\necho NOSTATE\n' > "$fake/bin/resolve-worktree-path"
    printf '#!/usr/bin/env bash\nprintf "%%s" "${STUB_CC_SID:-%s}"\n' "$SID" > "$fake/bin/resolve-session-id"
    printf '#!/usr/bin/env bash\necho /dev/null\nexit 0\n' > "$fake/bin/resolve-accepted-tradeoffs-file"
    # rc 3 = nothing to carry (benign for render-concerns-log).
    printf '#!/usr/bin/env bash\nexit 3\n' > "$fake/bin/concern-ledger"
    chmod +x "$fake/bin/run-codex-review-loop" "$fake/bin/resolve-worktree-path" \
        "$fake/bin/resolve-session-id" "$fake/bin/resolve-accepted-tradeoffs-file" "$fake/bin/concern-ledger"
    cp "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-gate/review-tests-evidence.js" "$fake/hooks/workflow-gate/review-tests-evidence.js"
    printf '%s' "$fake"
}

build_repo() {
    local repo; repo=$(make_tmp)
    git -C "$repo" init -q 2>/dev/null
    git -C "$repo" config core.hooksPath /dev/null 2>/dev/null || true
    git -C "$repo" config user.email t@example.com
    git -C "$repo" config user.name t
    mkdir -p "$repo/tests"
    echo "echo hi" > "$repo/tests/foo.sh"
    git -C "$repo" add tests/foo.sh 2>/dev/null
    printf '%s' "$repo"
}

mk_root() {
    local r; r="$(make_tmp)"
    mkdir -p "$r/wf" "$r/plans" "$r/home"
    printf '%s' "$r"
}
pinned() {
    local r="$1"; shift
    env -u CLAUDE_CODE_SESSION_ID \
        WORKFLOW_STATE_DIR="$(np "$r/wf")" WORKFLOW_PLANS_DIR="$(np "$r/plans")" \
        HOME="$r/home" USERPROFILE="$r/home" "$@"
}

cont_of() { printf '%s' "$1/wf/$SID.control/test-review-continuing.txt"; }
term_of() { printf '%s' "$1/wf/$SID.control/test-review-terminal.txt"; }
line_of() { sed -n "${2}p" "$1" 2>/dev/null; }

# expected_fp <repo> — the review-scope fingerprint through the same SSOT the wrapper uses, scoped
# to $SID like the wrapper's CC sid (no state for it here, so detail is "none").
expected_fp() {
    bash "$RWT" 30 node -e 'const r=require(process.argv[1]).computeReviewScopeFingerprint(process.argv[2],{sessionId:process.argv[3]}); process.stdout.write(r.ok ? String(r.fingerprint||"") : "")' "$EVIDENCE_N" "$(np "$1")" "$SID" 2>/dev/null
}

# run_loop <root> <fake> <repo> <stub_rc> → prints the wrapper's exit code
run_loop() {
    local root="$1" fake="$2" repo="$3" rc="$4" ec
    ( cd "$repo" && pinned "$root" AGENTS_MAIN_ROOT="$fake" SESSION_ID="$SID" \
        PLANS_DIR="$(np "$root/plans")" CLAUDE_CODE_SESSION_ID="$SID" \
        STUB_RC="$rc" "$RWT" 40 bash "$fake/$SCRIPT_REL" >/dev/null 2>&1 )
    ec=$?
    printf '%s' "$ec"
}

# --- (u) rwc_arm_continuing: the library function the wrapper calls ---
run_case_unit() {
    local root out
    root=$(mk_root)
    mkdir -p "$root/wf/$SID.control"
    out="$(pinned "$root" SESSION_ID="$SID" bash -c '
        . "$1" || exit 90
        rwc_resolve test-review review-tests
        declare -F rwc_arm_continuing >/dev/null || { echo NO-FUNCTION; exit 0; }
        rwc_arm_continuing 1 fpunit
        echo "DIR=$CONTROL_DIR"
    ' _ "$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-review-loop/review-wrapper-control.sh" 2>&1)"
    if [ "$out" = "NO-FUNCTION" ]; then
        fail "(u) RED-EXPECTED: review-wrapper-control.sh defines no rwc_arm_continuing"
    elif [ "$(line_of "$(cont_of "$root")" 1)" = "1" ] && [ "$(line_of "$(cont_of "$root")" 2)" = "fpunit" ]; then
        pass "(u) rwc_arm_continuing 1 fpunit writes rc / fingerprint into CONTROL_DIR/test-review-continuing.txt"
    else
        fail "(u) rwc_arm_continuing did not publish rc+fingerprint at ${SID}.control/test-review-continuing.txt (out=$out)"
    fi
    if [ ! -f "$(term_of "$root")" ]; then
        pass "(u2) rwc_arm_continuing does not touch the terminal marker"
    else
        fail "(u2) rwc_arm_continuing wrote the terminal marker"
    fi
    rm -rf "$root" 2>/dev/null || true
}

# --- (a) rc 1 / 5 write the continuing marker, line 2 = current fingerprint ---
run_case_continuing() {
    local rc="$1" root fake repo fp cont
    root=$(mk_root); fake=$(build_fake_config); repo=$(build_repo)
    fp="$(expected_fp "$repo")"
    cont="$(cont_of "$root")"
    run_loop "$root" "$fake" "$repo" "$rc" >/dev/null
    if [ -f "$cont" ] && [ "$(line_of "$cont" 1)" = "$rc" ]; then
        pass "(a$rc) exit $rc writes test-review-continuing.txt with line 1 = $rc"
    else
        fail "(a$rc) RED-EXPECTED: exit $rc left no continuing marker with line 1 = $rc"
    fi
    if [ -n "$fp" ] && [ "$(line_of "$cont" 2)" = "$fp" ]; then
        pass "(a$rc-fp) line 2 is the current review-scope fingerprint"
    else
        fail "(a$rc-fp) RED-EXPECTED: line 2 '$(line_of "$cont" 2)' is not the current fingerprint '$fp'"
    fi
    if [ ! -f "$(term_of "$root")" ]; then
        pass "(a$rc-term) exit $rc still arms no terminal guard (a continuing round is not terminal)"
    else
        fail "(a$rc-term) exit $rc armed the terminal guard"
    fi
    rm -rf "$root" "$fake" "$repo" 2>/dev/null || true
}

# --- (b) other exits never write the continuing marker ---
run_case_not_continuing() {
    local rc="$1" root fake repo
    root=$(mk_root); fake=$(build_fake_config); repo=$(build_repo)
    run_loop "$root" "$fake" "$repo" "$rc" >/dev/null
    if [ ! -f "$(cont_of "$root")" ]; then
        pass "(b$rc) exit $rc writes no continuing marker"
    else
        fail "(b$rc) exit $rc wrote a continuing marker"
    fi
    rm -rf "$root" "$fake" "$repo" 2>/dev/null || true
}

# --- (c) terminal guard unchanged: exit 2 still arms the terminal marker ---
run_case_terminal_kept() {
    local root fake repo
    root=$(mk_root); fake=$(build_fake_config); repo=$(build_repo)
    run_loop "$root" "$fake" "$repo" 2 >/dev/null
    if [ -f "$(term_of "$root")" ] && [ "$(line_of "$(term_of "$root")" 1)" = "2" ]; then
        pass "(c) exit 2 still writes the terminal marker"
    else
        fail "(c) exit 2 no longer writes the terminal marker"
    fi
    rm -rf "$root" "$fake" "$repo" 2>/dev/null || true
}

# --- (d) the next start removes a stale continuing marker ---
run_case_stale_cleared() {
    local root fake repo cont
    root=$(mk_root); fake=$(build_fake_config); repo=$(build_repo)
    cont="$(cont_of "$root")"
    mkdir -p "${cont%/*}"
    printf '1\nstalefp\n' > "$cont"
    run_loop "$root" "$fake" "$repo" 0 >/dev/null
    if [ ! -f "$cont" ]; then
        pass "(d) a new run (exit 0) removes the previous run's continuing marker"
    else
        fail "(d) RED-EXPECTED: the stale continuing marker survived the next wrapper start"
    fi
    rm -rf "$root" "$fake" "$repo" 2>/dev/null || true
}

# --- (e) exit 1 → next round exit 1 is not blocked and replaces the marker ---
run_case_rerun_not_blocked() {
    local root fake repo rc2
    root=$(mk_root); fake=$(build_fake_config); repo=$(build_repo)
    run_loop "$root" "$fake" "$repo" 1 >/dev/null
    rc2=$(run_loop "$root" "$fake" "$repo" 1)
    if [ "$rc2" = "1" ]; then
        pass "(e) re-run after exit 1 is not blocked by the continuing marker (rc=$rc2)"
    else
        fail "(e) re-run after exit 1 gave rc=$rc2, want 1 (continuing marker must not guard)"
    fi
    rm -rf "$root" "$fake" "$repo" 2>/dev/null || true
}

# --- #2842 / #2636: the unreviewed marker (invariant U) and the exit 8 exit through the wsid pointer ---
WSID="wsid2842"
CCSID="ccsid2842"
unrev_of() { printf '%s' "$1/wf/$2.control/test-review-unreviewed.txt"; }
put_ctl() { mkdir -p "${1%/*}"; printf '%s\n%s\n' "$2" "$3" > "$1"; }

# run_wrapper <root> <fake> <repo> <stub_rc> <session_id> <cc_sid> <plans_dir> <stub_log> <errfile> -> exit code
run_wrapper() {
    local root="$1" fake="$2" repo="$3" ec
    ( cd "$repo" && pinned "$root" AGENTS_MAIN_ROOT="$fake" SESSION_ID="$5" STUB_CC_SID="$6" \
        PLANS_DIR="$(np "$7")" STUB_RC="$4" STUB_LOG="$8" \
        "$RWT" 40 bash "$fake/$SCRIPT_REL" >/dev/null 2>"$9" )
    ec=$?
    printf '%s' "$ec"
}

# accept_as <root> <cc_sid> <repo> -> hook output; review_tests of <cc_sid> seeded in_progress first.
accept_as() {
    local root="$1" sid="$2" repo="$3" cfg steps="" s
    cfg="$root/cfg"; mkdir -p "$cfg" "$root/transcripts"; : > "$cfg/.env"
    # detail skipped: its element stays "none", matching the markers' expected_fp (#3143 S6).
    for s in workflow_init clarify_intent research outline branching_complete write_tests write_code; do steps="$steps\"$s\":{\"status\":\"complete\"},"; done
    steps="$steps\"detail\":{\"status\":\"skipped\"},"
    for s in run_tests review_security docs review_docs user_verification cleanup pre_final_report_gate final_report; do steps="$steps\"$s\":{\"status\":\"pending\"},"; done
    printf '{"version":1,"session_id":"%s","steps":{%s"review_tests":{"status":"in_progress"}},"closes_issues":[2842]}' "$sid" "$steps" > "$root/wf/$sid.json"
    ( cd "$repo" && pinned "$root" AGENTS_MAIN_ROOT="$(np "$cfg")" CLAUDE_TRANSCRIPT_BASE_DIR="$(np "$root/transcripts")" \
        CLAUDE_PROJECT_DIR="$(np "$repo")" "$RWT" 60 node "$SCRIPT_CHECKOUT_ROOT/bin/check-glossary-drift" \
        --session "$sid" --stage tests --record >/dev/null 2>&1 )
    printf '{"session_id":"%s","tool_name":"Bash","tool_input":{"command":"echo \\"<<WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED: %s>>\\""},"cwd":"%s"}' "$sid" "$(node "$(np "$SCRIPT_CHECKOUT_ROOT/tests/lib/accept-sentinel-fixture.js")" --step review_tests --kind review-tests-warnings | tr -d '\r\n')" "$(np "$repo")" \
        | ( cd "$repo" && pinned "$root" AGENTS_MAIN_ROOT="$(np "$cfg")" CLAUDE_TRANSCRIPT_BASE_DIR="$(np "$root/transcripts")" \
            "$RWT" 60 node "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-mark.js" 2>&1 )
}
rt_status() {
    pinned "$1" "$RWT" 30 node -e 'const {readState}=require(process.argv[1]); const s=readState(process.argv[2]); process.stdout.write(String(((s&&s.steps&&s.steps.review_tests)||{}).status||""))' \
        "$(np "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-state")" "$2" 2>/dev/null
}

# --- (w-a) a review that runs clears the unreviewed marker from the wsid and the CC sid dir ---
run_case_unrev_cleared() {
    local root fake repo fp out
    root=$(mk_root); fake=$(build_fake_config); repo=$(build_repo); fp="$(expected_fp "$repo")"
    put_ctl "$(unrev_of "$root" "$WSID")" scope-full:no-record "$fp"
    put_ctl "$(unrev_of "$root" "$CCSID")" scope-full:no-record "$fp"
    run_wrapper "$root" "$fake" "$repo" 0 "$WSID" "$CCSID" "$root/plans" "$root/stub.log" "$root/err" >/dev/null
    if [ -f "$root/stub.log" ] && [ ! -e "$(unrev_of "$root" "$WSID")" ] && [ ! -e "$(unrev_of "$root" "$CCSID")" ]; then
        pass "(w-a) the review ran and the unreviewed marker is gone from both the wsid and the CC sid dir"
    else
        fail "(w-a) RED-EXPECTED: review ran=$([ -f "$root/stub.log" ] && echo y || echo n), wsid marker=$([ -e "$(unrev_of "$root" "$WSID")" ] && echo kept || echo gone), cc marker=$([ -e "$(unrev_of "$root" "$CCSID")" ] && echo kept || echo gone)"
    fi
    out="$(accept_as "$root" "$CCSID" "$repo")"
    if [ "$(rt_status "$root" "$CCSID")" = "in_progress" ] && [[ "$out" == *"nothing to accept"* ]]; then
        pass "(w-a2) after the review ran, ACCEPTED has nothing to accept (invariant U)"
    else
        fail "(w-a2) ACCEPTED after a real review run did not answer nothing-to-accept (out=$out)"
    fi
    rm -rf "$root" "$fake" "$repo" 2>/dev/null || true
}

# --- (w-b/c) exit 8 (a terminal rc 2, same input): sentinel exit on stderr, wsid pointer written,
# ACCEPTED recovers through the pointer; unreviewed marker kept. #3123 D2: rc 3 is no guard. ---
run_case_exit8_pointer() {
    local root fake repo fp rc out rc2
    root=$(mk_root); fake=$(build_fake_config); repo=$(build_repo); fp="$(expected_fp "$repo")"
    put_ctl "$root/wf/$WSID.control/test-review-terminal.txt" 2 "$fp"
    rc=$(run_wrapper "$root" "$fake" "$repo" 0 "$WSID" "$CCSID" "$root/plans" "$root/stub.log" "$root/err")
    # #3262: the exit gives the accept reason form; the retired dialog CLI and answer=<seq> are gone.
    if [ "$rc" = "8" ] && grep -qF '<<WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED: step=review_tests kind=review-tests-warnings' "$root/err" && ! grep -qE 'accept-approval-dialog|answer=<seq>' "$root/err"; then
        pass "(w-b) exit 8 after a terminal rc 2 names the step=/kind= accept reason WARNINGS_ACCEPTED exit, no dialog CLI (#3262)"
    else
        fail "(w-b) terminal rc 2, same input: rc=$rc (want 8), stderr lacks the sentinel exit: $(tr '\n' ' ' < "$root/err")"
    fi
    if [ "$(sed -n 1p "$root/wf/$CCSID.control/test-review-wsid.txt" 2>/dev/null)" = "$WSID" ]; then
        pass "(w-b2) the CC sid control dir holds the wsid pointer"
    else
        fail "(w-b2) no test-review-wsid.txt = $WSID under $CCSID.control"
    fi
    out="$(accept_as "$root" "$CCSID" "$repo")"
    if [ "$(rt_status "$root" "$CCSID")" = "complete" ] && grep -q '"terminal-2"' "$root/wf/$CCSID.json" \
        && [ ! -e "$root/wf/$WSID.control/test-review-terminal.txt" ]; then
        pass "(w-b3) ACCEPTED through the pointer -> complete (terminal-2), wsid terminal removed"
    else
        fail "(w-b3) ACCEPTED did not recover through the pointer as terminal-2 (status=$(rt_status "$root" "$CCSID"), out=$out)"
    fi
    rc2=$(run_wrapper "$root" "$fake" "$repo" 0 "$WSID" "$CCSID" "$root/plans" "$root/stub.log" "$root/err")
    if [ "$rc2" != "8" ]; then pass "(w-b4) the re-run is no longer exit 8 (rc=$rc2)"; else fail "(w-b4) the re-run after ACCEPTED is still exit 8"; fi
    rm -rf "$root" "$fake" "$repo" 2>/dev/null || true
}
run_case_exit8_keeps_unrev() {
    local root fake repo fp rc
    root=$(mk_root); fake=$(build_fake_config); repo=$(build_repo); fp="$(expected_fp "$repo")"
    put_ctl "$(term_of "$root")" 2 "$fp"
    put_ctl "$(unrev_of "$root" "$SID")" scope-full:no-record "$fp"
    rc=$(run_wrapper "$root" "$fake" "$repo" 0 "$SID" "$SID" "$root/plans" "$root/stub.log" "$root/err")
    if [ "$rc" = "8" ] && [ -f "$(unrev_of "$root" "$SID")" ] && [ ! -f "$root/stub.log" ]; then
        pass "(w-c) exit 8 (terminal rc 2) launches no review and keeps the unreviewed marker"
    else
        fail "(w-c) terminal rc 2, same input: rc=$rc (want 8), marker=$([ -f "$(unrev_of "$root" "$SID")" ] && echo kept || echo gone)"
    fi
    rm -rf "$root" "$fake" "$repo" 2>/dev/null || true
}
# --- (w-f) #3123 D2: a legacy terminal rc 3 on the same input is evidence, not a guard ---
run_case_rc3_not_guard() {
    local root fake repo fp rc
    root=$(mk_root); fake=$(build_fake_config); repo=$(build_repo); fp="$(expected_fp "$repo")"
    put_ctl "$(term_of "$root")" 3 "$fp"
    rc=$(run_wrapper "$root" "$fake" "$repo" 0 "$SID" "$SID" "$root/plans" "$root/stub.log" "$root/err")
    if [ "$rc" != "8" ] && [ -f "$root/stub.log" ]; then
        pass "(w-f) a terminal rc 3 with the same input runs the review (rc=$rc, not exit 8)"
    else
        fail "(w-f) terminal rc 3, same input: rc=$rc, review ran=$([ -f "$root/stub.log" ] && echo y || echo n) (want a review, not exit 8)"
    fi
    rm -rf "$root" "$fake" "$repo" 2>/dev/null || true
}

# --- (w-d) HALT before the review (REVIEW_OUT mktemp fails) -> exit 4, marker kept, ACCEPTED recovers ---
run_case_mktemp_halt() {
    local root fake repo fp rc out
    root=$(mk_root); fake=$(build_fake_config); repo=$(build_repo); fp="$(expected_fp "$repo")"
    put_ctl "$(unrev_of "$root" "$SID")" scope-full:header-map-unavailable "$fp"
    rc=$(run_wrapper "$root" "$fake" "$repo" 0 "$SID" "$SID" "$root/no-such-plans" "$root/stub.log" "$root/err")
    if [ "$rc" = "4" ] && [ -f "$(unrev_of "$root" "$SID")" ] && [ ! -f "$root/stub.log" ]; then
        pass "(w-d) mktemp failure HALTs (exit 4) before the review; the unreviewed marker stays"
    else
        fail "(w-d) mktemp HALT: rc=$rc, review ran=$([ -f "$root/stub.log" ] && echo y || echo n)"
    fi
    out="$(accept_as "$root" "$SID" "$repo")"
    if [ "$(rt_status "$root" "$SID")" = "complete" ] && grep -q 'unreviewed-scope-full:header-map-unavailable' "$root/wf/$SID.json"; then
        pass "(w-d2) ACCEPTED after the HALT recovers as unreviewed"
    else
        fail "(w-d2) RED-EXPECTED: ACCEPTED after the HALT did not recover (out=$out)"
    fi
    rm -rf "$root" "$fake" "$repo" 2>/dev/null || true
}

# --- (w-e) the marker cannot be removed (a directory of that name) -> exit 4, review never launched ---
run_case_unrev_undeletable() {
    local root fake repo rc
    root=$(mk_root); fake=$(build_fake_config); repo=$(build_repo)
    mkdir -p "$(unrev_of "$root" "$SID")/blocker"
    rc=$(run_wrapper "$root" "$fake" "$repo" 0 "$SID" "$SID" "$root/plans" "$root/stub.log" "$root/err")
    if [ "$rc" = "4" ] && [ ! -f "$root/stub.log" ]; then
        pass "(w-e) an undeletable unreviewed marker HALTs with exit 4 and the review is not launched"
    else
        fail "(w-e) RED-EXPECTED: rc=$rc, review ran=$([ -f "$root/stub.log" ] && echo y || echo n) (invariant U needs exit 4)"
    fi
    rm -rf "$root" "$fake" "$repo" 2>/dev/null || true
}

# --- (f) #2478 S3: rwc_parse_fallback_args, sourced and called directly (table-driven) ---
# row: <label>|<args, space-separated>|<want rc>|<want stderr or stdout fragment>
FALLBACK_ARG_ROWS=(
    "unknown|--bogus|4|unknown argument: --bogus"
    "unknown-after-valid|--fallback-brief --bogus|4|unknown argument: --bogus"
    "report-no-value|--prestaged-report|4|--prestaged-report needs a value"
    "producer-no-value|--prestaged-producer|4|--prestaged-producer needs a value"
    "exec-no-value|--prestaged-exec|4|--prestaged-exec needs a value"
    "valid|--prestaged-report r.md --prestaged-producer test-reviewer --prestaged-exec PERFORMED --fallback-brief|0|FWD=7 BRIEF=1"
)
run_case_fallback_args() {
    local row label args want_rc want_frag out rc
    for row in "${FALLBACK_ARG_ROWS[@]}"; do
        IFS='|' read -r label args want_rc want_frag <<< "$row"
        rc=0
        # shellcheck disable=SC2086  # args are split on purpose
        out="$(bash -c '
            . "$1" || exit 90
            shift
            rwc_parse_fallback_args review-tests "$@"
            echo "FWD=${#RWC_FWD_ARGS[@]} BRIEF=$RWC_FALLBACK_BRIEF"
        ' _ "$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-review-loop/review-wrapper-control.sh" $args 2>&1)" || rc=$?
        if [ "$rc" = "$want_rc" ] && [[ "$out" == *"$want_frag"* ]]; then
            pass "(f-$label) rwc_parse_fallback_args '$args' -> rc $rc, '$want_frag'"
        else
            fail "(f-$label) rwc_parse_fallback_args '$args': rc=$rc want $want_rc, out=$out"
        fi
        if [ "$want_rc" != "0" ] && [[ "$out" == *"FWD="* ]]; then
            fail "(f-$label-halt) the reject did not stop the caller (out=$out)"
        fi
    done
}

case_begin "rwc-parse-fallback-args-reject-and-accept" "bin/lib/codex-review-loop/review-wrapper-control.sh"
run_case_fallback_args
case_end

case_begin "rwc-arm-continuing-unit" "bin/lib/codex-review-loop/review-wrapper-control.sh"
run_case_unit
case_end

case_begin "continuing-marker-written-for-rc-1" "skills/review-tests/scripts/run-codex-review-loop.sh"
# #3143 S10: the loop no longer exits 5, so the wrapper arms the continuing marker on exit 1 only.
run_case_continuing 1
case_end

case_begin "continuing-marker-absent-for-other-rc" "skills/review-tests/scripts/run-codex-review-loop.sh"
run_case_not_continuing 0
run_case_not_continuing 2
run_case_not_continuing 4
run_case_not_continuing 6
run_case_terminal_kept
case_end

case_begin "continuing-marker-lifecycle" "skills/review-tests/scripts/run-codex-review-loop.sh"
run_case_stale_cleared
run_case_rerun_not_blocked
case_end

case_begin "unreviewed-marker-wrapper-lifecycle" "skills/review-tests/scripts/run-codex-review-loop.sh"
run_case_unrev_cleared
run_case_exit8_keeps_unrev
run_case_rc3_not_guard
run_case_mktemp_halt
run_case_unrev_undeletable
case_end

case_begin "exit8-wsid-pointer-exit" "bin/lib/codex-review-loop/review-wrapper-control.sh"
run_case_exit8_pointer
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
