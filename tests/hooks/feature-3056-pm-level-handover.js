"use strict";
// Tests: hooks/lib/pm-handover.js, hooks/pm-session/clear-handover.js, hooks/lib/pm-review-writer.js, hooks/pm-session/writer.js, bin/resume-session-detect, hooks/workflow-state/inheritance/lineage.js, hooks/lib/pm-handover/destinations.js, hooks/lib/pm-handover/transfer.js, hooks/lib/supervisor-state-writer/audit.js, hooks/pm-session/writer-output.js
// Tags: TL2, scope:issue-specific, issue-3056, pm-level, pm-session, pm-review, security, fail-closed, handover, clear-handover, wip-holder, path-normalization
// #3056 p3 Steps 4-5: a PM sid change moves the pending PM destinations (audit dest finding, review request row) to the new sid.
// Assumed contract: transfer(...) -> {wip_holder, pm_destinations:{retargeted, unchanged, failed}, pm_duties, cursor}; counts may be
// numbers or arrays. clear-handover.arm(sid) / maybeRun(input); the transcript line is the real-machine derived-from row
// ({type, v, sessionId, sessions:[{type, id, via:"clear"}]}).
// TL3 gap: a real /clear in Claude Code (the row shape is copied from a real transcript; a later shape change needs a live run).
// Split: the shared world and helpers live in feature-3056-pm-level-handover/world.js (loading it isolates the process), the
// resume / backdated / audit / path cases in feature-3056-pm-level-handover/resume-cases.js.

const { caseBegin, caseEnd } = require("../lib/harness");
const V = require("./feature-3056-pm-level-handover/world");
const RC = require("./feature-3056-pm-level-handover/resume-cases");
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const {
  TMP, X, F, D, WF, P, H, CH, show, count, nextIssue, world, oldPm, handedTo, pending, destOf, snapshot, queueOf, holderOf,
  withWip, assertMoved, runFromCli, pendingFile, derivedFrom, transcript, clearInput, postToolFirst,
} = V;

caseBegin("handover-transfer-retargets-pending", "hooks/lib/pm-handover.js");
test("transfer moves a pending audit destination and an open review request to the new sid", () => world(() => {
  const old = oldPm();
  const p = pending(old);
  const nu = handedTo(old);
  const r = H().transfer({ upstreamSid: old.sid, downstreamSid: nu, cwd: WF.home, mode: "cli" });
  assert.strictEqual(count(r.pm_destinations.retargeted), 2, `two records retargeted: ${show(r)}`);
  assert.strictEqual(count(r.pm_destinations.failed), 0, `nothing failed: ${show(r)}`);
  assertMoved(old, nu, p, "transfer");
}));
caseEnd();

caseBegin("handover-transfer-leaves-other-records", "hooks/lib/pm-handover.js");
test("settled, fallback, user- or PM-decided and other-PM records are never rewritten", () => world(() => {
  const old = oldPm();
  const other = oldPm();
  const settled = pending(old);
  F.settle(settled.aud.sid, settled.aud.run);
  F.addRows(settled.rev.sid, [F.pmRow(1, "OK", old.sid, 77, settled.rev.fp)]);
  const fb = pending(old, X.FP.b);
  F.fallback(fb.aud.sid, fb.aud.run);
  F.addRows(fb.rev.sid, [F.userRow(1, 77, fb.rev.fp)]);
  const foreign = pending(other, X.FP.c);
  const before = [settled, fb, foreign].map(snapshot);
  const nu = handedTo(old);
  const r = H().transfer({ upstreamSid: old.sid, downstreamSid: nu, cwd: WF.home, mode: "cli" });
  assert.strictEqual(count(r.pm_destinations.retargeted), 0, `nothing to retarget: ${show(r)}`);
  assert.deepStrictEqual([settled, fb, foreign].map(snapshot), before, "every record stays byte-equal");
}));
test("a malformed sid, or an upstream outside the downstream's chain, retargets nothing", () => world(() => {
  const old = oldPm();
  const p = pending(old);
  const nu = handedTo(old);
  const stranger = WF.nextSid();
  P.seedState(stranger);
  const before = snapshot(p);
  const transfer = H().transfer;
  assert.strictEqual(typeof transfer, "function", "transfer is exported");
  for (const args of [{ upstreamSid: "../" + old.sid, downstreamSid: nu }, { upstreamSid: old.sid, downstreamSid: "not-a-sid" }, { upstreamSid: old.sid, downstreamSid: stranger }]) {
    let r;
    try { r = transfer(Object.assign({ cwd: WF.home, mode: "cli" }, args)); } catch (e) { r = { threw: e.message }; }
    if (!r.threw) assert.strictEqual(count((r.pm_destinations || {}).retargeted), 0, `${show(args)}: nothing retargeted: ${show(r)}`);
    assert.deepStrictEqual(snapshot(p), before, `${show(args)}: the records stay byte-equal`);
  }
}));
caseEnd();

