"use strict";
// The PM level notices (#3056), written by ./promote.js and ./writer.js inside the PM lock.
//   lostNotice(by, at, repos|null) -> the `lost` notice a stripped PM keeps in pm.pml2_notices (repos null: --all).
//   mail(toId, entry) — best-effort mailbox copy; a failure never fails the command.
//   notifyAssign(op, refs, me, home, at) — tells the PML2 of each issue's repo, when it is another PM, of the change.

const crypto = require("crypto");
const S = require("./schema");
const scan = require("./scan");
const { pml2Of } = require("./pml2");

const MAILBOX = "../../bin/lib/pm-notify/mailbox";

function lostNotice(by, at, repos) {
  return { id: `pml2-lost:${by.id}:${at}`, at, kind: "lost", repos: repos ? repos.slice() : null, all: !repos, by_id: by.id, by_name: by.name };
}

function mail(toId, entry) {
  // Looked up at call time so the module's deliver can be replaced.
  try { return require(MAILBOX).deliver(toId, entry); } catch (_) { return false; }
}

function notifyAssign(op, refs, me, home, at) {
  const pms = scan.listActivePms(scan.listPmFiles());
  const byTo = new Map();
  for (const ref of refs) {
    const w = pml2Of(S.repoOf(ref, home), pms);
    if (!w || w.id === me.id) continue;
    if (!byTo.has(w.id)) byTo.set(w.id, []);
    byTo.get(w.id).push(S.refLabel(Object.assign({}, ref, { repo: S.resolveRepo(ref, home) })));
  }
  for (const [to, issues] of byTo) {
    const id = `pm-assign:${me.id}:${op}:${at}:${crypto.randomBytes(4).toString("hex")}`;
    mail(to, { id, kind: "pm-assign", op, issues, by_id: me.id, by_name: me.name, at });
  }
}

module.exports = { lostNotice, mail, notifyAssign };
