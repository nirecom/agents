"use strict";
// Tests: bin/lib/session-handover/run.js, bin/lib/session-handover/downstream.js, bin/lib/session-handover/post.js, hooks/lib/session-handover/ticket.js, hooks/lib/session-handover/settle.js, hooks/lib/session-handover/stop-check.js
// Tags: TL2, scope:issue-specific, issue-3334, session-handover
//
// #3334: wherever a handover fails or a party dies, at most one session can work, and the ticket settles once.
// TL3 gap: a real launch, `claude stop` and restart, and the 360 s wait of the Stop hook.
// Closest-to-action mitigation: the real run / resume / settle and ticket files; only the outside actions are replaced.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { F, world, downstream } = require("./feature-3334-handover-stages/sim.js");

const ticket = F.load("hooks/lib/session-handover/ticket.js");
const stopCheck = F.load("hooks/lib/session-handover/stop-check.js");
const post = F.load("bin/lib/session-handover/post.js");
after(F.cleanup);

const BEFORE = { workflow: ["spawn", "adopt", "nextStep", "stop", "retargetWip"], pm: ["spawn", "stop", "pmInherit", "watchLines"] };
const AFTER = { workflow: ["abortUpstream", "reassignNotes"], pm: ["pmTransfer"] };

caseBegin("handover-stages-success", "bin/lib/session-handover/run.js");
for (const type of ["workflow", "pm"]) {
  test(`${type}: a handover ends with the downstream as the only worker`, async () => {
    const w = world({ type });
    await w.handOver();
    assert.strictEqual(w.status(), "established");
    w.assertOne(w.D);
    assert.ok(!F.isOpen(w.id), "the marker stays");
    assert.ok(w.command.value.ok && (type === "pm" || w.command.value.nextStep === w.ticket.upstream.next_step));
    const order = w.names().filter((n) => ["spawn", "adopt", "stop", "retargetWip", "pmInherit", "abortUpstream", "pmTransfer"].includes(n));
    assert.deepStrictEqual(order, type === "pm" ? ["spawn", "stop", "pmInherit", "pmTransfer"] : ["spawn", "adopt", "stop", "retargetWip", "abortUpstream"]);
    if (type === "pm") assert.ok(w.command.value.lines.includes("WATCH"), "the watch instruction is missing");
  });
}
caseEnd();

