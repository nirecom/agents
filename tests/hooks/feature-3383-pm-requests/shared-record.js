"use strict";
// The shared record and the OS timers of tests/hooks/feature-3383-pm-requests.js, both faked (#3383). No case markers.
// reconcile() runs the real reconcile.js and requests.js with this record, this scheduler and a decideHost that reads
// only the two keys and the record, so a request reaches the timer through the path reconcile.js itself hands to processRequests.
const F = require("./fixture");

const T0 = Date.parse("2026-11-01T00:00:00.000Z");

// record(over) -> a shared record of another PC, PML1.
const record = (over = {}) => ({ v: 1, pc: F.OTHER_PC, pm: { id: "pm-elsewhere1", level: "pml1" }, at: new Date(T0).toISOString(), ...over });
const mine = (over = {}) => record({ pc: F.MY_PC, ...over });
const COMMAND = { node: process.execPath, root: F.TREE, bash: "bash" };
// wantedTimer() -> the loaded timer reconcile() wants (the default times), so it has nothing to register.
const wantedTimer = () => ({ scheduler: "systemd", name: "cron-jobs", state: "loaded", times: ["3:00", "15:00"], command: { ...COMMAND } });

// host({record, unreadable, timers, registerFails, pushFails, onPush, rival}) -> {record, timers, events, writes, reconcile()}.
// rival(n) runs just before the n-th push lands: a record it returns is what another PC pushed first; undefined = nobody.
// writes holds {expectedOid, current} of every push, current being the oid the push met.
function host(o = {}) {
  let oid = 1;
  const h = { record: o.record || null, timers: (o.timers || []).map((t) => ({ ...t })), events: [], writes: [] };
  const answer = () => (o.unreadable
    ? { state: "unreadable", record: null, oid: null, reason: "fixture: no network" }
    : { state: h.record ? "record" : "empty", record: h.record, oid: h.record ? `oid-${oid}` : null, reason: null });
  const readRecord = () => answer();
  const writeRecord = ({ record: next, expectedOid }) => {
    const theirs = o.rival ? o.rival(h.writes.length + 1) : undefined;
    if (theirs !== undefined) {
      h.record = theirs;
      oid += 1;
    }
    const current = answer().oid;
    h.writes.push({ expectedOid: expectedOid || null, current });
    if (o.pushFails || (expectedOid || null) !== current) {
      h.events.push("push-refused");
      return { pushed: false, reread: answer() };
    }
    h.record = next;
    oid += 1;
    h.events.push(next === null ? "record-cleared" : "record-written");
    const hit = o.onPush;
    o.onPush = null;
    if (hit) hit();
    return { pushed: true, reread: answer() };
  };
  const scheduler = {
    list: () => ({ ok: true, timers: h.timers.map((t) => ({ ...t })), reason: null }),
    register: ({ name, times, node, bash }) => {
      h.events.push("register");
      if (o.registerFails) return { ok: false, timedOut: false, exitCode: 1, output: "fixture: registration refused" };
      h.timers = h.timers.filter((t) => t.name !== name).concat({ scheduler: "systemd", name, state: "loaded", times, command: { node, root: F.TREE, bash } });
      return { ok: true, timedOut: false, exitCode: 0, output: "" };
    },
    release: ({ keep } = {}) => {
      h.events.push("release");
      if (keep && !/^(task-scheduler|launchd|systemd|crontab):cron-jobs(\.[ab])?$/.test(keep)) return { ok: false, leftovers: [], output: `fixture: bad --keep ${keep}` };
      h.timers = h.timers.filter((t) => `${t.scheduler}:${t.name}` === keep);
      return { ok: true, leftovers: [], output: "" };
    },
  };
  const decideHost = () => {
    const { configValue } = F.load("hooks/lib/cron-jobs/files.js");
    if (["RUN_QCD_KPI", "RUN_AUDIT_TEST_DEBT"].every((k) => configValue(k) === "off")) return { action: "release", reason: "key: both off", record: h.record };
    if (o.unreadable) return { action: "hold", reason: "record: unreadable", record: null };
    if (!h.record) return { action: "hold", reason: "record: empty", record: null };
    return { action: h.record.pc === F.MY_PC ? "run" : "release", reason: "record: fixture", record: h.record };
  };
  // reconcile({from, now, pmLockWaitMs}) -> reconcile.js's result; h.processed is what processRequests returned.
  h.reconcile = async (r = {}) => {
    const { reconcile } = F.load("bin/lib/cron-jobs/reconcile.js");
    const { processRequests } = F.load("bin/lib/cron-jobs/requests.js");
    const now = r.now || Date.now();
    const pmLockWaitMs = r.pmLockWaitMs === undefined ? 200 : r.pmLockWaitMs;
    return reconcile({ from: r.from || "pm", repoDir: F.REPOS.home }, {
      scheduler, decideHost, now: () => now, changeWaitMs: 2000, ...COMMAND,
      processRequests: (args, given) => {
        h.processed = processRequests({ ...args, repoDir: F.REPOS.home }, { ...given, readRecord, writeRecord, pmLockWaitMs });
        return h.processed;
      },
    });
  };
  h.count = (event) => h.events.filter((e) => e === event).length;
  return h;
}

module.exports = { T0, record, mine, wantedTimer, host };
