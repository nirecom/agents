#!/usr/bin/env bash
# tests/hooks/feature-1733-state-event-stream/event-vocabulary.sh
# Tests: hooks/workflow-state/state-io/events.js, hooks/workflow-state/state-io/projection.js, hooks/workflow-state/state-io/core.js
# Tags: workflow-state, event-stream, allowlist, vocabulary, table-driven, scope:issue-specific, regression-2748, regression-2920, workflow-abort, pwsh-not-required, TL2
#
# EVENT_KINDS and PERSISTED_TOP_LEVEL_KEYS are covered by ITERATION over the exported
# constants, never by a hand-picked sample: a new member with no table row fails the
# set-equality assertion first, and its per-member coverage follows automatically.

# TL3 gap: whether real producers actually emit these shapes — the behavioural files'
# job; here the vocabulary itself is the subject. Mitigation: hook-registration
# category in bin/check-verification-gate.sh.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-1733-state-event-stream" ] || { echo "run through the feature-1733-state-event-stream entry" >&2; exit 1; }
CASE_TAG="voc"
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
# shellcheck source=../../../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/hooks/feature-1733-state-event-stream/common.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"
use_glossary_fixture

# The table is deliberately written out here rather than derived from the source: a test
# that reads its expectations from the module under test asserts nothing. Each entry is
# {kind: {required extra fields with a valid value}}.
VOCAB_JS=$(cat <<'JS'
const E = require("./hooks/workflow-state/state-io/events");
const SAMPLE = {
  step_status: { step: "research", status: "complete" },
  step_annotation: { step: "research", key: "token", value: "t1" },
  step_annotations_cleared: { step: "research" },
  worktree: { transition: "entered", git_branch: "fix/x", cwd: "/w", worktree_path: "/w", path_source: "tool_input" },
  session_model: { id: "model-fixture", source: "stop-hook" },
  // `levels` is OPTIONAL (REQUIRED_FIELDS stays ["level","signals"]; #2099 validates it
  // only when present), so it must NOT sit in this table — EV3 deletes every key here
  // and demands a rejection. Its shape contract is EV13 below.
  complexity_evaluation: { level: "high", signals: ["S2-architecture"] },
  plan_approval: { step: "detail", source: "confirm-sentinel", reason: "approved", artifact_sha256: "ab12", artifact_session_id: "sfix", artifact_hash_status: "match" },
  plan_approval_revoked: { step: "detail", reason: "artifact changed" },
  reset: { from_step: "detail", reason: "user asked" },
  // #2652: this kind's origin is a closed vocabulary (ORIGINS), so the row carries its own.
  state_handoff_record: { cls: "A", origin: "auto-record", at_step: "-", record_key: "voc:k1", summary: "s", pointer: "p" },
  cycle_boundary: { closed_cycle: 1, reason: "reinit-entry" },
  // #2920: origin is a closed vocabulary (ABORT_ORIGINS); abort-sentinel carries no downstream_session_id.
  workflow_aborted: { reason: "user stopped", origin: "abort-sentinel" },
  // #2920: only the downstream-naming origins (adopt-auto / abort-cli) may record a handover.
  workflow_abort_handover: { downstream_session_id: "downstream-fixture", origin: "adopt-auto" },
  // #3143: reentry kinds; cause is a closed vocabulary (REENTRY_CAUSES), reason carries >= 3 chars.
  step_reentry: { step: "research", cause: "reset", trigger_id: "voc:1" },
  reentry_ask: { target: "research", steps: ["research"], tool_use_id: "toolu_voc" },
  reentry_approval: { step: "research", reason: "approved by user" },
  upstream_b_choice: { dialog_id: "codex-review-loop.upstream-inconsistency", format: "detail-plan", review_run: { cycle: 1, reentry: 0, round: 1 }, concern: { kind: "reviewer", id: "c1" }, return_step: "outline", tool_use_id: "toolu_voc" },
  upstream_b_ask_skip: { target: "outline", upstream_b_seq: 1, tool_use_id: "toolu_voc" },
  review_residual_accept: { step: "review_tests", formats: ["test-review"], reason: "residual accepted" },
  reentry_note: { step: "research", cause: "reset", searched: ["docs/x.md"] },
  // #3228: the session wait state; refs is 1-10 {repo, number}, by names the writer.
  session_wait_set: { refs: [{ repo: "o/r", number: 1 }], by: "user" },
  session_wait_clear: { by: "user" },
  // #2929: the confirmed version of a plan, and the verdict on a plan change.
  plan_confirmed: { step: "outline", artifact_sha256: "a".repeat(64) },
  plan_impact_verdict: { key: "0a1b2c3d", versions: { clarify_intent: null, outline: null, detail: null }, by: "agent", result: "none", return_step: null, reason: "nothing to fix", fixes: [] },
  // #2581: release parts — the plan's list, each part's delivery, its set-aside work, the overlap check, the end, the size answer.
  release_parts_declared: { parts: [{ number: 1, name: "p1", files: ["a.js"], removes_old_side: false }, { number: 2, name: "p2", files: ["b.js"], removes_old_side: true }], main_commit: "a".repeat(40) },
  release_part_delivered: { part: 1, env: { PR_NUMBER: "1", MERGE_SHA: "b".repeat(40) }, history_notes: "- note" },
  release_part_set_aside: { part: 1, attempt: 1, branch: "feature/x-rest-1", commit: "c".repeat(40), status: "saved" },
  release_parts_checked: { part: 2, main_commit: "d".repeat(40) },
  release_parts_ended: { total: 2, close: false, followup: null },
  release_size_choice: { point: "detail", max_lines: 1200, part: 1, choice: "split" },
};
const KINDS = Object.keys(SAMPLE);
const mk = (kind, over) => Object.assign({ kind: kind, provenance: "observed", origin: "vocab-test" }, SAMPLE[kind] || {}, over || {});
const accepts = (ev) => { try { S.appendEvents(sid, [ev]); return true; } catch (e) { return false; } };
const rejects = (ev) => !accepts(ev);
const report = (bad) => console.log(bad.length ? "BAD " + bad.join(" | ") : "OK");
JS
)

