"use strict";
// Tests: hooks/lib/cron-jobs/files.js, hooks/lib/cron-jobs/lock.js
// Tags: TL2, cron-jobs, lock, fs, scope:issue-specific
//
// TL3 gap (what this test does NOT catch):
// - a real reboot or power loss between two writes
// - a home on a file system without hard links (a refused link is simulated)
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: installer.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");
const { cleanup, freshHome, child, together, gitInit, text, json, put, ok, F } = require("./feature-3383-cron-jobs-files/fixture");

after(cleanup);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OLD = "2026-01-10T08:00:00.000Z";
const MID = "2026-01-10T09:00:00.000Z";
const NEW = "2026-01-10T10:00:00.000Z";

caseBegin("places", "hooks/lib/cron-jobs/files.js");
test("the PC's files live in the home, the marker and the log in the log directory", () => {
  const { home, state } = freshHome();
  const dir = path.join(home, ".agents", "cron-jobs");
  const f = F();
  assert.equal(f.cronJobsDir(), dir, "AGENTS_STATE_DIR does not move the PC's identity");
  assert.equal(f.identifierPath(), path.join(dir, "pc-identifier.json"));
  assert.equal(f.lastReadPath(), path.join(dir, "last-read.json"));
  assert.equal(f.uninstalledPath(), path.join(dir, "uninstalled.json"));
  assert.equal(f.requestsDir(), path.join(dir, "requests"));
  for (const n of ["change", "runner", "measure"]) assert.equal(f.lockPath(n), path.join(dir, `${n}.lock`));
  assert.equal(f.markerPath(), path.join(state, "logs", "cron-jobs-install.json"));
  assert.equal(f.legacyMarkerPath(), path.join(state, "logs", "nightly-install.json"));
  assert.equal(f.logPath(), path.join(state, "logs", "cron-jobs.jsonl"));
  assert.equal(f.legacyLogPath(), path.join(state, "logs", "nightly-jobs.jsonl"));
});
caseEnd();

caseBegin("identifier creation", "hooks/lib/cron-jobs/files.js");
test("six processes creating the identifier at once agree on one", async () => {
  const { dir } = freshHome();
  const got = await together(6, "out(F().pcIdentifier({ create: true })); mark();", dir);
  const ids = got.map((r) => ok(r).id);
  assert.match(ids[0], UUID);
  assert.deepEqual([...new Set(ids)], [ids[0]]);
  const saved = json(F().identifierPath());
  assert.deepEqual([saved.v, saved.id], [1, ids[0]]);
  assert.ok(Number.isFinite(Date.parse(saved.created_at)));
  assert.deepEqual(Object.keys(saved).sort(), ["created_at", "id", "v"]);
  assert.deepEqual(fs.readdirSync(F().cronJobsDir()), ["pc-identifier.json"], "no temporary file stays");
});
test("another home gets another identifier, and a second call the same one", () => {
  freshHome();
  const a = F().pcIdentifier({ create: true }).id;
  assert.equal(F().pcIdentifier({ create: true }).id, a);
  assert.equal(F().pcIdentifier({ create: false }).id, a);
  freshHome();
  assert.notEqual(F().pcIdentifier({ create: true }).id, a);
});
test("without create nothing is written", () => {
  const { home } = freshHome();
  assert.equal(F().pcIdentifier({ create: false }).id, null);
  assert.equal(fs.existsSync(path.join(home, ".agents", "cron-jobs", "pc-identifier.json")), false);
});
caseEnd();

caseBegin("identifier that cannot be read", "hooks/lib/cron-jobs/files.js");
for (const { name, body } of [
  { name: "empty", body: "" },
  { name: "cut short", body: "{\"v\":1,\"id\"" },
  { name: "null", body: "null" },
  { name: "a newer v", body: JSON.stringify({ v: 2, id: "11111111-2222-4333-8444-555555555555", created_at: OLD }) },
  { name: "no id", body: JSON.stringify({ v: 1, created_at: OLD }) },
  { name: "an id that is no UUID", body: JSON.stringify({ v: 1, id: "my-laptop", created_at: OLD }) },
]) {
  test(`a broken identifier is reported and never remade: ${name}`, () => {
    freshHome();
    const p = put(F().identifierPath(), body);
    const got = F().pcIdentifier({ create: true });
    assert.equal(got.id, null, name);
    assert.match(String(got.reason || ""), /\S/, name);
    assert.equal(text(p), body, name);
  });
}
caseEnd();