caseBegin("handover-transfer-idempotent", "hooks/lib/pm-handover.js");
test("a second transfer is a no-op: nothing retargeted, nothing appended, the duties not queued again", () => world(() => {
  const old = oldPm();
  const p = pending(old);
  const nu = handedTo(old);
  const r1 = H().transfer({ upstreamSid: old.sid, downstreamSid: nu, cwd: WF.home, mode: "cli" });
  const once = snapshot(p);
  const q1 = queueOf(nu);
  assert.ok(q1 && Array.isArray(q1.chunks) && q1.chunks.length > 0, `the first cli transfer queues the duties: ${show(r1)}`);
  assert.ok(r1.pm_duties, `the first transfer reports pm_duties: ${show(r1)}`);
  const r = H().transfer({ upstreamSid: old.sid, downstreamSid: nu, cwd: WF.home, mode: "cli" });
  assert.strictEqual(count(r.pm_destinations.retargeted), 0, `second run retargets nothing: ${show(r)}`);
  assert.deepStrictEqual(snapshot(p), once, "no row or finding is appended twice");
  assert.deepStrictEqual(queueOf(nu), q1, "the second transfer re-queued the duties (delivered marker ignored)");
  assert.notDeepStrictEqual(r.pm_duties, r1.pm_duties, `the second pm_duties must report the no-op: ${show(r.pm_duties)}`);
}));
caseEnd();

caseBegin("handover-transfer-deadline-cursor", "hooks/lib/pm-handover.js");
test("a passed deadline returns a cursor; resuming from it retargets every record exactly once", () => world(() => {
  const old = oldPm();
  const ps = Array.from({ length: 4 }, () => pending(old));
  const nu = handedTo(old);
  const base = { upstreamSid: old.sid, downstreamSid: nu, cwd: WF.home, mode: "hook" };
  let r = H().transfer(Object.assign({ deadline: Date.now() - 1 }, base));
  assert.ok(r.cursor !== null && r.cursor !== undefined, `a passed deadline leaves a cursor: ${show(r)}`);
  let total = count(r.pm_destinations.retargeted);
  assert.ok(total < 8, `the first call stops before the end: ${show(r)}`);
  for (let i = 0; i < 20 && r.cursor !== null && r.cursor !== undefined; i++) {
    r = H().transfer(Object.assign({}, base, { cursor: r.cursor, deadline: Date.now() + 60000 }));
    total += count(r.pm_destinations.retargeted);
  }
  assert.strictEqual(r.cursor === undefined ? null : r.cursor, null, "the scan ends");
  assert.strictEqual(total, 8, "every record is retargeted once over the resumed calls");
  for (const p of ps) assert.strictEqual(destOf(p.aud), nu, "each audit destination moved");
}));
caseEnd();

caseBegin("handover-transfer-cursor-resume-hook", "hooks/lib/pm-handover/transfer.js");
RC.cursorResume();
caseEnd();

caseBegin("handover-transfer-wip-injection", "hooks/lib/pm-handover.js");
test("retargetWip not injected gives a skipped wip_holder; injected, it is called with both sids", () => world(() => {
  const old = oldPm();
  const nu = handedTo(old);
  const r = H().transfer({ upstreamSid: old.sid, downstreamSid: nu, cwd: WF.home, mode: "cli" });
  assert.match(show(r.wip_holder), /skipped/, `no retargetWip -> skipped: ${show(r)}`);
  const calls = [];
  const r2 = H().transfer({ upstreamSid: old.sid, downstreamSid: nu, cwd: WF.home, mode: "cli", retargetWip: (a) => { calls.push(a); return { retargeted: [], unchanged: [], failed: [] }; } });
  assert.strictEqual(calls.length, 1, `retargetWip called once: ${show(r2)}`);
  assert.strictEqual(calls[0].downstreamSid, nu);
  assert.strictEqual(calls[0].upstreamSid, old.sid);
}));
caseEnd();