case_begin "ev1-event-kinds-set-equality" "hooks/workflow-state/state-io/events.js"
echo "== EV1: EVENT_KINDS is exactly the thirty documented kinds, in both directions =="
if run_case "EV1/event-kinds-set-equality"; then
    next_sid
    _ev_script=$(cat <<'JS'
const exported = Array.from(E.EVENT_KINDS || []).slice().sort();
const table = KINDS.slice().sort();
const missing = table.filter((k) => !exported.includes(k));
const extra = exported.filter((k) => !table.includes(k));
console.log([exported.length, missing.join(",") || "-", extra.join(",") || "-"].join(" "));
JS
)
    nodejs "$SID" "$PRE$VOCAB_JS$_ev_script"
    assert_eq "EV1/event-kinds-set-equality" "30 - -" "$NODE_OUT"
fi
case_end

case_begin "ev2-every-kind-accepted" "hooks/workflow-state/state-io/events.js"
echo "== EV2: every EVENT_KINDS member is accepted with its required fields present =="
if run_case "EV2/every-kind-accepted"; then
    next_sid
    _ev_script=$(cat <<'JS'
S.markStep(sid, "workflow_init", "complete");
const bad = KINDS.filter((k) => !accepts(mk(k))).map((k) => k + ":rejected");
// The stream must have grown by exactly one event per kind, each carrying the common
// fields. A kind accepted but dropped on the floor is the same defect as a rejection.
const evsAll = rd().events.filter((e) => KINDS.includes(e.kind) && e.origin === mk(e.kind).origin);
if (evsAll.length !== KINDS.length) bad.push("appended=" + evsAll.length + "/" + KINDS.length);
evsAll.forEach((e, i) => {
  if (e.seq !== i + 2) bad.push(e.kind + ":seq=" + e.seq);
  if (typeof e.at !== "string" || !/^\d{4}-\d\d-\d\dT.*Z$/.test(e.at)) bad.push(e.kind + ":at=" + e.at);
  if (e.provenance !== "observed") bad.push(e.kind + ":prov=" + e.provenance);
});
report(bad);
JS
)
    nodejs "$SID" "$PRE$VOCAB_JS$_ev_script"
    assert_eq "EV2/every-kind-accepted" "OK" "$NODE_OUT"
