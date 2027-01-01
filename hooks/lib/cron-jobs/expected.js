"use strict";
// Whether this PC is expected to have measured the KPIs (#3383), for the session display. It reads files only: no
// child process and no network, so the shared record is known as of the last decision on this PC.

const files = require("./files");

const QCD_KEY = "RUN_QCD_KPI";

const no = (reason) => ({ expected: false, reason });
const keyGate = (...args) => require("../../../bin/lib/cron-jobs/decide").keyGate(...args);

// byPmRecords(record, repoDir) -> why the PM records of this PC say no, or null.
function byPmRecords(record, repoDir) {
  const { targetPms, targetRepo } = require("./target-repo");
  const target = targetRepo({ repoDir, spawnGit: false });
  const { pms } = targetPms({ repoDir, spawnGit: false, target });
  const gate = keyGate(QCD_KEY, { pms, repoNames: target.names });
  if (!gate.on) return `key: ${gate.reason}`;
  return record === null && pms.length === 0 ? "pm: no PC is recorded as the repo primary host, and this PC has no PM of the repo" : null;
}

// bySharedRecord(record, mine) -> why the key says no, or null. The PM of the shared record answers auto; without a
// record known to be this PC's, auto stays expected.
function bySharedRecord(record, mine) {
  const hasPml2 = () => !mine || Boolean(record.pm && record.pm.level === "pml2");
  const gate = keyGate(QCD_KEY, { pms: [], repoNames: [] }, { hasPml2 });
  return gate.on ? null : `key: ${gate.reason}`;
}

// measurementExpected({now, repoDir, pmState}) -> {expected, reason}; the prefix of reason names what decided:
// uninstalled, key, record, pm or identifier. An unreadable PC identifier leaves open whether the record is this PC's:
// that alone never makes expected false. pmState false loads and reads no PM record of this PC.
function measurementExpected({ repoDir, pmState = true } = {}) {
  if (files.readUninstalled().present) return no("uninstalled: the cron jobs were uninstalled on this PC");
  const last = files.readLastRead();
  const record = (last && last.state === "record" && last.record) || null;
  const me = files.pcIdentifier({ create: false });
  const unknownPc = record !== null && me.id === null && me.reason !== null;
  if (record !== null && !unknownPc && record.pc !== me.id) return no("record: another PC is the repo primary host");
  const why = pmState ? byPmRecords(record, repoDir) : bySharedRecord(record, record !== null && !unknownPc);
  if (why !== null) return no(why);
  return { expected: true, reason: unknownPc ? `identifier: ${me.reason}` : null };
}

module.exports = { measurementExpected };