caseBegin("handover-stages-interrupted", "hooks/lib/session-handover/settle.js");
for (const type of ["workflow", "pm"]) {
  for (const at of BEFORE[type]) {
    for (const mode of ["fail", "before", "after"]) {
      for (const hook of [true, false]) {
        test(`${type}: ${at} ${mode}, hook ${hook ? "waiting" : "gone"}`, async () => {
          const w = world({ type, hook, fault: { at, mode } });
          await w.handOver();
          assert.ok(w.workers().length <= 1, `two workers: ${w.workers()}`);
          await w.survivors();
          // The watch instruction is no stage: its failure never cancels.
          if (at === "watchLines" && mode === "fail") return w.assertOne(w.D);
          if (w.status() !== "established") assert.strictEqual(w.status(), "cancelled");
          w.assertOne(w.status() === "established" ? w.D : w.U);
          if (mode === "fail") assert.strictEqual(w.status(), "cancelled");
          const settled = F.getTicket(w.id);
          assert.ok(settled.settled_at && (settled.status === "established" || settled.reason), "no settlement is recorded");
          await w.settle("again");
          const again = F.getTicket(w.id);
          assert.deepStrictEqual([again.status, again.reason, again.settled_at], [settled.status, settled.reason, settled.settled_at], "settled twice");
          w.assertOne(settled.status === "established" ? w.D : w.U);
        });
      }
    }
  }
}
test("the settler itself dying at any action leaves a state the next one finishes", async () => {
  for (const at of ["stop", "retargetWip", "resume"]) {
    for (const mode of ["before", "after"]) {
      const w = world({ hook: false, fault: { at: "retargetWip", mode: "after" } });
      await w.handOver();
      w.fault = { at, mode };
      w.clock = F.T0 + 301 * F.SEC;
      await w.settle();
      assert.ok(w.workers().length <= 1, `${at} ${mode}: two workers`);
      w.clock += 61 * F.SEC;
      await w.survivors();
      w.assertOne(w.U);
      assert.ok(!F.isOpen(w.id), `${at} ${mode}: the marker stays`);
    }
  }
});
test("a cancelled handover leaves the failure in the upstream control file", async () => {
  const w = world({ fault: { at: "adopt", mode: "fail" } });
  F.putControl(w.U, { compactions: 6, armed_step: "docs", offered_at: F.iso(F.T0), ready_at: F.iso(F.T0) });
  await w.handOver();
  await w.survivors();
  const c = F.getControl(w.U);
  assert.strictEqual(c.hold_until, 7);
  for (const k of ["armed_step", "offered_at", "ready_at"]) assert.ok(!c[k], `${k} stays: ${c[k]}`);
});
for (const [name, fault, status, upstream, downstreamHas] of [
  ["a failed copy leaves one `failed` in the upstream state", { at: "adopt", mode: "fail" }, "cancelled", ["failed"], []],
  ["an establishment leaves one `established` in the downstream state", null, "established", [], ["established"]],
]) {
  test(`review_tests signal: ${name}`, async () => {
    const w = world({ fault });
    F.putTicket(Object.assign(F.getTicket(w.id), { signal: "review_tests" }));
    F.workflowAt("write_code", { sid: w.U });
    const adopt = w.deps.adopt;
    w.deps.adopt = (...args) => { const r = adopt(...args); if (r.ok) F.workflowAt("write_code", { sid: w.D }); return r; };
    await w.handOver();
    await w.survivors();
    await w.settle("again");
    assert.strictEqual(w.status(), status);
    const records = (sid) => (F.P.exists(sid) ? F.P.raw(sid).events : []).filter((e) => e.kind === "session_handover").map((e) => [e.signal, e.outcome, e.ticket_id]);
    assert.deepStrictEqual(records(w.U), upstream.map((o) => ["review_tests", o, w.id]), "upstream");
    assert.deepStrictEqual(records(w.D), downstreamHas.map((o) => ["review_tests", o, w.id]), "downstream");
  });
}
caseEnd();

caseBegin("handover-stages-after-establishment", "bin/lib/session-handover/post.js");
for (const type of ["workflow", "pm"]) {
  for (const at of AFTER[type]) {
    for (const mode of ["fail", "before", "after"]) {
      test(`${type}: ${at} ${mode} keeps the downstream and never wakes the upstream`, async () => {
        const w = world({ type, fault: { at, mode } });
        await w.handOver();
        assert.strictEqual(w.status(), "established");
        await w.survivors();
        w.assertOne(w.D);
        assert.ok(!w.names().includes("resume"), "the upstream was restarted");
        const copies = w.names().filter((n) => n === "adopt" || n === "pmInherit").length;
        const again = await w.act(() => downstream.resume({ ticketId: w.id, fromSid: w.U, sid: w.D }, w.deps));
        assert.ok(again.ok && (type === "pm" || again.nextStep === w.ticket.upstream.next_step), JSON.stringify(again));
        assert.strictEqual(w.names().filter((n) => n === "adopt" || n === "pmInherit").length, copies, "the rerun copied again");
      });
    }
  }
}
test("only what is left of the last stage runs again", async () => {
  const w = world({ fault: { at: "reassignNotes", mode: "fail" } });
  await w.handOver();
  w.calls.length = 0;
  const r = await w.act(() => post.runPost(w.id, w.deps));
  assert.deepStrictEqual(r.failed, []);
  assert.ok(w.names().includes("reassignNotes") && !w.names().includes("abortUpstream"), w.names().join());
});
caseEnd();