fi
case_end

case_begin "ev3-required-fields-per-kind" "hooks/workflow-state/state-io/events.js"
echo "== EV3: for every kind, dropping any single required field is rejected =="
if run_case "EV3/required-fields-per-kind"; then
    next_sid
    _ev_script=$(cat <<'JS'
const bad = [];
KINDS.forEach((k) => {
  Object.keys(SAMPLE[k]).forEach((f) => {
    const ev = mk(k);
    delete ev[f];
    if (!rejects(ev)) bad.push(k + "." + f + ":accepted-without");
  });
  // The common fields are required of every kind too.
  ["kind", "provenance", "origin"].forEach((f) => {
    const ev = mk(k);
    delete ev[f];
    if (!rejects(ev)) bad.push(k + "." + f + ":accepted-without");
  });
});
report(bad);
JS
)
    nodejs "$SID" "$PRE$VOCAB_JS$_ev_script"
    assert_eq "EV3/required-fields-per-kind" "OK" "$NODE_OUT"
fi
case_end

case_begin "ev4-unknown-kind-rejected" "hooks/workflow-state/state-io/events.js"
echo "== EV4: a kind outside EVENT_KINDS is rejected, whatever else it carries =="
if run_case "EV4/unknown-kind-rejected"; then
    next_sid
    _ev_script=$(cat <<'JS'
S.markStep(sid, "workflow_init", "complete");
const bad = [];
const impostors = ["step", "status", "step_statuses", "STEP_STATUS", "", "worktree_entered", "reset_from"];
impostors.forEach((k) => {
  const ev = Object.assign(mk("step_status"), { kind: k });
  if (!rejects(ev)) bad.push(JSON.stringify(k) + ":accepted");
});
// ...and a non-string kind.
[null, undefined, 42, {}, ["step_status"]].forEach((k, i) => {
  const ev = Object.assign(mk("step_status"), { kind: k });
  if (!rejects(ev)) bad.push("nonstring" + i + ":accepted");
});
if (rd().events.length !== 1) bad.push("stream-grew=" + rd().events.length);
report(bad);
JS
)
    nodejs "$SID" "$PRE$VOCAB_JS$_ev_script"
    assert_eq "EV4/unknown-kind-rejected" "OK" "$NODE_OUT"
fi
case_end

case_begin "ev5-provenance-domain" "hooks/workflow-state/state-io/events.js"
echo "== EV5: PROVENANCE_VALUES is the full domain and is enforced on every kind =="
if run_case "EV5/provenance-domain"; then
    next_sid
    _ev_script=$(cat <<'JS'
const bad = [];
const exported = Array.from(E.PROVENANCE_VALUES || []).slice().sort();
const want = ["backfilled", "declared", "observed"];
if (exported.join(",") !== want.join(",")) bad.push("PROVENANCE_VALUES=" + exported.join(","));
KINDS.forEach((k) => {
  want.forEach((p) => { if (!accepts(mk(k, { provenance: p }))) bad.push(k + "/" + p + ":rejected"); });
  ["observed ", "OBSERVED", "synthetic", "", "guessed", null, 3].forEach((p, i) => {
    if (!rejects(mk(k, { provenance: p }))) bad.push(k + "/bad" + i + ":accepted");
  });
});
report(bad);
JS
)
    nodejs "$SID" "$PRE$VOCAB_JS$_ev_script"
    assert_eq "EV5/provenance-domain" "OK" "$NODE_OUT"
fi
case_end

