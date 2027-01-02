"use strict";
// Tests: bin/lib/cron-jobs/decide.js, hooks/lib/cron-jobs/target-repo.js
// Tags: TL2, cron-jobs, repo-primary-host, pm-session, scope:issue-specific
//
// TL3 gap (what this test does NOT catch):
// - the decision on a PC whose shared record is on a real forge
// - the PM files a live PM session writes (the entries are built by hand)
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: installer.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { caseBegin, caseEnd } = require("../lib/harness");
const X = require("./feature-3383-decide/fixture");
const { D, READ, ME, OTHER, NOW, PM1, PM2, pc, host, entry, active, pml2, pml2All, lastOf, decide } = X;

after(X.cleanup);
const json = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const BROKEN_ID = "{\"v\":1,";
const OFF = "RUN_QCD_KPI=off\nRUN_AUDIT_TEST_DEBT=off";
const MARK = { v: 1, at: "2026-01-09T00:00:00.000Z" };

caseBegin("key gate", "bin/lib/cron-jobs/decide.js");
const total = (n) => ({ ok: true, total_seconds: n, files: 1, missing: 0, reason: "ok" });
const QCD = "RUN_QCD_KPI";
const DEBT = "RUN_AUDIT_TEST_DEBT";
const elsewhere = active(entry(3, { repo: "owner/other", ...pml2("owner/other") }));
for (const { name, key, value, pms = [], sum = total(0), on, off = false, says } of [
  { name: "QCD off", key: QCD, value: "off", pms: [PM2], on: false, off: true },
  { name: "QCD on without a PML2", key: QCD, value: "on", on: true },
  { name: "QCD unset, a PML2 here", key: QCD, pms: [PM2], on: true },
  { name: "QCD auto, a PML2 here", key: QCD, value: "auto", pms: [PM2], on: true },
  { name: "QCD auto, a PML1 only", key: QCD, value: "auto", pms: [PM1], on: false, says: true },
  { name: "QCD auto, the PML2 of another repo", key: QCD, value: "auto", pms: [elsewhere], on: false },
  { name: "QCD auto, a PML2 of every repo", key: QCD, value: "auto", pms: [active(entry(4, pml2All()))], on: true },
  { name: "QCD unknown value reads as auto", key: QCD, value: "maybe", pms: [PM2], on: true, says: true },
  { name: "QCD unknown value without a PML2", key: QCD, value: "maybe", on: false, says: true },
  { name: "debt off over the limit", key: DEBT, value: "off", sum: total(9999), on: false, off: true },
  { name: "debt on under the limit", key: DEBT, value: "on", on: true },
  { name: "debt auto at 60 minutes", key: DEBT, value: "auto", sum: total(3600), on: false, says: true },
  { name: "debt auto one second over", key: DEBT, value: "auto", sum: total(3601), on: true },
  { name: "debt unset one second over", key: DEBT, sum: total(3601), on: true },
  { name: "debt auto, the ledger cannot be read", key: DEBT, value: "auto", sum: { ok: false, total_seconds: 9999, files: 0, missing: 0, reason: "missing" }, on: false, says: true },
  { name: "debt unknown value reads as auto", key: DEBT, value: "0 3 * * *", sum: total(3601), on: true, says: true },
]) {
  test(`keyGate: ${name}`, async () => {
    pc({ keys: value === undefined ? "" : `${key}=${value}` });
    let asked = 0;
    const got = await D().keyGate(key, { pms, repoNames: ["owner/repo"] }, { durationTotal: () => { asked++; return sum; } });
    assert.deepEqual([got.on, got.off], [on, off], name);
    if (says) assert.match(String(got.reason || ""), /\S/, name);
    if (value === "on" || value === "off" || key === QCD) assert.equal(asked, 0, "the ledger is not read");
  });
}
test("keyGate: the real total of a PC without a ledger keeps the job off, with a reason", async () => {
  pc();
  const got = await D().keyGate(DEBT, { pms: [], repoNames: ["owner/repo"] });
  assert.deepEqual([got.on, got.off], [false, false]);
  assert.match(String(got.reason || ""), /\S/);
});
caseEnd();

const check = (got, want, h, name) => {
  assert.equal(got.action, want.action, `${name}: ${got.reason}`);
  if (want.why) assert.match(got.reason, want.why, name);
  assert.equal(h.writes.length, want.writes || 0, `${name}: writes to the shared record`);
};

