# i-inherited-adoption.sh
# Tests: hooks/workflow-state/lifecycle.js, hooks/session-start.js, hooks/stop-premature-stop-guard.js, hooks/supervisor-guard.js, bin/workflow/lib/next-step/verdict.js
# Tags: stop-hook, supervisor-guard, session-inherit, provenance, regression-1794, scope:issue-specific, pwsh-not-required, TL1, TL2
# I1-I9 (#1794): isWorkflowStarted() judges ADOPTION, not the projected view — a session-inherit downstream (nothing settled after upstream_copy_seq) must not fire C4/C2.
# Drivers: helpers/inheritance.sh; TL1 truth tables: i-adoption-predicate.sh. Sourced by ../feature-1794-stop-guard-exemptions-inherited-adoption.sh (I1-I7) and -inherited-robustness.sh (I8/I9).
[ "${TEST_FIXTURE_GROUP:-}" = "feature-1794-stop-guard-exemptions" ] || { echo "run through the feature-1794-stop-guard-exemptions entry" >&2; exit 1; }

# ---------------------------------------------------------------------------
# I1: an inherited-only downstream projects workflow_init=complete from the upstream's
#     settlements copied verbatim (observed/mark-step) up to upstream_copy_seq,
#     with only backfilled events after it (#2304) — and is still not started.
# ---------------------------------------------------------------------------
run_I1() {
    local tmp out
    tmp="$(make_tmp)"
    seed_upstream_and_inherit "$tmp" "i1-upstream" "i1-downstream" "complete"
    out=$(inh_probe "$tmp" "i1-downstream" "
const b = st.upstream_copy_seq;
const ss = st.events.filter((e) => e.kind === 'step_status');
const copied = ss.filter((e) => e.seq <= b && e.provenance === 'observed' && e.origin === 'mark-step');
const postBad = ss.filter((e) => !(e.seq <= b) && e.provenance !== 'backfilled')
  .map((e) => e.step + ':' + e.provenance + '/' + e.origin);
console.log('projected=' + ((st.current.steps.workflow_init || {}).status) +
  ' step_status_events=' + ss.length +
  ' copied_observed=' + copied.length +
  ' post_non_backfilled=' + (postBad.join(',') || '0') +
  ' started=' + started());")
    rm -rf "$tmp" 2>/dev/null || true
    # #3113 (ledger pin): SessionStart no longer adopts the upstream, so the downstream projects pending.
    f1794_assert_eq "I1: inherited-only downstream projects complete but isWorkflowStarted is false" \
        "projected=complete step_status_events=3 copied_observed=2 post_non_backfilled=0 started=false" "${out:-<err>}"
}

# ---------------------------------------------------------------------------
# I2: the same downstream through the REAL C4 Stop hook — silent, and no supervisor
#     finding recorded (block-suppression and record-suppression are coupled).
#     The inherited-only POSITIVE ANCHOR is asserted first: without it a fixture
#     where inheritance never happened would make C4 silent for the wrong reason
#     (nothing to guard against) and hand the case a false pass.
# ---------------------------------------------------------------------------
run_I2() {
    local tmp ok anchor problems=""
    tmp="$(make_tmp)"
    seed_upstream_and_inherit "$tmp" "i2-upstream" "i2-downstream" "complete"
    anchor=$(inh_anchor "$tmp" "i2-downstream")
    [ "$anchor" = "ANCHOR_OK" ] || problems="$problems [anchor:${anchor:-<err>}]"
    inh_guard c4 "$tmp" "i2-downstream"
    ok=0; no_new_finding "$tmp/wf" "i2-downstream" && ok=1
    rm -rf "$tmp" 2>/dev/null || true
    [ "$C4_RC" -eq 0 ] && [ -z "$C4_OUT" ] || problems="$problems [c4 rc=$C4_RC out=$C4_OUT]"
    [ "$ok" -eq 1 ] || problems="$problems [c4-recorded-a-finding]"
    # #3113 (ledger pin): the inherited-only anchor fails — SessionStart no longer adopts the upstream.
    f1794_assert_eq "I2: C4 stays silent on a verified inherited-only downstream and records no finding" "" "$problems"
}

# ---------------------------------------------------------------------------
# I3: same downstream, C2 scheduled-review armed — the EM Supervisor review must not
#     be forced on a session that never ran /workflow-init. Same positive anchor
#     as I2, plus a second anchor on the trigger itself: alert_armed_at must
#     really be set in the supervisor state, or C2's silence proves nothing.
# ---------------------------------------------------------------------------
run_I3() {
    local tmp anchor problems=""
    tmp="$(make_tmp)"
    seed_upstream_and_inherit "$tmp" "i3-upstream" "i3-downstream" "complete"
    anchor=$(inh_anchor "$tmp" "i3-downstream")
    [ "$anchor" = "ANCHOR_OK" ] || problems="$problems [anchor:${anchor:-<err>}]"
    seed_sup_armed "$(inh_wf "$tmp")" "i3-downstream"
    grep -q '"alert_armed_at":"' "$tmp/wf/i3-downstream.control/supervisor-state.json" 2>/dev/null \
        || problems="$problems [trigger-not-armed]"
    inh_guard c2 "$tmp" "i3-downstream"
    rm -rf "$tmp" 2>/dev/null || true
    [ "$C2_RC" -eq 0 ] && [ -z "$C2_OUT" ] || problems="$problems [c2 rc=$C2_RC out=$C2_OUT]"
    # #3113 (ledger pin): the inherited-only anchor fails — SessionStart no longer adopts the upstream.
    f1794_assert_eq "I3: C2 exits 0 silently for a verified inherited-only downstream with alert_armed_at" "" "$problems"
}

# ---------------------------------------------------------------------------
# I4 (MANDATORY paired test): the SAME downstream as I2/I3 plus ONE genuine markStep
#     of this session's own (origin `mark-step`) — a legitimate resume. Both
#     guards must come back to life. Without this row an implementation that
#     always returns false would satisfy I1-I3, I5, I6, I8 and I9.
# ---------------------------------------------------------------------------
run_I4() {
    local tmp problems=""
    tmp="$(make_tmp)"
    seed_upstream_and_inherit "$tmp" "i4-upstream" "i4-downstream" "complete"
    inh_node "$tmp" "require('$STATEIO_NODE').markStep('i4-downstream', 'research', 'complete');"
    seed_sup_armed "$(inh_wf "$tmp")" "i4-downstream"
    inh_guard c4 "$tmp" "i4-downstream"
    [ "$C4_RC" -eq 2 ] || problems="$problems [c4-rc=$C4_RC]"
    echo "$C4_OUT" | grep -q '"decision":"block"' || problems="$problems [c4-not-block:$C4_OUT]"
    inh_guard c2 "$tmp" "i4-downstream"
    [ "$C2_RC" -eq 2 ] || problems="$problems [c2-rc=$C2_RC]"
    echo "$C2_OUT" | grep -q '"decision":"block"' || problems="$problems [c2-not-block:$C2_OUT]"
    rm -rf "$tmp" 2>/dev/null || true
    # #3113 (ledger pin): no inherited workflow_init, so C4 stays silent instead of re-arming.
    f1794_assert_eq "I4: one real mark-step settlement re-arms BOTH C4 and C2 on an inherited downstream" "" "$problems"
}

# ---------------------------------------------------------------------------
# I5: recording-only session (session_model + complexity_evaluation, no
#     step_status at all). Catches a naive "any non-backfilled event" predicate.
# ---------------------------------------------------------------------------
run_I5() {
    local tmp out
    tmp="$(make_tmp)"
    mkdir -p "$tmp/home" "$tmp/cfg" "$tmp/tr"
    mk_fixture_repo "$tmp/repo"
    seed_recording_only "$tmp" "i5-sid"
    out=$(inh_probe "$tmp" "i5-sid" "
const kinds = st.events.map((e) => e.kind).sort().join('+');
console.log('kinds=' + kinds + ' started=' + started());")
    inh_guard c4 "$tmp" "i5-sid"
    rm -rf "$tmp" 2>/dev/null || true
    if [ "$out" = "kinds=complexity_evaluation+session_model started=false" ] \
        && [ "$C4_RC" -eq 0 ] && [ -z "$C4_OUT" ]; then
        pass "I5: recording-only events do not count as adoption; C4 stays silent"
    else
        fail "I5: want 'kinds=complexity_evaluation+session_model started=false' + silent C4; got '${out:-<err>}' (rc=$C4_RC, out=$C4_OUT)"
    fi
}

# ---------------------------------------------------------------------------
# I6: a self-recorded but UNSETTLED status (workflow_init pending, origin
#     mark-step, provenance observed) — pins the isSettledStatus condition.
# ---------------------------------------------------------------------------
run_I6() {
    local tmp out
    tmp="$(make_tmp)"
    mkdir -p "$tmp/wf" "$tmp/home" "$tmp/cfg" "$tmp/tr"
    mk_fixture_repo "$tmp/repo"
    seed_preinit "$(inh_wf "$tmp")" "i6-sid"
    out=$(inh_probe "$tmp" "i6-sid" "
const e = st.events.filter((x) => x.kind === 'step_status').pop() || {};
console.log('event=' + e.status + '/' + e.provenance + '/' + e.origin + ' started=' + started());")
    rm -rf "$tmp" 2>/dev/null || true
    if [ "$out" = "event=pending/observed/mark-step started=false" ]; then
        pass "I6: an observed mark-step PENDING status is not adoption"
    else
        fail "I6: want 'event=pending/observed/mark-step started=false'; got '${out:-<err>}'"
    fi
}

# ---------------------------------------------------------------------------
# I7 (paired over-suppression check): inherited-only downstream whose supervisor state
#     carries cumulative_severity=error. The adoption exemption covers the
#     scheduled-review path only — a real severity escalation must still BLOCK.
# ---------------------------------------------------------------------------
run_I7() {
    local tmp
    tmp="$(make_tmp)"
    seed_upstream_and_inherit "$tmp" "i7-upstream" "i7-downstream" "complete"
    seed_sup_error "$(inh_wf "$tmp")" "i7-downstream"
    inh_guard c2 "$tmp" "i7-downstream"
    rm -rf "$tmp" 2>/dev/null || true
    if [ "$C2_RC" -eq 2 ] && echo "$C2_OUT" | grep -q '"decision":"block"'; then
        pass "I7: C2 still blocks on cumSev=error for an inherited-only downstream"
    else
        fail "I7: expected decision:block + exit 2 (rc=$C2_RC, out=$C2_OUT)"
    fi
}

# ---------------------------------------------------------------------------
# I8 (the C1 reproduction — the reason condition 4 exists): session-start.js
#     itself spawns bin/workflow/next-step, whose persistResolutions() calls
#     markStep(..., "complete") with the default provenance `observed`. Without
#     the ADOPTION_ORIGINS condition an inherited session gains a non-backfilled
#     settlement with ZERO user action and the whole fix is nullified.
#     (a) positive anchor — the auto-persisted clarify_intent event must really
#         be there, carrying the non-adoption origin next-step-evidence-resolution;
#     (b) the predicate is still false; (c) C4 silent + no finding; (d) C2 silent.
# ---------------------------------------------------------------------------
run_I8() {
    local tmp out ok problems=""
    tmp="$(make_tmp)"
    seed_upstream_and_inherit "$tmp" "i8-upstream" "i8-downstream" "pending"
    out=$(inh_probe "$tmp" "i8-downstream" "
const e = st.events.filter((x) => x.kind === 'step_status' && x.step === 'clarify_intent').pop();
console.log('auto=' + (e ? e.status + '/' + e.provenance + '/' + e.origin : 'MISSING') +
  ' started=' + started());")
    case "$out" in
        "auto=complete/observed/next-step-evidence-resolution started=false") ;;
        *) problems="$problems [probe:$out]" ;;
    esac
    inh_guard c4 "$tmp" "i8-downstream"
    [ "$C4_RC" -eq 0 ] && [ -z "$C4_OUT" ] || problems="$problems [c4 rc=$C4_RC out=$C4_OUT]"
    ok=0; no_new_finding "$tmp/wf" "i8-downstream" && ok=1
    [ "$ok" -eq 1 ] || problems="$problems [c4-recorded-a-finding]"
    seed_sup_armed "$(inh_wf "$tmp")" "i8-downstream"
    inh_guard c2 "$tmp" "i8-downstream"
    [ "$C2_RC" -eq 0 ] && [ -z "$C2_OUT" ] || problems="$problems [c2 rc=$C2_RC out=$C2_OUT]"
    rm -rf "$tmp" 2>/dev/null || true
    # #3113 (ledger pin): next-step's auto-persisted clarify_intent event is missing from the downstream.
    f1794_assert_eq "I8: next-step's own auto-persist does not count as adoption; C4/C2 stay silent" "" "$problems"
}

# ---------------------------------------------------------------------------
# I9: pins the INTENTIONAL asymmetry. next-step keeps honouring the inherited
#     projection (it advises the continuation of the upstream's progress and does
#     NOT rewind to workflow-init), while the adoption predicate says false.
#     Both facts are asserted in ONE case so a change that "fixes" the asymmetry
#     by rewinding next-step cannot pass unnoticed.
# ---------------------------------------------------------------------------
run_I9() {
    local tmp out problems=""
    tmp="$(make_tmp)"
    seed_upstream_and_inherit "$tmp" "i9-upstream" "i9-downstream" "complete"
    run_next_step "$(inh_wf "$tmp")" "i9-downstream"
    echo "$NS_OUT" | grep -q '^NEXT_SKILL=survey-code$' || problems="$problems [next-skill:$(echo "$NS_OUT" | tr '\n' ' ')]"
    echo "$NS_OUT" | grep -q 'workflow-init' && problems="$problems [rewound-to-workflow-init]"
    out=$(inh_probe "$tmp" "i9-downstream" "console.log('started=' + started());")
    [ "$out" = "started=false" ] || problems="$problems [predicate:$out]"
    rm -rf "$tmp" 2>/dev/null || true
    # #3113 (ledger pin): next-step does not advance to survey-code on the (un-inherited) downstream.
    f1794_assert_eq "I9: next-step still advances the inherited progress while adoption stays false" "" "$problems"
}

# I10 (the TL1 allow-list truth table), I11 (event ordering) and I14 (malformed
# / fail-CLOSED rows) live in i-adoption-predicate.sh.
# I12 (C1 sentinel hang on an inherited downstream) and I13 (idempotency) live in
# i-guard-robustness.sh.