case_begin "ev6-status-domain" "hooks/workflow-state/state-io/core.js"
echo "== EV6: step_status.status accepts the four workflow statuses and nothing else =="
if run_case "EV6/status-domain"; then
    next_sid
    _ev_script=$(cat <<'JS'
const bad = [];
["pending", "in_progress", "complete", "skipped"].forEach((st) => {
  if (!accepts(mk("step_status", { status: st }))) bad.push(st + ":rejected");
});
["done", "completed", "COMPLETE", "in-progress", "skip", "", null, 1].forEach((st, i) => {
  if (!rejects(mk("step_status", { status: st }))) bad.push("bad" + i + "(" + String(st) + "):accepted");
});
// The step name is an allowlist of its own: VALID_STEPS. outline/detail are
// approval-gated (#1133): APPROVE_GATED_JS seeded a plan_approval for both above, so
// their "complete" transition below satisfies the completion-approval precondition
// the same way every other kind-vocabulary assertion in this file does.
// #2529: the six glossary-gated steps likewise carry a glossary_check record (GLOSSARY_JS).
const C = require("./hooks/workflow-state/state-io/core");
glossary_record(sid, ...Object.keys(GCR.STAGE_OF_STEP));
in_glossary_repo(() => (C.VALID_STEPS || []).forEach((s) => {
  if (!accepts(mk("step_status", { step: s }))) bad.push("step:" + s + ":rejected");
}));
["not_a_step", "Research", "", null].forEach((s, i) => {
  if (!rejects(mk("step_status", { step: s }))) bad.push("badstep" + i + ":accepted");
});
report(bad);
JS
)
    nodejs "$SID" "$PRE$VOCAB_JS$APPROVE_GATED_JS$GLOSSARY_JS$_ev_script"
    assert_eq "EV6/status-domain" "OK" "$NODE_OUT"
fi
case_end

case_begin "ev7-transition-and-path-source-domain" "hooks/workflow-state/state-io/events.js"
echo "== EV7: worktree.transition and path_source have closed vocabularies =="
if run_case "EV7/transition-and-path-source-domain"; then
    next_sid
    _ev_script=$(cat <<'JS'
const bad = [];
["entered", "exited"].forEach((t) => {
  if (!accepts(mk("worktree", { transition: t }))) bad.push("transition:" + t + ":rejected");
});
["enter", "exit", "ENTERED", "moved", "", null].forEach((t, i) => {
  if (!rejects(mk("worktree", { transition: t }))) bad.push("badtransition" + i + ":accepted");
});
["tool_input", "fallback-process-cwd", "prior-entry", "migration-unknown"].forEach((p) => {
  if (!accepts(mk("worktree", { path_source: p }))) bad.push("path_source:" + p + ":rejected");
});
["toolinput", "cwd", "", null].forEach((p, i) => {
  if (!rejects(mk("worktree", { path_source: p }))) bad.push("badsource" + i + ":accepted");
});
report(bad);
JS
)
    nodejs "$SID" "$PRE$VOCAB_JS$_ev_script"
    assert_eq "EV7/transition-and-path-source-domain" "OK" "$NODE_OUT"
fi
case_end

