"use strict";
// Tests: bin/lib/pm-notify/detach.js, bin/lib/pm-notify/inbox.js
// Tags: TL2, scope:common, pm-session, pm-notify, pm-detach, issue-2942, issue-3205
// #2942 outline decision 7: a child taken off its meta parent is told to the PM that owned it before.
// Inside the workflow `detach --issue <ref> --phase before|after` brackets the dispatch; outside it the next
// notification point sees the first owner record differ from `owner`; the PM side compares pm.meta_children
// with the current children; a detach seen by both sides is shown once per issue.
// #3205: owners are PM ids (the owner comes from the PM states: a direct listing, else the nearest held ancestor).
// TL3 gap (what this test does NOT catch):
// - issue-create-dispatch.sh make-parent --children calling detach around a real GitHub edit;
// - the SendMessage of the detach notification to a live PM session (pm-notify.md loop).
const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
const X = require("../lib/pm-s3-fixture");
const { P, G } = X;
after(() => { restore(); });

let n = 0;
const sid = () => P.uuid(0x29420900 + (++n));
// idOf(name) -> a valid PM id (pm- + 10 of [a-z2-7]) derived from the fixture name.
const idOf = (name) => `pm-${`${name.slice(3).toLowerCase().replace(/[^a-z2-7]/g, "")}zzzzzzzzzz`.slice(0, 10)}`;
const seed = (o) => { const s = sid(); P.seedPm(s, P.pm(Object.assign({ id: idOf(o.name) }, o))); return s; };
const brief = (r) => JSON.stringify({ code: r.code, out: r.out, err: r.err });
const R = (num) => ({ number: num, repo: "o/r" });
const root = { parent: null, labels: [] };
const child = (p) => ({ parent: R(p), labels: [] });
const detachNotes = (s, num) => X.notes(s).filter((e) => e.point === "detach" && new RegExp(`#${num}\\b`).test(String(e.issue)));
// drain(s) -> every SEND block `next` prints for workflow session s until it prints none (at most 6 rounds);
// each one is settled as ack, the way the pm-notify loop does after its SendMessage.
function drain(s) {
  const sends = [];
  for (let i = 0; i < 6; i++) {
    const r = X.notify(["next"], { sid: s });
    if (!r.lines.some((l) => /SEND/.test(l))) break;
    sends.push(r.out);
    X.notify(["settle", "--id", r.kv.ID, "--result", "ack"], { sid: s });
  }
  return sends.join("\n");
}

caseBegin("detach-workflow-side", "bin/lib/pm-notify/detach.js");
test("D1 a detach done inside the workflow is recorded for the PM that owned the child before, and next sends it there", () => {
  seed({ name: "PM-dtaa", issues: [11201] });
  G.setMap({ "o/r#11201": root, "o/r#11202": child(11201) });
  const s = sid();
  P.seedState(s);
  const before = X.notify(["detach", "--issue", "o/r#11202", "--phase", "before"], { sid: s });
  assert.strictEqual(before.code, 0, brief(before));
  G.setMap({ "o/r#11201": root, "o/r#11202": root });
  const afterR = X.notify(["detach", "--issue", "o/r#11202", "--phase", "after"], { sid: s });
  assert.strictEqual(afterR.code, 0, brief(afterR));
  const e = detachNotes(s, 11202);
  assert.strictEqual(e.length, 1, JSON.stringify(X.notes(s)));
  assert.strictEqual(e[0].to_pm_id, idOf("PM-dtaa"), "the detach notification does not address the former PM");
  const sent = drain(s);
  assert.match(sent, new RegExp(`PM_ID=${idOf("PM-dtaa")}`), sent);
  assert.match(sent, /PM_NAME=PM-dtaa/, sent);
});
test("D1b a dispatch that leaves the owner unchanged records no detach", () => {
  seed({ name: "PM-dtbb", issues: [11211] });
  G.setMap({ "o/r#11211": root, "o/r#11212": child(11211) });
  const s = sid();
  P.seedState(s);
  X.notify(["detach", "--issue", "o/r#11212", "--phase", "before"], { sid: s });
  const r = X.notify(["detach", "--issue", "o/r#11212", "--phase", "after"], { sid: s });
  assert.strictEqual(r.code, 0, brief(r));
  assert.deepStrictEqual(detachNotes(s, 11212), [], JSON.stringify(X.notes(s)));
});
test("D2 a detach done outside the workflow is found at the next notification point and also told to the first owner", () => {
  seed({ name: "PM-dtcc", issues: [11221] });
  G.setMap({ "o/r#11221": root, "o/r#11222": child(11221) });
  const s = sid();
  P.seedState(s);
  const state = { issues: [11222], label_sets: {}, repo_map: { 0: "o/r" }, wip_results: {}, issue_json_cache: {} };
  const c = process.cwd();
  process.chdir(X.F.home);
  try { P.load("bin/workflow/lib/workflow-init/phases/pm-scan.js").pmScan(state, s); } finally { process.chdir(c); }
  // Outside the workflow: #11222 is taken off #11221 and another PM takes it directly.
  G.setMap({ "o/r#11221": root, "o/r#11222": root });
  seed({ name: "PM-dtdd", issues: [11222] });
  const rec = X.notify(["record", "--point", "scope-change", "--issue", "o/r#11222"], { sid: s });
  assert.strictEqual(rec.code, 0, brief(rec));
  const sent = drain(s);
  assert.match(sent, new RegExp(`PM_ID=${idOf("PM-dtcc")}`), `the first owner was not told: ${sent}`);
  assert.match(sent, new RegExp(`PM_ID=${idOf("PM-dtdd")}`), `the current owner lost its own notification: ${sent}`);
  assert.strictEqual(detachNotes(s, 11222).length, 1, JSON.stringify(X.notes(s)));
});
caseEnd();