caseBegin("host by the shared record", "bin/lib/cron-jobs/decide.js");
for (const { name, read, pms, unknown, last, ...want } of [
  { name: "this PC", read: "own", action: "run", why: /^record:/ },
  { name: "this PC without a PM", read: "own", pms: [], action: "run" },
  { name: "another PC", read: "other", pms: [PM2], action: "release", why: /^record:/ },
  { name: "empty with a PM", read: "empty", pms: [PM1], action: "run", writes: 1 },
  { name: "empty without a PM", read: "empty", action: "release" },
  { name: "no origin with a PM", read: "noOrigin", pms: [PM1], action: "run" },
  { name: "no origin without a PM", read: "noOrigin", action: "release" },
  { name: "unreadable, last time this PC", read: "unreadable", last: "own", action: "run", why: /^record:/ },
  { name: "unreadable, last time another PC", read: "unreadable", last: "other", pms: [PM1], action: "skip", why: /^record:/ },
  { name: "unreadable, no last time", read: "unreadable", pms: [PM1], action: "skip", why: /^record:/ },
  { name: "unreadable, last time empty with a PM", read: "unreadable", last: "empty", pms: [PM1], action: "run" },
  { name: "unreadable, last time empty without a PM", read: "unreadable", last: "empty", action: "skip" },
  { name: "empty with an unknown PM only", read: "empty", unknown: ["x"], action: "hold", why: /^pm:/ },
  { name: "no origin with an unknown PM only", read: "noOrigin", unknown: ["x"], action: "hold", why: /^pm:/ },
  { name: "empty with a known and an unknown PM", read: "empty", pms: [PM1], unknown: ["x"], action: "run", writes: 1 },
  { name: "this PC with an unknown PM", read: "own", unknown: ["x"], action: "run" },
  { name: "another PC with an unknown PM", read: "other", unknown: ["x"], action: "release" },
]) {
  for (const write of [true, false]) {
    test(`decideHost (${write ? "may write" : "read only"}): ${name}`, async () => {
      const at = pc({ last: last && lastOf(READ[last]) });
      const h = host({ read: READ[read], pms, unknown });
      check(await decide(at, h, write), { ...want, writes: write ? want.writes : 0 }, h, name);
    });
  }
}
for (const [level, pm] of [["pml1", PM1], ["pml2", PM2]]) {
  test(`the record a ${level} PC writes names the PC, the PM and nothing else`, async () => {
    const at = pc();
    const h = host({ pms: [pm] });
    const got = await decide(at, h);
    assert.deepEqual(h.writes[0].record, { v: 1, pc: ME, pm: { id: pm.id, level }, at: NOW.toISOString() });
    assert.equal(h.writes[0].expectedOid, READ.empty.oid);
    assert.equal(h.writes[0].repoDir, at.repo);
    assert.equal(got.record.pc, ME);
  });
}
test("a PC without an identifier makes one and writes that one", async () => {
  const at = pc({ id: null });
  const h = host({ pms: [PM1] });
  assert.equal((await decide(at, h)).action, "run");
  assert.equal(h.writes[0].record.pc, json(at.identifier).id);
});
test("the last answer that could be read decides while the origin is away", async () => {
  const at = pc();
  const away = () => decide(at, host({ read: READ.unreadable, pms: [PM1] }));
  assert.equal((await decide(at, host({ read: READ.own, pms: [PM1] }))).action, "run");
  assert.equal((await away()).action, "run");
  assert.equal((await decide(at, host({ read: READ.other, pms: [PM1] }))).action, "release");
  assert.equal((await away()).action, "skip");
  const saved = json(at.lastRead);
  assert.deepEqual([saved.v, saved.repo, saved.state, saved.record.pc], [1, "owner/repo", "record", OTHER], "an unreadable origin does not replace it");
});
caseEnd();