case_begin "ev8-annotation-keys" "hooks/workflow-state/state-io/events.js"
echo "== EV8: STEP_ANNOTATION_KEYS is the known-key table — known keys pass, unknown keys are kept (warn, never drop) =="
if run_case "EV8/annotation-keys"; then
    next_sid
    _ev_script=$(cat <<'JS'
const bad = [];
// #2688: baseline_accept (the retired user grant) is gone; failing_test_exits, run_parts and baseline_note are new; #3119 adds dispatch_abandon_accepts; #3093 replaces baseline_unobserved_accept with baseline_block_accept; #3115 adds failure_accepts, run_parts_open, unrunnable_tests.
const want = ["baseline_block_accept", "baseline_classification", "baseline_note", "completion_basis", "dispatch_abandon_accepts", "dispatch_unsettled","failing_test_exits", "failing_tests", "failure_accepts", "hit_count", "hit_summary",
  "inherit_revert_reason", "outcome_source", "reopen_reason", "reset_reason", "review_scope_manifest", "run_outcome", "run_parts", "run_parts_open", "skip_judgment", "skip_reason",
  "skip_verdict", "unrunnable_accept_reason", "unrunnable_count", "unrunnable_missing_files", "unrunnable_runtimes", "unrunnable_tests", "warnings_accepted_reason", "warnings_summary", "write_code_scope_manifest", "wsid"];
const exported = Array.from(E.STEP_ANNOTATION_KEYS || []).slice().sort();
if (exported.join(",") !== want.join(",")) bad.push("STEP_ANNOTATION_KEYS=" + exported.join(","));
want.forEach((k) => {
  if (!accepts(mk("step_annotation", { key: k, value: "v" }))) bad.push("known:" + k + ":rejected");
  if (!accepts(mk("step_annotation", { key: k, value: null }))) bad.push("known:" + k + ":null-rejected");
});
// Rejecting an unfamiliar annotation key would make every future field vanish silently;
// the design keeps them (validateEvent may warn, must not throw).
["future_field", "some_new_key"].forEach((k) => {
  if (!accepts(mk("step_annotation", { key: k, value: { a: 1 } }))) bad.push("unknown:" + k + ":rejected");
});
const kept = rd().events.filter((e) => e.kind === "step_annotation" && e.key === "future_field");
if (kept.length !== 1 || JSON.stringify(kept[0].value) !== JSON.stringify({ a: 1 })) bad.push("unknown-key-not-stored-verbatim");
report(bad);
JS
)
    nodejs "$SID" "$PRE$VOCAB_JS$_ev_script"
    assert_eq "EV8/annotation-keys" "OK" "$NODE_OUT"
fi
case_end

case_begin "ev9-persisted-keys-set-equality" "hooks/workflow-state/state-io/projection.js"
echo "== EV9: PERSISTED_TOP_LEVEL_KEYS is exactly the twenty-six documented keys (v5, #2527; #2304 adds upstream_session_id/upstream_copy_seq; #2311 adds previous_session_ids; #2748 adds first_session_id; #2941 adds pm; #2942 adds pm_notifications/pm_owner_records; peer_msg_requests) =="
if run_case "EV9/persisted-keys-set-equality"; then
    next_sid
    _ev_script=$(cat <<'JS'
const P = require("./hooks/workflow-state/state-io/projection");
const want = ["auto_merge_pr", "auto_merge_pr_origin", "auto_merge_pr_source", "closes_issues", "created_at", "current", "deliverable_type", "delivery_path",
  "delivery_path_origin", "events", "first_session_id", "last_pushed_sha", "merge_base_baseline",
  "peer_msg_requests", "pm", "pm_notifications", "pm_owner_records", "previous_session_ids", "project_management_type", "session_id", "session_start_context", "session_worktree",
  "upstream_copy_seq", "upstream_session_id", "verbose_prompt", "version"].sort();
const got = Array.from(P.PERSISTED_TOP_LEVEL_KEYS || []).slice().sort();
console.log(got.length + " " + (got.join(",") === want.join(",") ? "MATCH" : "GOT:" + got.join(",")));
JS
)
    nodejs "$SID" "$PRE$_ev_script"
    assert_eq "EV9/persisted-keys-set-equality" "26 MATCH" "$NODE_OUT"
fi
case_end