caseBegin("detach-pm-side", "bin/lib/pm-notify/inbox.js");
test("D3 inbox --pm shows a child gone from a meta's sub-issues as a detach and updates meta_children", () => {
  const pm = seed({ name: "PM-dtee", issues: [11231] });
  const st = P.raw(pm);
  st.pm.meta_children = { "o/r#11231": ["o/r#11232", "o/r#11233"] };
  P.writeRaw(pm, st);
  G.setMap({ "o/r#11231": root, "o/r#11232": child(11231), "o/r#11233": root });
  const r = X.notify(["inbox", "--pm"], { sid: pm });
  assert.match(r.out, /11233/, brief(r));
  assert.match(r.out, /detach/i, brief(r));
  assert.doesNotMatch(r.out, /11232/, brief(r));
  assert.deepStrictEqual(P.readPm(pm).meta_children["o/r#11231"], ["o/r#11232"]);
  const again = X.notify(["inbox", "--pm"], { sid: pm });
  assert.doesNotMatch(again.out, /11233/, `the same detach was shown twice: ${brief(again)}`);
});
test("D4 a detach seen by both the workflow side (mailbox) and the PM side is shown once for the issue", () => {
  const pm = seed({ name: "PM-dtff", issues: [11241] });
  const st = P.raw(pm);
  st.pm.meta_children = { "o/r#11241": ["o/r#11242"] };
  P.writeRaw(pm, st);
  G.setMap({ "o/r#11241": root, "o/r#11242": root });
  // #3205: the mailbox file is named by the PM id.
  X.writeBox(idOf("PM-dtff"), [{ id: "n-dt4", point: "detach", issue: "o/r#11242", from_session: "sess-dt4", at: "2026-11-20T00:00:00.000Z", to_pm_id: idOf("PM-dtff") }]);
  const r = X.notify(["inbox", "--pm"], { sid: pm });
  const hits = r.lines.filter((l) => /11242/.test(l));
  assert.strictEqual(hits.length, 1, brief(r));
});
test("D5 an assigned issue missing from meta_children takes its children as the baseline (no detach), then a removal is a detach", () => {
  const pm = seed({ name: "PM-dtgg", issues: [11251] });
  G.setMap({ "o/r#11251": root, "o/r#11252": child(11251) });
  const first = X.notify(["inbox", "--pm"], { sid: pm });
  assert.doesNotMatch(first.out, /detach/i, brief(first));
  assert.deepStrictEqual(P.readPm(pm).meta_children, { "o/r#11251": ["o/r#11252"] });
  G.setMap({ "o/r#11251": root, "o/r#11252": root });
  const second = X.notify(["inbox", "--pm"], { sid: pm });
  assert.match(second.out, /detach: o\/r#11252/, brief(second));
});
test("D6 an assigned leaf records no baseline, and an unread forge with empty meta_children prints no skip line", () => {
  const pm = seed({ name: "PM-dthh", issues: [11261] });
  G.setMap({ "o/r#11261": root });
  const r = X.notify(["inbox", "--pm"], { sid: pm });
  assert.doesNotMatch(r.out, /detach/i, brief(r));
  assert.ok(!P.readPm(pm).meta_children || Object.keys(P.readPm(pm).meta_children).length === 0, JSON.stringify(P.readPm(pm)));
  G.mode("fail");
  let failed;
  try { failed = X.notify(["inbox", "--pm"], { sid: pm }); } finally { G.mode(null); }
  assert.doesNotMatch(failed.out, /meta detach check skipped/, brief(failed));
});
caseEnd();

// #2942: `detach --issue N` (no `#`, which a shell reads as a comment) is the same ref as `--issue #N`.
caseBegin("detach-issue-bare-number", "bin/lib/pm-notify/detach.js");
test("D7 detach --issue N brackets a dispatch exactly like --issue #N (before records, after records the detach)", () => {
  seed({ name: "PM-dtii", issues: [11271] });
  G.setMap({ "o/r#11271": root, "o/r#11272": child(11271) });
  const s = sid();
  P.seedState(s);
  const before = X.notify(["detach", "--issue", "11272", "--phase", "before"], { sid: s });
  assert.deepStrictEqual([before.code, before.kv.RESULT, before.kv.OWNER_ID], [0, "recorded", idOf("PM-dtii")], brief(before));
  G.setMap({ "o/r#11271": root, "o/r#11272": root });
  const afterR = X.notify(["detach", "--issue", "#11272", "--phase", "after"], { sid: s });
  assert.deepStrictEqual([afterR.code, afterR.kv.RESULT, afterR.kv.TO_PM_ID], [0, "detach", idOf("PM-dtii")], brief(afterR));
  assert.strictEqual(detachNotes(s, 11272).length, 1, JSON.stringify(X.notes(s)));
});
for (const v of ["3.2", "0"]) {
  test(`D8 detach --issue ${v} -> exit 2 REASON=usage`, () => {
    const s = sid();
    P.seedState(s);
    const r = X.notify(["detach", "--issue", v, "--phase", "before"], { sid: s });
    assert.deepStrictEqual([r.code, r.kv.REASON], [2, "usage"], brief(r));
  });
}
caseEnd();

// #3205: an owner with no PM id is a PM not yet migrated; detach answers undecidable and keeps the owner record.
// In process: common.ownersOf answers that PM and common.sessionOf the fixture session.
caseBegin("detach-migration-pending", "bin/lib/pm-notify/detach.js");
test("D9 a pre-migration owner: detach before/after print RESULT=undecidable REASON=pm-id-migration-pending and keep the record", () => {
  const C = P.load("bin/lib/pm-notify/common.js");
  const s = sid();
  P.seedState(s);
  const ref = R(11282);
  const key = C.keyOf(ref);
  const kept = { pm_id: idOf("PM-dtjj"), at: "2026-11-20T00:00:00.000Z" };
  const st = P.raw(s);
  st.pm_owner_records = { [key]: kept };
  P.writeRaw(s, st);
  const real = { ownersOf: C.ownersOf, sessionOf: C.sessionOf };
  C.ownersOf = (refs) => ({ ok: true, answers: refs.map(() => ({ ok: true, owner: { id: null, name: "PM-old", session_id: sid() } })) });
  C.sessionOf = () => s;
  try {
    for (const phase of ["before", "after"]) {
      const out = P.load("bin/lib/pm-notify/detach.js").detach(["--issue", "o/r#11282", "--phase", phase]);
      assert.deepStrictEqual(out, ["RESULT=undecidable", "REASON=pm-id-migration-pending"], `${phase}: ${JSON.stringify(out)}`);
    }
  } finally { Object.assign(C, real); }
  assert.deepStrictEqual(P.raw(s).pm_owner_records, { [key]: kept }, JSON.stringify(P.raw(s)));
  assert.deepStrictEqual(detachNotes(s, 11282), [], JSON.stringify(X.notes(s)));
});
caseEnd();