caseBegin("handover-transfer-posix-paths", "hooks/lib/pm-handover/transfer.js");
RC.posixPaths();
caseEnd();

caseBegin("handover-audit-retarget-guard", "hooks/lib/supervisor-state-writer/audit.js");
RC.auditRetarget();
caseEnd();

caseBegin("handover-route-typed-resume", "hooks/pm-session/writer.js");
test("typed /resume-session --from: the hook inherit moves both pending records and the WIP holder", () => world(() => {
  const old = oldPm();
  const p = pending(old);
  const nu = WF.nextSid();
  P.seedState(nu);
  return withWip(old, nu, () => {
    assert.strictEqual(holderOf(old.n), old.sid, "fixture: the old sid holds the WIP before the hand-over");
    D.ok(D.run(nu, "resume-session", `--from ${old.sid}`));
    assertMoved(old, nu, p, "typed hook");
    assert.strictEqual(holderOf(old.n), nu, "typed hook: the WIP holder moved to the new sid");
  });
}));
caseEnd();

caseBegin("handover-route-typed-backdated", "hooks/pm-session/writer-output.js");
RC.backdated("typed");
caseEnd();

caseBegin("handover-route-run-from", "bin/resume-session-detect");
test("runFrom: the CLI moves both pending records and the WIP holder, and reports pm_destinations beside wip_holder", () => world(() => {
  const old = oldPm();
  const p = pending(old);
  const nu = handedTo(old);
  return withWip(old, nu, () => runFromCase(old, p, nu));
}));
function runFromCase(old, p, nu) {
  const { r, view } = runFromCli(nu, old.sid);
  assert.ok(view && view.pm_destinations, `the view carries pm_destinations: ${r.stdout} ${r.stderr}`);
  assert.ok(view.wip_holder !== undefined, "the view keeps wip_holder");
  assert.strictEqual(count(view.pm_destinations.retargeted), 2, show(view.pm_destinations));
  assertMoved(old, nu, p, "runFrom");
  assert.strictEqual(holderOf(old.n), nu, `runFrom: the WIP holder moved to the new sid: ${show(view.wip_holder)}`);
}
caseEnd();

caseBegin("handover-route-backdated", "hooks/lib/pm-handover/destinations.js");
RC.backdated("runFrom");
RC.backdated("clear");
caseEnd();

const LIN = () => X.mod("hooks/workflow-state/inheritance/lineage.js");
// readOrigin(lines, self) -> readClearOrigin over a transcript holding exactly these raw lines.
function readOrigin(lines, self) {
  const p = path.join(TMP, `lin-${nextIssue()}.jsonl`);
  fs.writeFileSync(p, lines.join("\n") + "\n");
  return LIN().readClearOrigin(p, self);
}
const REAL_NEW = "ca6256f4-f04e-470f-9ab6-350520a50685";
const REAL_OLD = "e5e2ab66-422c-49d4-8624-be042f35a35f";

caseBegin("handover-clear-origin-real-row", "hooks/workflow-state/inheritance/lineage.js");
test("readClearOrigin reads the origin from the real-machine derived-from row (sessions[].id)", () => {
  const real = '{"type":"derived-from","v":1,"sessionId":"ca6256f4-f04e-470f-9ab6-350520a50685","sessions":[{"type":"claude_code_session","id":"e5e2ab66-422c-49d4-8624-be042f35a35f","via":"clear"}]}';
  assert.deepStrictEqual(readOrigin([real], REAL_NEW), { origin: REAL_OLD, readable: true });
});
caseEnd();