caseBegin("publish a new file", "hooks/lib/cron-jobs/files.js");
test("the second publisher reads the first one's value", () => {
  const { dir } = freshHome();
  const p = path.join(dir, "pub", "x.json");
  fs.mkdirSync(path.dirname(p));
  assert.deepEqual(F().publishNew(p, { v: 1, n: 1 }), { created: true, value: { v: 1, n: 1 } });
  assert.deepEqual(F().publishNew(p, { v: 1, n: 2 }), { created: false, value: { v: 1, n: 1 } });
  assert.deepEqual(json(p), { v: 1, n: 1 });
  assert.deepEqual(fs.readdirSync(path.dirname(p)), ["x.json"]);
});
test("stopped before the link: no file, and the next start creates it", () => {
  freshHome();
  const r = child("fs.linkSync = () => process.exit(41); F().pcIdentifier({ create: true });");
  assert.equal(r.status, 41, r.stderr);
  assert.equal(fs.existsSync(F().identifierPath()), false);
  assert.match(F().pcIdentifier({ create: true }).id, UUID);
});
test("stopped after the link: the file is whole and stays the identity", () => {
  freshHome();
  const r = child("const link = fs.linkSync; fs.linkSync = (a, b) => { link(a, b); process.exit(42); }; F().pcIdentifier({ create: true });");
  assert.equal(r.status, 42, r.stderr);
  const saved = json(F().identifierPath());
  assert.match(saved.id, UUID);
  assert.equal(F().pcIdentifier({ create: true }).id, saved.id);
});
test("a file system without hard links reads as unreadable", () => {
  freshHome();
  const got = ok(child("fs.linkSync = () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); }; out(F().pcIdentifier({ create: true }));"));
  assert.equal(got.id, null);
  assert.match(String(got.reason || ""), /\S/);
  assert.equal(fs.existsSync(F().identifierPath()), false);
});
caseEnd();

caseBegin("last read", "hooks/lib/cron-jobs/files.js");
const LAST = { v: 1, repo: "owner/repo", state: "empty", record: null, read_at: OLD };
test("the last read comes back as written", () => {
  freshHome();
  F().writeLastRead(LAST);
  assert.deepEqual(json(F().lastReadPath()), LAST);
  assert.equal(F().readLastRead().state, "empty");
  assert.equal(F().readLastRead().repo, "owner/repo");
});
for (const { name, body } of [{ name: "absent", body: null }, { name: "cut short", body: "{\"v\":1" }, { name: "a newer v", body: JSON.stringify({ ...LAST, v: 2 }) }]) {
  test(`no previous result, and it may be written over: ${name}`, () => {
    freshHome();
    if (body !== null) put(F().lastReadPath(), body);
    const got = F().readLastRead();
    assert.ok(!got || !got.state, name);
    F().writeLastRead(LAST);
    assert.equal(F().readLastRead().state, "empty", name);
  });
}
test("stopped before the rename: the old last read is whole", () => {
  freshHome();
  F().writeLastRead(LAST);
  const r = child(`fs.renameSync = () => process.exit(43); F().writeLastRead({ v: 1, repo: "owner/other", state: null, record: null, read_at: ${JSON.stringify(NEW)} });`);
  assert.equal(r.status, 43, r.stderr);
  assert.deepEqual(json(F().lastReadPath()), LAST);
});
caseEnd();

