"use strict";
// Private cases of tests/hooks/feature-3383-cron-jobs-files.js: hooks/lib/cron-jobs/lock.js.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { freshHome, child, start, together, text, json, put, ok, F, L, liveness } = require("./fixture");

const alive = { ownerLiveness: () => "alive" };
const lockFile = () => { freshHome(); return F().lockPath("change"); };

caseBegin("lock basics", "hooks/lib/cron-jobs/lock.js");
test("a lock names its holder, refuses a second taker, and is free after release", async () => {
  const p = lockFile();
  const a = await L().tryAcquire(p, alive);
  assert.equal(a.ok, true, a.reason);
  const held = json(p);
  assert.deepEqual(Object.keys(held).sort(), ["at", "pid", "start_ms", "token", "uptime_ms"]);
  assert.equal(held.pid, process.pid);
  assert.ok(Number.isFinite(held.start_ms) && Number.isFinite(held.uptime_ms) && Number.isFinite(Date.parse(held.at)));
  const b = await L().tryAcquire(p, alive);
  assert.equal(b.ok, false);
  assert.equal(b.holder.pid, process.pid);
  assert.deepEqual(json(p), held);
  await a.release();
  assert.equal(fs.existsSync(p), false);
  const c = await L().tryAcquire(p, alive);
  assert.equal(c.ok, true);
  assert.notEqual(json(p).token, held.token);
  await c.release();
});
for (const says of ["alive", "unknown", "dead"]) {
  test(`an owner judged ${says} is ${says === "dead" ? "replaced" : "left alone"}`, async () => {
    const p = lockFile();
    const a = await L().tryAcquire(p, alive);
    const before = text(p);
    const b = await L().tryAcquire(p, { ownerLiveness: () => says });
    assert.equal(b.ok, says === "dead", says);
    if (says !== "dead") assert.equal(text(p), before);
    await a.release();
    assert.equal(fs.existsSync(p), says === "dead", "a late release never removes the next holder's lock");
  });
}
for (const { name, body } of [{ name: "empty", body: "" }, { name: "cut short", body: "{\"pid\":" }, { name: "null", body: "null" }]) {
  test(`a broken lock is not taken, and the reason names it: ${name}`, async () => {
    const p = put(lockFile(), body);
    const r = await L().tryAcquire(p);
    assert.equal(r.ok, false, name);
    assert.ok(String(r.reason).includes(path.basename(p)), r.reason);
    assert.equal(text(p), body);
  });
}
caseEnd();

caseBegin("lock and processes", "hooks/lib/cron-jobs/lock.js");
test("the lock of a process that ended without release is taken", async () => {
  const p = lockFile();
  const pid = ok(child(`const r = await L().tryAcquire(${JSON.stringify(p)}); if (r.ok) out(process.pid); process.exit(0);`));
  assert.equal(json(p).pid, pid);
  const r = await L().tryAcquire(p);
  assert.equal(r.ok, true, r.reason);
  assert.equal(json(p).pid, process.pid);
});
for (const { name, change, uptimeMs } of [
  { name: "a reused pid", change: (o) => ({ ...o, start_ms: o.start_ms - 60000 }), uptimeMs: undefined },
  { name: "a restarted PC", change: (o) => ({ ...o, uptime_ms: 900000000 }), uptimeMs: 60000 },
]) {
  test(`${name} does not keep a lock alive`, async () => {
    const p = lockFile();
    await L().tryAcquire(p, alive);
    const own = json(p);
    const deps = { ownerLiveness: (o) => liveness(o, { startTimeOf: () => ({ ok: true, ms: own.start_ms }), uptimeMs }) };
    if (uptimeMs === undefined) assert.equal((await L().tryAcquire(p, deps)).ok, false, "the real owner is respected");
    put(p, JSON.stringify(change(own)));
    assert.equal((await L().tryAcquire(p, deps)).ok, true, name);
  });
}
for (const dead of [false, true]) {
  test(`five processes at ${dead ? "a dead owner's" : "a free"} lock: one takes it`, async () => {
    const { dir } = freshHome();
    const p = F().lockPath("change");
    if (dead) ok(child(`await L().tryAcquire(${JSON.stringify(p)}); out(1); process.exit(0);`));
    const got = await together(5, `const r = await L().tryAcquire(${JSON.stringify(p)}); out({ ok: r.ok, pid: process.pid }); mark(); hold();`, dir);
    const won = got.map(ok).filter((r) => r.ok);
    assert.equal(won.length, 1, JSON.stringify(got));
    assert.equal(json(p).pid, won[0].pid);
  });
}
caseEnd();

caseBegin("lock wait", "hooks/lib/cron-jobs/lock.js");
test("acquire gives up after waitMs and leaves the holder's lock", async () => {
  const p = lockFile();
  await L().tryAcquire(p, alive);
  const before = text(p);
  const t0 = Date.now();
  const r = await L().acquire(p, { waitMs: 200, pollMs: 20 }, alive);
  const took = Date.now() - t0;
  assert.equal(r.ok, false);
  assert.ok(took >= 150 && took < 5000, `waited ${took} ms`);
  assert.equal(text(p), before);
  assert.equal((await L().acquire(p, { waitMs: 0, pollMs: 20 }, alive)).ok, false);
});
test("acquire takes a lock that is released while it waits", async () => {
  const { dir } = freshHome();
  const p = F().lockPath("change");
  const ready = path.join(dir, "ready");
  const holder = start(`const r = await L().tryAcquire(${JSON.stringify(p)}); fs.writeFileSync(${JSON.stringify(ready)}, ""); await new Promise((f) => setTimeout(f, 400)); await r.release(); out(r.ok);`);
  for (let i = 0; i < 1000 && !fs.existsSync(ready) && !holder.closed; i++) await new Promise((f) => setTimeout(f, 10));
  const r = await L().acquire(p, { waitMs: 20000, pollMs: 20 }, alive);
  assert.equal(ok(await holder.done), true);
  assert.equal(r.ok, true, r.reason);
  assert.equal(json(p).pid, process.pid);
});
caseEnd();