caseBegin("handover-clear-origin-rejects", "hooks/workflow-state/inheritance/lineage.js");
test("readClearOrigin gives origin null for a non-clear via, a path-like id, or the session's own id", () => {
  const rows = [
    { name: "via other than clear", row: derivedFrom(REAL_NEW, REAL_OLD, "fork") },
    { name: "path-like id", row: derivedFrom(REAL_NEW, "../x") },
    { name: "id equal to the own session id", row: derivedFrom(REAL_NEW, REAL_NEW) },
  ];
  for (const r of rows) {
    assert.deepStrictEqual(readOrigin([JSON.stringify(r.row)], REAL_NEW), { origin: null, readable: true }, r.name);
  }
});
caseEnd();

caseBegin("handover-route-clear", "hooks/pm-session/clear-handover.js");
test("/clear: arm, then the first event inherits the PM and moves both pending records and the WIP holder", async () => world(async () => {
  const old = oldPm();
  const p = pending(old);
  const nu = WF.nextSid();
  P.seedState(nu);
  await withWip(old, nu, async () => {
    CH().arm(nu);
    assert.ok(fs.existsSync(pendingFile(nu)), "arm writes the pending marker");
    await CH().maybeRun(clearInput(nu, transcript(nu, old.sid)));
    assert.strictEqual((P.readPm(nu) || {}).id, old.id, `the new sid holds the PM: ${show(P.readPm(nu))}`);
    assert.strictEqual((P.readPm(old.sid) || {}).successor_session_id, nu, "the old sid records its successor");
    assert.ok(!fs.existsSync(pendingFile(nu)), "the pending marker is cleared");
    assertMoved(old, nu, p, "/clear");
    assert.strictEqual(holderOf(old.n), nu, "/clear: the WIP holder moved to the new sid");
  });
}));
// p3 S1-5: arm writes the clear epoch {id, at} once; a later arm or a run never rewrites it.
test("/clear: arm writes the clear epoch pm-clear-epoch.json {id, at} once, and nothing rewrites it", async () => world(async () => {
  const old = oldPm();
  const nu = WF.nextSid();
  P.seedState(nu);
  const f = path.join(path.dirname(pendingFile(nu)), "pm-clear-epoch.json");
  CH().arm(nu);
  assert.ok(fs.existsSync(f), "arm writes pm-clear-epoch.json");
  const before = fs.readFileSync(f, "utf8");
  const ep = JSON.parse(before);
  assert.ok(typeof ep.id === "string" && ep.id && !Number.isNaN(Date.parse(ep.at)), `epoch {id, at}: ${before}`);
  CH().arm(nu);
  await CH().maybeRun(clearInput(nu, transcript(nu, old.sid)));
  assert.strictEqual(fs.readFileSync(f, "utf8"), before, "the clear epoch is never rewritten");
}));
// p3 S1-6: the /clear entry is UPS only. A PostToolUse first event (conv-lang-reinject.js) leaves the marker pending and
// inherits nothing; the next prompt (UPS) inherits and moves both pending records.
test("/clear: a PostToolUse first event inherits nothing; the next UPS prompt inherits and moves both pending records", async () => world(async () => {
  const old = oldPm();
  const p = pending(old);
  const nu = WF.nextSid();
  P.seedState(nu);
  const { r } = postToolFirst(nu, old.sid);
  assert.strictEqual(r.status, 0, String(r.stderr).slice(0, 400));
  assert.strictEqual(P.readPm(nu), undefined, `PostToolUse must not inherit (S1-6): ${show(P.readPm(nu))}`);
  assert.ok(fs.existsSync(pendingFile(nu)), "PostToolUse: the pending marker stays for the next UPS");
  await CH().maybeRun(clearInput(nu, transcript(nu, old.sid)));
  assert.strictEqual((P.readPm(nu) || {}).id, old.id, `UPS: the new sid holds the PM: ${show(P.readPm(nu))}`);
  assert.ok(!fs.existsSync(pendingFile(nu)), "UPS: the pending marker is cleared");
  assertMoved(old, nu, p, "/clear via the UPS after a PostToolUse");
}));
// The old PM's unread pml2_notices come over with the UPS inherit and go out in that prompt's output, not on PostToolUse.
const CLEAR_NOTICE = { id: "pml2-lost:pm-clrzzzzzzz:2026-11-01T00:00:09.000Z", at: "2026-11-01T00:00:09.000Z", kind: "lost", repos: ["o/clr2"], all: false, by_id: "pm-clrzzzzzzz", by_name: "PM-clr" };
test("/clear: the UPS inherit reports the old PM's unread pml2_notices (PostToolUse does not) and marks them seen on the new sid", async () => world(async () => {
  const old = oldPm();
  D.patchPm(old.sid, { pml2_notices: [CLEAR_NOTICE] });
  const nu = WF.nextSid();
  P.seedState(nu);
  const first = postToolFirst(nu, old.sid);
  assert.strictEqual(first.r.status, 0, String(first.r.stderr).slice(0, 400));
  assert.ok(!first.ctx.includes("o/clr2"), `PostToolUse reports no carried notice (it inherits nothing): ${first.ctx.slice(0, 400)}`);
  const out = await CH().maybeRun(clearInput(nu, transcript(nu, old.sid)));
  const ctx = show(out === undefined ? null : out);
  assert.strictEqual((P.readPm(nu) || {}).id, old.id, `the new sid holds the PM: ${show(P.readPm(nu))}`);
  assert.ok(ctx.includes("o/clr2") && ctx.includes("PM-clr"), `the UPS output reports the carried notice: ${ctx.slice(0, 600)}`);
  const pm = P.readPm(nu) || {};
  assert.ok((pm.seen_notifications || []).includes(CLEAR_NOTICE.id), `the new sid remembers the notice as seen: ${show(pm)}`);
  assert.strictEqual(pm.pml2_notices, undefined, `the reported notice is no longer unread: ${show(pm.pml2_notices)}`);
}));
caseEnd();