caseBegin("handover-stages-next-step-moved", "bin/lib/session-handover/downstream.js");
test("a command rerun between the copy and the establishment cancels", async () => {
  const w = world({ fault: { at: "retargetWip", mode: "before" } });
  await w.handOver();
  const r = await w.act(() => downstream.resume({ ticketId: w.id, fromSid: w.U, sid: w.D }, w.deps));
  assert.ok(!r.ok);
  assert.strictEqual(w.status(), "cancelled");
});
test("the check refuses a ticket that is not this session's, and writes nothing", async () => {
  const sid = F.nextSid();
  const other = F.nextSid();
  const from = F.nextSid();
  const made = (over, o) => F.putTicket(Object.assign({ upstream: { sid: from }, downstream: { sid } }, over), o);
  const table = [
    ["valid", made({}), {}, true],
    ["expired", made({}, { issuedAt: F.T0 - F.DAY }), {}, false],
    ["cancelled", made({ status: "cancelled" }), {}, false],
    ["another upstream", made({}), { fromSid: other }, false],
    ["another downstream", made({}), { sid: other }, false],
    ["no downstream yet, other 8 digits", made({ downstream: { sid: null, attach_id: "ffffffff" } }), {}, false],
    ["no downstream yet, own 8 digits", made({ downstream: { sid: null, attach_id: sid.slice(0, 8) } }), {}, true],
    ["no such ticket", { ticket_id: F.P.uuid(1) }, {}, false],
    ["not an id", { ticket_id: "../../x" }, {}, false],
  ];
  for (const [name, t, args, ok] of table) {
    const before = ok || t.schema ? fs.readFileSync(F.ticketFile(t.ticket_id), "utf8") : null;
    const r = await downstream.resume(Object.assign({ ticketId: t.ticket_id, fromSid: from, sid, check: true }, args), { now: () => F.T0 });
    assert.strictEqual(r.ok, ok, `${name}: ${JSON.stringify(r)}`);
    if (!ok) assert.ok(r.reason, `${name}: no reason`);
    if (before) assert.strictEqual(fs.readFileSync(F.ticketFile(t.ticket_id), "utf8"), before, `${name}: the check wrote`);
    assert.ok(!F.P.exists(sid), `${name}: the check made a state`);
  }
});
caseEnd();

