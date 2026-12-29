# tests/bin/feat-2529-glossary-ledger-tag/fail-closed.sh
# T8-6: every way the rescan can fail to answer ends in rc 4 with nothing written, on a session whose
# text is already fixed; reject of a tagged concern stays 4 whatever the rescan path looks like.

fmt=detail-plan
LT_FC_STUB="$LT_ROOT/stub-node"; mkdir -p "$LT_FC_STUB" "$LT_ROOT/empty-agents"
printf '#!/usr/bin/env bash\nexit 127\n' > "$LT_FC_STUB/node"; chmod +x "$LT_FC_STUB/node"

# lt_fc_call <lib> <sid> <sid-arg> <fmt-arg> [env-assignments...] — the rc of one library cl_accept of C1.
lt_fc_call() {
  local lib="$1" sid="$2" sa="$3" fa="$4"; shift 4
  env "$@" bash -c '. "$1"; shift; cl_accept "$@" >/dev/null 2>&1; printf %s $?' _ "$lib" "$(lt_ledger "$sid" "$fmt")" C1 "fixture reason" "$sa" "$fa" 2>/dev/null
}
sid="$(lt_sid fc "$fmt")"; lt_ready "$sid" "$fmt"; before="$(lt_snap "$sid" "$fmt")"
# lt_fc_refuses <label> <rc> — the refusal, and the ledger and carrier as they were.
lt_fc_refuses() {
  lt_eq "accept with $1 refuses (4)" 4 "$2"
  lt_eq "accept with $1 writes nothing" "$before" "$(lt_snap "$sid" "$fmt")"
}
lt_fc_refuses "an empty session id" "$(lt_fc_call "$LT_LIB" "$sid" "" "$fmt" LT_FC=1)"
lt_fc_refuses "an empty format" "$(lt_fc_call "$LT_LIB" "$sid" "$sid" "" LT_FC=1)"
lt_fc_refuses "node failing to launch" "$(lt_fc_call "$LT_LIB" "$sid" "$sid" "$fmt" "PATH=$LT_FC_STUB:$PATH")"
# The rescan is resolved beside the library: a library copy whose checkout lacks
# bin/check-glossary-ledger-rescan refuses even though the real checkout has one.
LT_FC_NOCLI="$LT_ROOT/nocli-checkout"; mkdir -p "$LT_FC_NOCLI/bin"
cp -R "$SCRIPT_CHECKOUT_ROOT/bin/lib" "$LT_FC_NOCLI/bin/lib"
lt_fc_refuses "a checkout that lacks the rescan" "$(lt_fc_call "$LT_FC_NOCLI/bin/lib/concern-ledger.sh" "$sid" "$sid" "$fmt" AGENTS_MAIN_ROOT="$SCRIPT_CHECKOUT_ROOT")"
# Positive control, and AGENTS_MAIN_ROOT at a decoy without the rescan (a main worktree that
# predates it): the library still finds the rescan in its own checkout.
lt_eq "library accept with AGENTS_MAIN_ROOT at a decoy tree succeeds" 0 "$(lt_fc_call "$LT_LIB" "$sid" "$sid" "$fmt" AGENTS_MAIN_ROOT="$LT_ROOT/empty-agents")"
lt_eq "library accept with AGENTS_MAIN_ROOT at a decoy tree closes C1" rejected "$(lt_field "$sid" "$fmt" C1 3)"

# Corrupt state: the rescan cannot answer, accept refuses.
sid="$(lt_sid fccorrupt "$fmt")"; lt_ready "$sid" "$fmt"; before="$(lt_snap "$sid" "$fmt")"
printf '{ not json' > "$WORKFLOW_STATE_DIR/$sid.json"
lt_accept "$sid" "$fmt" C1
lt_fc_refuses "a corrupt state" "$LT_RC"

# A format with no step (security-plan): neither accept nor reject closes it.
sid="$(lt_sid fcsec security-plan)"; lt_build "$sid" security-plan; lt_session "$sid" security-plan; before="$(lt_snap "$sid" security-plan)"
lt_accept "$sid" security-plan C1
lt_eq "security-plan accept refuses (4)" 4 "$LT_RC"
lt_reject "$sid" security-plan C1
lt_eq "security-plan reject of a tagged concern refuses (4)" 4 "$LT_RC"
lt_eq "security-plan refusals write nothing" "$before" "$(lt_snap "$sid" security-plan)"

# No ledger at all.
sid="$(lt_sid fcnoled "$fmt")"
lt_accept "$sid" "$fmt" C1
lt_eq "CLI accept with no ledger refuses (4)" 4 "$LT_RC"
lt_eq "library accept with no ledger refuses (4)" 4 "$(lt_rc cl_accept "$WORKFLOW_STATE_DIR/$sid.control/$fmt-concern-ledger.txt" C1 r "$sid" "$fmt")"
[ ! -e "$WORKFLOW_STATE_DIR/$sid.control/$fmt-concern-ledger.txt" ] && pass "no-ledger accept creates no ledger" || fail "no-ledger accept creates no ledger"

# Reject of a tagged concern is 4 regardless of how (or whether) the text can be rescanned.
sid="$(lt_sid fcrj "$fmt")"; lt_build "$sid" "$fmt"; led="$(lt_ledger "$sid" "$fmt")"; before="$(lt_snap "$sid" "$fmt")"
lt_cli reject --ledger "$led" --id C1 --reason "addressed by ledger only"
lt_eq "CLI reject --ledger (no session) of a tagged concern exits 4" 4 "$LT_RC"
lt_eq "library reject under a failing node returns 4" 4 "$(PATH="$LT_FC_STUB:$PATH" lt_rc cl_reject "$led" C1 r)"
lt_eq "library reject under a bogus AGENTS_MAIN_ROOT returns 4" 4 "$(AGENTS_MAIN_ROOT="$LT_ROOT/empty-agents" lt_rc cl_reject "$led" C1 r)"
lt_eq "tagged rejects write nothing" "$before" "$(lt_snap "$sid" "$fmt")"
lt_eq "library reject of untagged C2 still returns 0" 0 "$(lt_rc cl_reject "$led" C2 "not a drift")"