caseBegin("uninstalled mark", "hooks/lib/cron-jobs/files.js");
test("absent, written and broken marks", () => {
  freshHome();
  assert.equal(F().readUninstalled().present, false);
  F().writeUninstalled({ at: OLD });
  assert.deepEqual(json(F().uninstalledPath()), { v: 1, at: OLD });
  assert.deepEqual(F().readUninstalled(), { present: true, at: OLD, readable: true });
  for (const body of ["", "{", JSON.stringify({ v: 2, at: OLD })]) {
    put(F().uninstalledPath(), body);
    const got = F().readUninstalled();
    assert.deepEqual([got.present, got.readable], [true, false], JSON.stringify(body));
  }
});
for (const { name, body, lifted } of [
  { name: "older than the base", body: JSON.stringify({ v: 1, at: OLD }), lifted: true },
  { name: "newer than the base", body: JSON.stringify({ v: 1, at: NEW }), lifted: false },
  { name: "broken", body: "{", lifted: true },
]) {
  test(`lifting a mark ${name}`, () => {
    freshHome();
    const p = put(F().uninstalledPath(), body);
    assert.equal(F().liftUninstalled({ before: MID }).lifted, lifted, name);
    assert.equal(F().readUninstalled().present, !lifted, name);
    if (!lifted) assert.equal(F().readUninstalled().at, NEW);
    assert.deepEqual(fs.readdirSync(path.dirname(p)), lifted ? [] : ["uninstalled.json"], "no renamed copy stays");
  });
}
test("lifting with no mark changes nothing", () => {
  freshHome();
  assert.equal(F().liftUninstalled({ before: MID }).lifted, false);
  assert.equal(F().readUninstalled().present, false);
});
for (const moment of ["before", "after"]) {
  test(`a mark uninstall writes just ${moment} the rename survives the lift`, () => {
    freshHome();
    F().writeUninstalled({ at: OLD });
    const got = ok(child(`
const mark = F().uninstalledPath();
const real = fs.renameSync;
let hit = 0;
const newer = () => { fs.writeFileSync(mark, JSON.stringify({ v: 1, at: ${JSON.stringify(NEW)} })); };
fs.renameSync = (a, b) => {
  if (a !== mark || hit++) return real(a, b);
  ${moment === "before" ? "newer(); real(a, b);" : "real(a, b); newer();"}
};
F().liftUninstalled({ before: ${JSON.stringify(MID)} });
out({ hit });`));
    assert.ok(got.hit >= 1, "the mark was renamed first");
    assert.equal(F().readUninstalled().at, NEW);
    assert.deepEqual(fs.readdirSync(F().cronJobsDir()), ["uninstalled.json"]);
  });
}
caseEnd();

caseBegin("install marker", "hooks/lib/cron-jobs/files.js");
test("the marker comes back as written and clears twice without an error", () => {
  freshHome();
  const m = { v: 1, ts: OLD, scheduler: "crontab", name: "cron-jobs", times: ["3:00", "15:00"], node: "/n", bash: "/b", root: "/r", repo: "owner/repo" };
  assert.ok(!F().readMarker());
  F().writeMarker(m);
  assert.deepEqual(json(F().markerPath()), m);
  assert.deepEqual(F().readMarker().times, m.times);
  F().clearMarker();
  F().clearMarker();
  assert.equal(fs.existsSync(F().markerPath()), false);
});
caseEnd();

caseBegin("config value", "hooks/lib/cron-jobs/files.js");
const env = (root, body) => { gitInit(root); put(path.join(root, ".env"), body); };
for (const { name, body, exported, want } of [
  { name: "an export wins", body: "RUN_QCD_KPI=off\n", exported: "on", want: "on" },
  { name: "an empty export is no value", body: "RUN_QCD_KPI=off\n", exported: "", want: "off" },
  { name: "the .env value", body: "RUN_QCD_KPI=off\n", want: "off" },
  { name: "no value anywhere", body: "OTHER=1\n", want: "" },
]) {
  test(`configValue: ${name}`, () => {
    env(freshHome().root, body);
    assert.equal(ok(child("out(F().configValue('RUN_QCD_KPI'));", exported === undefined ? {} : { RUN_QCD_KPI: exported })), want, name);
  });
}
test("configValue follows an edited .env in one process and leaves process.env alone", () => {
  const { root } = freshHome();
  env(root, "CRON_JOBS_SCHEDULE=4:00\n");
  const got = ok(child(`
const f = F();
const before = JSON.stringify(process.env);
const file = ${JSON.stringify(path.join(root, ".env"))};
const first = f.configValue("CRON_JOBS_SCHEDULE");
fs.writeFileSync(file, "CRON_JOBS_SCHEDULE=5:00\\n");
const second = f.configValue("CRON_JOBS_SCHEDULE");
const same = JSON.stringify(process.env) === before;
require(LOAD_ENV).resolveConfigVar("CRON_JOBS_SCHEDULE");
fs.writeFileSync(file, "CRON_JOBS_SCHEDULE=6:00\\n");
out({ first, second, same, afterInjection: f.configValue("CRON_JOBS_SCHEDULE") });`));
  assert.deepEqual(got, { first: "4:00", second: "5:00", same: true, afterInjection: "6:00" });
});
caseEnd();

require("./feature-3383-cron-jobs-files/lock-cases");