caseBegin("handover-ticket-file", "hooks/lib/session-handover/ticket.js");
test("an unreadable ticket reads as null", () => {
  const good = F.putTicket();
  assert.strictEqual(ticket.read(good.ticket_id).ticket_id, good.ticket_id);
  for (const [name, body] of [["wrong format", "{"], ["another id inside", JSON.stringify(Object.assign({}, good, { ticket_id: F.P.uuid(2) }))], ["missing field", JSON.stringify({ schema: 1, ticket_id: good.ticket_id })], ["unknown status", JSON.stringify(Object.assign({}, good, { status: "done" }))]]) {
    fs.writeFileSync(F.ticketFile(good.ticket_id), body);
    assert.strictEqual(ticket.read(good.ticket_id), null, name);
  }
  assert.strictEqual(ticket.read("../../x"), null);
});
test("an issued ticket has a marker and its three deadlines; old settled tickets go, open ones stay", () => {
  F.clearTickets();
  const old = F.putTicket({ status: "established", settled_at: F.iso(F.T0 - 31 * F.DAY) }, { open: false });
  const recent = F.putTicket({ status: "cancelled", settled_at: F.iso(F.T0 - 29 * F.DAY) }, { open: false });
  const open = F.putTicket({}, { issuedAt: F.T0 - 40 * F.DAY });
  const t = ticket.issue({ signal: "review_tests", session_type: "workflow", upstream: { sid: F.nextSid(), launch_id: "l", attach_id: "a0a0a0a0", cwd: F.REPO, checkout: F.REPO, next_step: "write_code" }, hook_pid: 1 }, { nowMs: F.T0 });
  assert.match(t.ticket_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(F.isOpen(t.ticket_id));
  const d = F.getTicket(t.ticket_id).deadlines;
  assert.deepStrictEqual([d.ready, d.stopped, d.established].map((x) => (Date.parse(x) - F.T0) / F.SEC), [180, 210, 300]);
  assert.deepStrictEqual(F.ticketIds().sort(), [recent.ticket_id, open.ticket_id, t.ticket_id].sort(), `kept ${old.ticket_id}`);
});
test("a marker without a ticket lives for 10 minutes", () => {
  F.clearTickets();
  const t = F.putTicket();
  const orphan = F.P.uuid(3);
  fs.writeFileSync(F.markerFile(orphan), "");
  const at = fs.statSync(F.markerFile(orphan)).mtimeMs;
  ticket.openIds({ nowMs: at + 9 * F.MIN });
  assert.ok(F.isOpen(orphan));
  assert.deepStrictEqual(ticket.openIds({ nowMs: at + 11 * F.MIN }), [t.ticket_id]);
  assert.ok(!F.isOpen(orphan));
});
caseEnd();

const READY = { stage: "reassigned", stop: { requested_at: F.iso(F.T0), confirmed_at: F.iso(F.T0) }, downstream: { sid: F.P.uuid(4), next_step: "docs" } };

caseBegin("handover-ticket-race", "hooks/lib/session-handover/ticket.js");
test("the establishment is refused until every condition holds", () => {
  for (const [name, over, late] of [["cancelled", { status: "cancelled" }], ["late", {}, true], ["not stopped", { stop: { requested_at: F.iso(F.T0), confirmed_at: null } }], ["not reassigned", { stage: "stopped" }], ["no next step", { downstream: { sid: F.P.uuid(4), next_step: null } }]]) {
    const t = F.putTicket(Object.assign({}, READY, over));
    assert.ok(!ticket.establish(t.ticket_id, { nowMs: F.T0 + (late ? 301 : 1) * F.SEC }).ok, name);
    assert.notStrictEqual(F.getTicket(t.ticket_id).status, "established", name);
  }
  const t = F.putTicket(READY);
  assert.ok(ticket.establish(t.ticket_id, { nowMs: F.T0 + F.SEC }).ok);
  assert.ok(!ticket.cancel(t.ticket_id, { reason: "late", nowMs: F.T0 + 2 * F.SEC }).ok);
  assert.strictEqual(F.getTicket(t.ticket_id).status, "established");
});
test("one of an establishment and a cancellation from two processes passes", async () => {
  const src = JSON.stringify(path.join(F.P.ROOT, "hooks/lib/session-handover/ticket.js"));
  const script = path.join(F.under("race"), "race.js");
  fs.writeFileSync(script, `const t = require(${src}); const [verb, id, at] = process.argv.slice(2); while (Date.now() < Number(at)); const r = verb === "establish" ? t.establish(id, { nowMs: ${F.T0} }) : t.cancel(id, { reason: "race", nowMs: ${F.T0} }); process.stdout.write(r.ok ? "won" : "lost");`);
  const go = (...args) => new Promise((resolve) => { let out = ""; const c = spawn(process.execPath, [script, ...args]); c.stdout.on("data", (d) => { out += d; }); c.on("close", () => resolve(out)); });
  for (let i = 0; i < 5; i++) {
    const { ticket_id: id } = F.putTicket(READY);
    const at = String(Date.now() + 400);
    const r = await Promise.all([go("establish", id, at), go("cancel", id, at)]);
    assert.deepStrictEqual([...r].sort(), ["lost", "won"]);
    assert.strictEqual(F.getTicket(id).status, r[0] === "won" ? "established" : "cancelled");
  }
});
caseEnd();

caseBegin("handover-stop-check", "hooks/lib/session-handover/stop-check.js");
test("the stop counts only when the list and the job record both show it", () => {
  const sid = F.nextSid();
  const attachId = "a1a1a1a1";
  const dead = F.deadPid();
  const verdict = () => stopCheck.checkStopped({ sid, attachId, deadlineAt: Date.now() + 5000 });
  const at = (job, prepare) => { F.dropSessions(); F.putJob(attachId, job, sid); prepare(); return verdict(); };
  assert.strictEqual(at("stopped", () => F.putSession(sid, { pid: dead })).stopped, true, "the entry of an ended process");
  for (const job of ["stopped", "failed", "done"]) assert.strictEqual(at(job, () => F.under("home", ".claude", "sessions")).stopped, true, `an empty list, ${job}`);
  const broken = at("stopped", () => { F.putSession(sid, { pid: dead }); fs.writeFileSync(F.sessionFile("broken"), "{"); });
  assert.ok(broken.stopped === false && broken.reason, "an unreadable entry");
  const unreadable = at("stopped", () => fs.writeFileSync(path.join(F.CFG, "sessions"), "")); // a file where the directory belongs
  assert.ok(unreadable.stopped === false && unreadable.reason, "an unreadable list");
  assert.strictEqual(at("stopped", () => F.putSession(sid)).stopped, false, "a live process");
  assert.strictEqual(at("running", () => F.under("home", ".claude", "sessions")).stopped, false, "a running job");
  F.dropSessions();
});
caseEnd();
