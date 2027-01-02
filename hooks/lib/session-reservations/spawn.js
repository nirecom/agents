"use strict";
// The launch reservation of a new session (#3380): taken without an ID before `claude --bg` runs, tied to the 8 digits it
// prints by confirmSpawn, and dropped by settle once the session counts on its own or is known to have ended.
// The record keeps issue `spawn:...`, claimed_by null and a far expires_at, so older code neither claims nor drops it.

const fs = require("fs");
const path = require("path");
const S = require("../session-reservations");
const { sameTag } = require("../../pm-session/schema");
const { SHORT_ID_RE } = require("../claude-background-record");
const { PURPOSE_SPAWN, PM_WEIGHT, isSpawn, isFixer } = require("./record");
const { stageOf } = require("./stage");
const { sessionHolding, pmHolding } = require("./running");
const { settle, restorable } = require("./settle");

const FAR = "9999-12-31T23:59:59.999Z";
// Longer than the time limit of the `claude` run it covers.
const LAUNCH_WAIT_MS = 120 * 1000;
const CANCEL_CENSUS_BUDGET_MS = 2000;

// sameLaunch(record, o) -> whether the record is a launch of the same PM name, or shares an issue.
function sameLaunch(record, o) {
  if (!isSpawn(record) || record.spawn.kind !== o.kind) return false;
  return o.kind === "pm" ? sameTag(record.spawn.name, o.name) : record.spawn.issues.some((i) => o.issues.includes(i));
}

const startingFor = (record) => ({ status: "refused", reason: "starting", attachId: record.spawn.short_id, recordId: record.id, claudeDir: record.spawn.claude_dir });

// duplicateOf(records, all, o) -> the refusal when the issue or the PM name is taken, else null.
// The session-upstream of a handover is left out before the search: the search reports only its first match.
function duplicateOf(records, all, o) {
  const launch = records.find((r) => sameLaunch(r, o));
  if (launch) return startingFor(launch);
  const own = o.handover ? o.handover.upstreamSid : null;
  const live = new Map([...all].filter(([sid]) => sid !== own));
  const claimed = o.kind === "workflow"
    && records.find((r) => isFixer(r) && r.claimed_by && r.claimed_by !== own && o.issues.includes(r.issue));
  if (claimed) {
    const { kind } = live.get(claimed.claimed_by);
    const reason = kind === null || kind === "pending" ? "starting" : "running";
    return { status: "refused", reason, attachId: null, sessionId: claimed.claimed_by };
  }
  const held = o.kind === "pm" ? pmHolding(o.name, live) : sessionHolding(o.issues, live);
  return held && { status: "refused", reason: held.status, sessionId: held.sessionId };
}

function newRecord(o, prior) {
  const pm = o.kind === "pm";
  const subject = o.issues[0] || (o.handover && `handover:${o.handover.upstreamSid}`);
  return {
    id: S.newId(), purpose: PURPOSE_SPAWN, issue: pm ? `spawn:pm:${o.name.toLowerCase()}` : `spawn:${subject}`,
    // session-id-ssot: waived (holder attribution) — a launch from a terminal has no holder; an inferred id names a wrong one
    holder_session: process.env.CLAUDE_CODE_SESSION_ID || null, reserved_at: new Date(o.nowMs).toISOString(), expires_at: FAR, claimed_by: null,
    spawn: {
      launch_id: o.launchId, short_id: null, kind: o.kind, weight: pm ? PM_WEIGHT : 1, issues: o.issues, name: pm ? o.name : null,
      launch_until: new Date(o.nowMs + LAUNCH_WAIT_MS).toISOString(), claude_dir: o.claudeDir, prior,
    },
  };
}

// reserveSpawn({kind: "workflow" | "pm", issues: [refKey], name, launchId, claudeDir, nowMs, census, maxWaitMs?, handover?}) ->
// {status: "reserved", id} | {status: "refused", reason: "starting" | "running" | "unknown" | "no-capacity", ...}.
// starting: attachId (8 digits or null) and recordId; running / unknown: sessionId when one session caused it;
// no-capacity: census, with the settled count of the reservations. Unclaimed QCD fixer reservations of the issues move
// into the record. census() runs under the lock. Throws ELOCKWAIT, EINVALID or a write error.
// handover: {upstreamSid} of a checked ticket (#3334); that session is no duplicate, and no capacity is asked for.
function reserveSpawn(o) {
  fs.mkdirSync(path.dirname(S.reservationsFile()), { recursive: true });
  return S.locked(o.maxWaitMs || S.RESERVE_WAIT_MS, (records) => {
    const c = o.census();
    if (c.unknown) return { status: "refused", reason: "unknown" };
    const now = settle(records, { live: c.live, nowMs: o.nowMs });
    const refused = (r) => { if (now.changed) S.writeAll(now.records); return r; };
    const taken = duplicateOf(now.records, c.live, o);
    if (taken) return refused(taken);
    const prior = o.kind === "pm" ? [] : now.records.filter((r) => isFixer(r) && !r.claimed_by && o.issues.includes(r.issue));
    const record = newRecord(o, prior);
    const used = c.workflow + PM_WEIGHT * c.pm + now.reserved + c.unstated - prior.length;
    if (!o.handover && used + Math.max(record.spawn.weight, prior.length) > c.max) {
      return refused({ status: "refused", reason: "no-capacity", census: { max: c.max, workflow: c.workflow, pm: c.pm, reserved: now.reserved, unstated: c.unstated } });
    }
    S.writeAll([...now.records.filter((r) => !prior.includes(r)), record]);
    return { status: "reserved", id: record.id };
  });
}

// confirmSpawn(id, attachId, {maxWaitMs}?) -> whether the record was found and now holds the 8 digits. Throws as reserveSpawn.
function confirmSpawn(id, attachId, opts) {
  if (!SHORT_ID_RE.test(String(attachId)) || !fs.existsSync(S.reservationsFile())) return false;
  return S.locked((opts && opts.maxWaitMs) || S.RESERVE_WAIT_MS, (records) => {
    const mine = records.find((r) => r.id === id && isSpawn(r));
    if (!mine) return false;
    mine.spawn.short_id = String(attachId).toLowerCase();
    S.writeAll(records);
    return true;
  });
}

// liveSessions(nowMs) -> the live sessions of the census, or null when they cannot be read.
function liveSessions(nowMs) {
  const { takeCensusDetail } = require("../session-census");
  const c = takeCensusDetail({ budgetMs: CANCEL_CENSUS_BUDGET_MS, atMs: nowMs, strictList: true });
  return c.unknown ? null : c.live;
}

// cancelSpawn(id, {maxWaitMs}?) -> whether the record was found; its place goes back to the reservations it took over.
function cancelSpawn(id, opts) {
  if (!fs.existsSync(S.reservationsFile())) return false;
  return S.locked((opts && opts.maxWaitMs) || S.RESERVE_WAIT_MS, (records) => {
    const mine = records.find((r) => r.id === id && isSpawn(r));
    if (!mine) return false;
    const { prior } = mine.spawn;
    const nowMs = Date.now();
    const back = prior.length ? restorable(prior, records.filter((r) => r !== mine), { live: liveSessions(nowMs), nowMs }) : [];
    S.writeAll(records.flatMap((r) => (r === mine ? back : [r])));
    return true;
  });
}

module.exports = { reserveSpawn, confirmSpawn, cancelSpawn, stageOf, settle };