case_begin "ev10-persisted-keys-round-trip" "hooks/workflow-state/state-io/projection.js"
echo "== EV10: every PERSISTED_TOP_LEVEL_KEYS member survives a write/read round trip =="
if run_case "EV10/persisted-keys-round-trip"; then
    next_sid
    _ev_script=$(cat <<'JS'
const P = require("./hooks/workflow-state/state-io/projection");
const bad = [];
// Caller-set keys, one per updateTopLevel call so a failure names the key.
const WRITABLE = {
  deliverable_type: "wf-code",
  project_management_type: "waterfall",
  delivery_path: "pull_request",
  delivery_path_origin: "fixture-1733-ev10",
  closes_issues: [1733],
  last_pushed_sha: "0123456789abcdef0123456789abcdef01234567",
  session_worktree: { path: "/w", branch: "fix/x" },
  verbose_prompt: true,
  session_start_context: { cwd: "/w", git_branch: "main" },
  merge_base_baseline: {
    recorded_at: "2026-01-01T00:00:00.000Z",
    base: "0123456789abcdef0123456789abcdef01234567",
    branch: "fix/x",
    branch_head: "89abcdef0123456789abcdef0123456789abcdef",
    repo_root: "/w",
    source: "recorded-baseline",
    head_committed_at: "2026-01-01T00:00:00.000Z",
    session_created_at: null,
    post_session_head: false,
    alt_base: null,
    approved_reason: null,
  },
};
Object.keys(WRITABLE).forEach((k) => {
  try { S.updateTopLevel(sid, (st) => { st[k] = WRITABLE[k]; }); }
  catch (e) { bad.push(k + ":write-threw:" + e.name); }
});
const disk = rd();
Object.keys(WRITABLE).forEach((k) => {
  if (JSON.stringify(disk[k]) !== JSON.stringify(WRITABLE[k])) bad.push(k + ":ondisk=" + JSON.stringify(disk[k]));
});
// Managed keys: written by the state layer itself, never by a caller.
["version", "session_id", "created_at", "events", "current"].forEach((k) => {
  if (disk[k] === undefined) bad.push(k + ":absent");
});
// Nothing outside the allowlist reached the file.
const allow = Array.from(P.PERSISTED_TOP_LEVEL_KEYS || []);
const stray = Object.keys(disk).filter((k) => !allow.includes(k));
if (stray.length) bad.push("stray=" + stray.join(","));
console.log(bad.length ? "BAD " + bad.join(" | ") : "OK");
JS
)
    nodejs "$SID" "$PRE$_ev_script"
    assert_eq "EV10/persisted-keys-round-trip" "OK" "$NODE_OUT"
fi
case_end

case_begin "ev11-unknown-top-level-key" "hooks/workflow-state/state-io/core.js"
echo "== EV11: a top-level key outside the allowlist is refused with UnknownStateKeyError =="
if run_case "EV11/unknown-top-level-key"; then
    next_sid
    _ev_script=$(cat <<'JS'
// Bootstrap: the state file for a fresh sid does not exist yet, and raw() reads it
// with no fail-open — a no-op updateTopLevel materialises it before before=raw() is
// captured, so the refused writes below are compared against a real "no-op" baseline
// instead of crashing on ENOENT.
S.updateTopLevel(sid, () => {});
const bad = [];
const before = raw();
["bogus_key", "steps_v3", "started_at", "updated_at", "notes", "workflow_type"].forEach((k) => {
  let name = "NO-THROW";
  try { S.updateTopLevel(sid, (st) => { st[k] = "x"; }); }
  catch (e) { name = e.name; }
  if (name !== "UnknownStateKeyError") bad.push(k + ":" + name);
});
// A refused write must not have written anything.
if (raw() !== before) bad.push("file-changed-after-refusal");
console.log(bad.length ? "BAD " + bad.join(" | ") : "OK");
JS
)
    nodejs "$SID" "$PRE$_ev_script"
    assert_eq "EV11/unknown-top-level-key" "OK" "$NODE_OUT"
fi
case_end

