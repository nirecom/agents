# shellcheck shell=bash
# tests/hooks/feature-1665-run-outcome/i-identity-throw.sh
# Tests: hooks/workflow-run-tests.js, hooks/workflow-run-tests/provenance-identity.js
# Tags: workflow, run-outcome, fail-safe, exception-path, local-catch, hook, TL2, scope:issue-specific
# TL2 — real hook, provenance-identity.js poisoned in the require cache. resolveTestProvenance() does
# I/O and can throw; a LOCAL catch must fall back to contract-absent defaults so the hook neither dies
# nor claims an outcome. Absent provenance then meets the #2011 gate (provenance-gate.js): a recorded
# complete is kept (and said so), a pending step records the run. Injection: a wrapper overwrites
# verifyEmitterIdentity on the cached exports before the hook loads (portable, no chmod — CPR-UNV).

_write_identity_poison() {
    cat > "$TMPD/poison-identity.js" <<'JS'
const path = require("path");
const root = process.env.F1665_AGENTS_ROOT;
const idMod = require(path.join(root, "hooks/workflow-run-tests/provenance-identity.js"));
idMod.verifyEmitterIdentity = function () {
  const err = new Error("EACCES: permission denied, open '<emitter>' (injected by i-identity-throw)");
  err.code = "EACCES";
  throw err;
};
require(path.join(root, "hooks/workflow-run-tests.js"));
JS
    printf '%s' "$(nodepath "$TMPD/poison-identity.js")"
}

run_i_identity_throw_cases() {
    echo ""
    echo "=== i-identity-throw (TL2: the lifted I/O must not swallow the demotion) ==="

    local poison
    poison="$(_write_identity_poison)"
    export F1665_AGENTS_ROOT="$AGENTS_WIN"

    # --- I0: the injection actually bites -----------------------------------
    # Without this the whole file is a tautology: a wrapper that silently failed to
    # poison anything would make every assertion below pass for the wrong reason.
    local probe_out
    probe_out="$(run_with_timeout 30 node -e '
const path = require("path");
const root = process.env.F1665_AGENTS_ROOT;
const idMod = require(path.join(root, "hooks/workflow-run-tests/provenance-identity.js"));
idMod.verifyEmitterIdentity = () => { throw new Error("boom"); };
const { resolveTestProvenance } = require(path.join(root, "hooks/workflow-run-tests/exec-model.js"));
try { resolveTestProvenance("bash " + root + "/tests/run-all.sh", root); process.stdout.write("no-throw"); }
catch (e) { process.stdout.write("threw"); }
' 2>/dev/null || echo "ERR")"
    assert_eq "I0/injection-reaches-resolveTestProvenance" "threw" "$probe_out"

    # --- I1: non-zero exit — the throw degrades to provenance-absent ---------
    # A recorded complete is kept by the provenance gate, which says so (heldMessage).
    local sid="f1665-i1" out
    seed_step "$sid" write_tests complete
    seed_step "$sid" run_tests complete
    out="$(drive_hook "$RUNALL_CMD" 1 "$sid" "RUN_CONTRACT: PASS=3 FAIL=2 SKIP=0 EXECUTED=5" "$poison")"
    assert_eq "I1/status-complete-kept" "complete" "$(step_field "$sid" run_tests status)"
    assert_contains "I1/held-message" "complete kept (provenance-absent run failed)" "$(hook_message_text "$out")"

    # The contract line is present and well-formed, but identity could not be
    # verified, so it is not attributable to a trusted emitter. Recording "fail"
    # from it would be claiming an observation the hook never actually made.
    assert_eq "I1/outcome-withheld" "(absent)" "$(step_field "$sid" run_tests run_outcome)"

    # I1b: on a pending step the same failed run is recorded on the status axis.
    seed_step "$sid-b" write_tests complete
    seed_step "$sid-b" run_tests pending
    drive_hook "$RUNALL_CMD" 1 "$sid-b" "RUN_CONTRACT: PASS=3 FAIL=2 SKIP=0 EXECUTED=5" "$poison" >/dev/null
    assert_eq "I1b/status-stays-pending" "pending" "$(step_field "$sid-b" run_tests status)"
    assert_eq "I1b/last_exit_code-recorded" "1" "$(step_field "$sid-b" run_tests last_exit_code)"

    # --- I2: zero exit — the throw must not mint a completion ---------------
    # CPR-ORTH: the symmetric exit-code verdict. Seeded pending, because a recorded
    # complete is held by the provenance gate (I1) and would prove nothing here.
    local sid2="f1665-i2"
    seed_step "$sid2" write_tests complete
    seed_step "$sid2" run_tests pending
    drive_hook "$RUNALL_CMD" 0 "$sid2" "RUN_CONTRACT: PASS=5 FAIL=0 SKIP=0 EXECUTED=5 UNRUNNABLE=0 TIMEOUT=0" "$poison" >/dev/null
    assert_ne "I2/not-completed-on-unverifiable-identity" "complete" \
        "$(step_field "$sid2" run_tests status)"
    assert_eq "I2/outcome-withheld" "(absent)" "$(step_field "$sid2" run_tests run_outcome)"

    # --- I3: a stale outcome is cleared, not inherited ----------------------
    local sid3="f1665-i3"
    seed_step "$sid3" write_tests complete
    seed_step "$sid3" run_tests pending run_outcome pass
    drive_hook "$RUNALL_CMD" 1 "$sid3" "RUN_CONTRACT: PASS=5 FAIL=0 SKIP=0 EXECUTED=5 UNRUNNABLE=0 TIMEOUT=0" "$poison" >/dev/null
    assert_eq "I3/stale-outcome-cleared" "(absent)" "$(step_field "$sid3" run_tests run_outcome)"

    # --- I4: the hook still exits cleanly (fail-open preserved) -------------
    # A PostToolUse hook that dies takes the user's session with it. The local
    # catch must degrade, not escalate.
    local rc=0
    printf '%s' "$(hook_payload "$RUNALL_CMD" 1 "RUN_CONTRACT: PASS=1 FAIL=1 SKIP=0 EXECUTED=2" "f1665-i4" "$AGENTS_WIN")" \
        | run_with_timeout 30 node "$poison" >/dev/null 2>&1 || rc=$?
    assert_eq "I4/hook-exit-code-zero" "0" "$rc"

    unset F1665_AGENTS_ROOT
}