caseBegin("handover-clear-stop-conditions", "hooks/pm-session/clear-handover.js");
test("/clear stops (pending cleared, no inherit) when the old sid has a successor, the new sid is a PM, or the old sid is no PM", async () => world(async () => {
  const rows = [
    { name: "old sid already handed over", make: () => { const o = oldPm(); D.patchPm(o.sid, { successor_session_id: WF.nextSid() }); const nu = WF.nextSid(); P.seedState(nu); return { o, nu, keepPm: null }; } },
    { name: "new sid already a PM", make: () => { const o = oldPm(); const nu = WF.nextSid(); const id = WF.seedNamed(nu, "PM-other", { issues: [nextIssue()] }); return { o, nu, keepPm: id }; } },
    { name: "old sid is no PM", make: () => { const o = { sid: WF.nextSid() }; P.seedState(o.sid); const nu = WF.nextSid(); P.seedState(nu); return { o, nu, keepPm: null }; } },
  ];
  for (const row of rows) {
    const { o, nu, keepPm } = row.make();
    const oldPmBefore = show(P.readPm(o.sid));
    CH().arm(nu);
    await CH().maybeRun(clearInput(nu, transcript(nu, o.sid)));
    assert.ok(!fs.existsSync(pendingFile(nu)), `${row.name}: the pending marker is cleared`);
    assert.strictEqual(((P.readPm(nu) || {}).id) || null, keepPm, `${row.name}: no PM is inherited`);
    assert.strictEqual(show(P.readPm(o.sid)), oldPmBefore, `${row.name}: the old PM record is untouched`);
  }
}));
test("an unreadable lineage keeps the marker pending over repeated events, then inherits once it reads", async () => world(async () => {
  const old = oldPm();
  const nu = WF.nextSid();
  P.seedState(nu);
  CH().arm(nu);
  const outs = [];
  for (let i = 0; i < 3; i++) {
    outs.push(await CH().maybeRun(clearInput(nu, i === 0 ? path.join(TMP, "absent.jsonl") : transcript(nu, null))));
    assert.ok(fs.existsSync(pendingFile(nu)), `event ${i + 1}: still pending`);
    assert.strictEqual(P.readPm(nu), undefined, `event ${i + 1}: no PM yet`);
  }
  // The exit note (type /resume-session --from) comes once, at the first unreadable event, not on every retry.
  const notes = outs.map((o) => (show(o === undefined ? null : o).match(/resume-session --from/g) || []).length);
  assert.deepStrictEqual(notes, [1, 0, 0], `the exit note once, at the first unreadable event: ${show(outs)}`);
  await CH().maybeRun(clearInput(nu, transcript(nu, old.sid)));
  assert.strictEqual((P.readPm(nu) || {}).id, old.id, "the readable lineage inherits");
}));
caseEnd();