case_begin "ev12-projection-keys-never-persisted" "hooks/workflow-state/state-io/projection.js"
echo "== EV12: every PROJECTION_KEYS member is structurally impossible at the top level =="
if run_case "EV12/projection-keys-never-persisted"; then
    next_sid
    _ev_script=$(cat <<'JS'
const P = require("./hooks/workflow-state/state-io/projection");
const bad = [];
const want = ["complexity_evaluation", "cwd", "git_branch", "is_bugfix", "plan_approvals", "release_parts",
  "session_model", "session_wait", "skip_judgment", "steps", "workflow_aborted", "worktree_entered_at", "worktree_exited_at"].sort();
const got = Array.from(P.PROJECTION_KEYS || []).slice().sort();
if (got.join(",") !== want.join(",")) bad.push("PROJECTION_KEYS=" + got.join(","));
S.markStep(sid, "research", "complete");
// Setting a projection key at the top level is not an error — it is simply stripped,
// because the projection is rebuilt from events on every read. What must never happen
// is the value landing on disk, where a `jq .steps` consumer would treat it as truth.
got.forEach((k) => {
  try { S.updateTopLevel(sid, (st) => { st[k] = "forged-" + k; }); } catch (e) { /* stripped or refused: both fine */ }
  if (Object.prototype.hasOwnProperty.call(rd(), k)) bad.push(k + ":persisted");
});
// ...and the projection still reports the real value, not the forgery.
const st = S.readState(sid);
if (!st.current || !st.current.steps || st.current.steps.research.status !== "complete") bad.push("projection-corrupted");
console.log(bad.length ? "BAD " + bad.join(" | ") : "OK");
JS
)
    nodejs "$SID" "$PRE$_ev_script"
    assert_eq "EV12/projection-keys-never-persisted" "OK" "$NODE_OUT"
fi
case_end

case_begin "ev13-complexity-levels-shape-atomic" "hooks/workflow-state/state-io/events.js"
echo "== EV13: complexity_evaluation.levels is optional, shape-checked, and rejected ATOMICALLY =="
if run_case "EV13/complexity-levels-shape-atomic"; then
    next_sid
    # "Rejected" cannot mean "threw" alone. An implementation that appends first and
    # validates afterwards throws exactly the same InvalidEventError while leaving the
    # malformed event in a log that has no delete operation. The only assertion that
    # separates the two is the file itself: same bytes, same event count, after the throw.
    _ev_script=$(cat <<'JS'
const bad = [];
const ok = { outline: "low", detail: "low", write_tests: "high", write_code: "high" };
// Optional: an event with no `levels` at all is valid.
if (!accepts(mk("complexity_evaluation"))) bad.push("absent-levels:rejected");
if (!accepts(mk("complexity_evaluation", { levels: ok }))) bad.push("valid-levels:rejected");
const BAD = {
  "missing-key": { detail: "low", write_tests: "low" },
  "extra-key": { detail: "low", write_tests: "low", write_code: "low", docs: "low" },
  "bad-value": { detail: "low", write_tests: "low", write_code: "medium" },
  "array": ["low", "low", "low"],
  "null": null,
  "string": "high",
};
Object.keys(BAD).forEach((label) => {
  const before = raw();
  const beforeN = JSON.parse(before).events.length;
  let name = "NO-THROW";
  try { S.appendEvents(sid, [mk("complexity_evaluation", { levels: BAD[label] })]); }
  catch (e) { name = e.name; }
  if (name !== "InvalidEventError") bad.push(label + ":" + name);
  // Atomicity — the two halves the throw alone cannot prove.
  if (raw() !== before) bad.push(label + ":bytes-changed");
  const afterN = JSON.parse(raw()).events.length;
  if (afterN !== beforeN) bad.push(label + ":stream-grew-to-" + afterN);
});
// The two valid appends above are the ones that may be on disk, and no others.
const ce = rd().events.filter((e) => e.kind === "complexity_evaluation");
if (ce.length !== 2) bad.push("surviving-ce-events=" + ce.length);
if (ce.some((e) => e.levels !== undefined && JSON.stringify(e.levels) !== JSON.stringify(ok))) {
  bad.push("a-malformed-levels-survived");
}
report(bad);
JS
)
    nodejs "$SID" "$PRE$VOCAB_JS$_ev_script"
    assert_eq "EV13/complexity-levels-shape-atomic" "OK" "$NODE_OUT"
fi
case_end

finish "event-vocabulary"
