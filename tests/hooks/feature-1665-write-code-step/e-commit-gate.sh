# shellcheck shell=bash
# Tests: hooks/workflow-gate.js
# Tags: TL2, workflow, write-code, workflow-gate, commit-gate, classifier, scope:issue-specific, pwsh-not-required
# Case group E (TL2): the commit gate walks VALID_STEPS and blocks on anything
# not settled, so write_code must NOT join NON_GATE_STEPS. E3 is the CPR-ORTH
# counterpart: with write_code complete the gate must approve.
# The gate runs as the real hook against a fixture repo with a staged non-docs
# file, so the docs-only short-circuit is out of the way and write_code is the
# only variable.

# shellcheck source=../../lib/glossary-check-record.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/glossary-check-record.sh"

# gate_verdict <sid> <write_code-status> — gate stdout for a git commit attempt.
gate_verdict() {
  local sid="$1" wc_status="$2" s spec=""
  for s in $STEPS_17; do
    [ "$s" = "write_code" ] && continue
    spec="$spec;$s=complete"
  done
  spec="${spec#;};write_code=$wc_status"
  build_state "$sid" complete "$spec"
  # The entry is stamped so the status is RECORDED rather than merely defaulted:
  # every other step here is complete, so an unstamped `pending` write_code would
  # be dropped by the v1->v2 migration and then backfilled complete by v2->v3
  # (#1665), and the gate would be judging a legacy-gap fixture instead of the
  # status this case names. See stamp_step_at in common.sh.
  stamp_step_at "$sid" write_code >/dev/null
  # #2529: the staged code file needs a current glossary_check so write_code stays the variable.
  glossary_check_record "$sid" "$GATE_REPO_N"
  record_review_scope "$sid" "$GATE_REPO_N"
  run_gate_commit "$sid" "$GATE_REPO_N"
}

# record_review_scope <sid> <repo> — since #3143 the review scope holds the detail-plan hash, so a
# complete detail step makes review_tests need a recorded v3 manifest even with no staged test.
# Recording the current one (raw append, as tests/lib/glossary-check-fixture.js appendRaw does)
# keeps write_code the only variable.
record_review_scope() {
  RSR_SID="$1" RSR_REPO="$2" RSR_EV="$SCRIPT_CHECKOUT_ROOT_N/hooks/workflow-gate/review-tests-evidence.js" \
    RSR_FIX="$SCRIPT_CHECKOUT_ROOT_N/tests/lib/review-scope-fixture.js" \
    run_with_timeout node -e '
const fs = require("fs"), path = require("path");
const sid = process.env.RSR_SID;
const m = require(process.env.RSR_EV).computeReviewScopeManifest(process.env.RSR_REPO, { sessionId: sid });
if (!m.ok) { console.error("record_review_scope: " + m.error); process.exit(1); }
const p = path.join(process.env.WORKFLOW_STATE_DIR, sid + ".json");
const st = JSON.parse(fs.readFileSync(p, "utf8"));
st.events.push({ kind: "step_annotation", step: "review_tests", key: "review_scope_manifest",
  value: require(process.env.RSR_FIX).manifestOf(m), provenance: "observed", origin: "test-fixture",
  at: new Date().toISOString() });
st.events.forEach((e, i) => { e.seq = i + 1; });
fs.writeFileSync(p, JSON.stringify(st, null, 2));
' || fail "record_review_scope($1): could not record the review-scope manifest"
}

run_commit_gate_tests() {
  local out

  out="$(gate_verdict e-pending pending)"
  check_contains "E1: pending write_code blocks the commit" "write_code" "$out"

  out="$(gate_verdict e-inprogress in_progress)"
  check_contains "E2: in_progress write_code blocks the commit" "write_code" "$out"

  out="$(gate_verdict e-complete complete)"
  check_not_contains "E3: complete write_code does not block the commit" "write_code" "$out"
  check_contains "E3b: complete write_code yields an approve decision" "approve" "$out"
}