caseBegin("host after a push", "bin/lib/cron-jobs/decide.js");
for (const { name, wrote, ...want } of [
  { name: "another PC won", wrote: { pushed: false, reread: READ.other }, action: "release", why: /^record:/ },
  { name: "this PC's other process won", wrote: { pushed: false, reread: READ.own }, action: "run" },
  { name: "still empty, the origin refuses the ref", wrote: { pushed: false, reread: READ.empty }, action: "run" },
  { name: "cannot be read back", wrote: { pushed: false, reread: READ.unreadable }, action: "run" },
  { name: "accepted, but another PC is written", wrote: { pushed: true, reread: READ.other }, action: "release", why: /^record:/ },
]) {
  test(`after a push: ${name}`, async () => {
    const h = host({ pms: [PM1], wrote });
    check(await decide(pc(), h), { ...want, writes: 1 }, h, name);
  });
}
test("a refused ref is tried again at the next start, and the reason tells of it", async () => {
  const at = pc();
  const refusing = () => host({ pms: [PM1], wrote: { pushed: false, reread: READ.empty } });
  const first = await decide(at, refusing());
  const taken = await decide(at, host({ pms: [PM1] }));
  assert.match(first.reason, /\S/);
  assert.notEqual(first.reason, taken.reason, "two PCs may both run; the log must show it");
  const again = refusing();
  await decide(at, again);
  assert.equal(again.writes.length, 1);
});
caseEnd();

caseBegin("host and the keys", "bin/lib/cron-jobs/decide.js");
for (const { name, id, last, ...h } of [
  { name: "this PC", read: READ.own },
  { name: "another PC", read: READ.other },
  { name: "empty with a PM", pms: [PM1] },
  { name: "empty without a PM" },
  { name: "held for an unknown PM", unknown: ["x"] },
  { name: "no origin with a PM", read: READ.noOrigin, pms: [PM1] },
  { name: "unreadable without a last read", read: READ.unreadable },
  { name: "unreadable, last time this PC", read: READ.unreadable, last: lastOf(READ.own) },
  { name: "a broken identifier", read: READ.own, id: BROKEN_ID },
]) {
  test(`both keys off release the timer: ${name}`, async () => {
    const at = pc({ keys: OFF, last, ...(id ? { id } : {}) });
    const fake = host(h);
    const got = await decide(at, fake);
    assert.equal(got.action, "release", name);
    assert.match(got.reason, /^key:/, name);
    assert.ok(fake.writes.every((w) => w.record !== null), "the keys never clear the shared record");
  });
}
for (const { name, keys, read, action, why } of [
  { name: "only the QCD key off", keys: "RUN_QCD_KPI=off", read: READ.own, action: "run" },
  { name: "only the debt key off", keys: "RUN_AUDIT_TEST_DEBT=off", read: READ.own, action: "run" },
  { name: "one off and one unknown", keys: "RUN_QCD_KPI=maybe\nRUN_AUDIT_TEST_DEBT=off", read: READ.own, action: "run" },
  { name: "auto that runs nothing now", keys: "RUN_QCD_KPI=auto\nRUN_AUDIT_TEST_DEBT=auto", read: READ.own, action: "run" },
  { name: "both on, another PC", keys: "RUN_QCD_KPI=on\nRUN_AUDIT_TEST_DEBT=on", read: READ.other, action: "release", why: /^record:/ },
]) {
  test(`the keys leave the decision alone: ${name}`, async () => {
    const got = await decide(pc({ keys }), host({ read }));
    assert.equal(got.action, action, name);
    if (why) assert.match(got.reason, why);
  });
}
caseEnd();

caseBegin("host by this PC's own files", "bin/lib/cron-jobs/decide.js");
for (const { name, mark } of [{ name: "a mark", mark: MARK }, { name: "a mark that cannot be read", mark: "{" }]) {
  test(`uninstalled releases without asking the origin: ${name}`, async () => {
    const h = host({ read: READ.own, pms: [PM1] });
    const got = await decide(pc({ mark }), h);
    assert.equal(got.action, "release", name);
    assert.match(got.reason, /^uninstalled:/, name);
    assert.deepEqual([h.reads, h.writes.length], [0, 0], name);
  });
}
for (const read of ["own", "other", "empty", "unreadable"]) {
  test(`a broken identifier changes neither the timer nor the record: ${read}`, async () => {
    const at = pc({ id: BROKEN_ID, last: lastOf(READ.own) });
    const h = host({ read: READ[read], pms: [PM1] });
    const got = await decide(at, h);
    assert.equal(got.action, "skip", read);
    assert.match(got.reason, /^identifier:/, read);
    assert.equal(h.writes.length, 0);
    assert.equal(fs.readFileSync(at.identifier, "utf8"), BROKEN_ID);
  });
}
caseEnd();

require("./feature-3383-decide/target-repo-cases");
