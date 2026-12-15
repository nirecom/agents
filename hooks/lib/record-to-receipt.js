"use strict";
// hooks/lib/record-to-receipt.js — the conversion from a presentation record
// (hooks/lib/presentation-record.js) to a presentation receipt (hooks/lib/presentation-receipt.js),
// shared by the Stop guard and the recovery paths (#2935 S6). The receipt takes the identity of
// the record version that was on record when the URL line was shown, so an edit after the line
// never becomes "presented" (#2791). Nothing here hashes a file or resolves a link: the writers did
// that outside the Stop hook.

const PM = require("./presentation-members");
const PREC = require("./presentation-record");
const PR = require("./presentation-receipt");
const { inTrailingLinkRun } = require("./plan-link-turn-check");

const nonEmpty = (s) => typeof s === "string" && s !== "";
const timeOf = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? t : null; };
const identityKey = (v) => JSON.stringify((v && v.identity) || {});

// prNumberOf(url) -> the PR / MR number a forge URL ends on, or "".
function prNumberOf(url) {
  const m = typeof url === "string" ? url.match(/\/(?:pull|merge_requests)\/(\d+)(?:[/?#]|$)/) : null;
  return m ? m[1] : "";
}

// lineLinkOf(member, record, version?) -> the link inTrailingLinkRun looks for: the member's label
// plus the record's link; a PR line also carries the PR number and the head SHAs of the version
// given (every version when none is given).
function lineLinkOf(member, record, version) {
  const row = PM.memberRow(member);
  if (!row) return null;
  const link = Object.assign({ stage: row.label }, (record && record.link) || {});
  if (row.kind !== "pr") return link;
  const versions = version ? [version] : (record && Array.isArray(record.versions) ? record.versions : []);
  link.number = /^\d+$/.test(String(link.number || "")) ? String(link.number) : prNumberOf(link.url);
  link.headShas = versions.map((v) => v && v.identity && v.identity.headSha).filter(nonEmpty);
  return link;
}

// receiptLinkOf(member, record) -> {kind, value} the receipt binds, or null (an unpublished plan).
function receiptLinkOf(member, record) {
  const row = PM.memberRow(member);
  const link = (record && record.link) || {};
  if (!row) return null;
  if (row.kind === "pr") return /^https?:\/\//.test(link.url || "") ? { kind: "url", value: link.url } : null;
  return require("./plan-link").receiptLinkOf(link);
}

// pickVersion(record, anchorTs) -> the last version recorded at or before the anchor's timestamp;
// the last version when the anchor has none; null when every version is later than the anchor.
function pickVersion(record, anchorTs) {
  const versions = record && Array.isArray(record.versions) ? record.versions : [];
  if (versions.length === 0) return null;
  const at = timeOf(anchorTs);
  if (at === null) return versions[versions.length - 1];
  let hit = null;
  for (const v of versions) {
    const t = timeOf(v && v.recordedAt);
    if (t !== null && t <= at) hit = v;
  }
  return hit;
}

// uniformVersion(record) -> the last version when every version holds one identity, else null: an
// undecidable tail cannot order the line against the writes (#2935 S6, R11).
function uniformVersion(record) {
  const versions = record && Array.isArray(record.versions) ? record.versions : [];
  if (versions.length === 0) return null;
  const first = identityKey(versions[0]);
  return versions.every((v) => identityKey(v) === first) ? versions[versions.length - 1] : null;
}

// usable(record, turnId) -> the record may form a receipt: unspent, awaiting its sentinel and, when
// turnId is given (not undefined), of that prompt turn.
function usable(record, turnId) {
  if (!record || nonEmpty(record.spentAt) || record.awaitsSentinel !== true) return false;
  return turnId === undefined || record.turnId === turnId;
}

// formReceipt(sid, member, record, version, anchorUuid) -> true when the receipt was written.
function formReceipt(sid, member, record, version, anchorUuid) {
  const step = PM.stepForMember(member);
  const link = receiptLinkOf(member, record);
  if (!step || !version || !link) return false;
  const row = PM.memberRow(member);
  const fields = {
    recordId: record.recordId, identity: version.identity, link,
    anchorUuid: typeof anchorUuid === "string" ? anchorUuid : "", awaitsSentinel: record.awaitsSentinel === true,
  };
  if (row.kind === "plan") fields.absPath = PR.approvalArtifactPath(sid, member);
  return PR.writeReceipt(sid, step, fields);
}

// presentedRecords({sid, text, members, turnId}) -> [{member, record}] for the members whose usable
// record's line is in the trailing link run of text.
function presentedRecords({ sid, text, members, turnId }) {
  if (typeof text !== "string" || !text) return [];
  const out = [];
  for (const member of Array.isArray(members) ? members : PM.MEMBERS) {
    const record = PREC.readRecord(sid, member);
    if (!usable(record, turnId)) continue;
    if (!inTrailingLinkRun(text, lineLinkOf(member, record))) continue;
    out.push({ member, record });
  }
  return out;
}

// convertTurn({sid, text, members, turnId, anchorUuid, anchorTs, undecidable}) -> [{member, record,
// written}]: every presented member's receipt, its version picked by anchorTs (or by the uniform
// rule when undecidable). A member whose version cannot be picked, or whose line does not match the
// picked version (a PR head SHA shown from another version), is listed with written false.
function convertTurn({ sid, text, members, turnId, anchorUuid, anchorTs, undecidable }) {
  return presentedRecords({ sid, text, members, turnId }).map(({ member, record }) => {
    const version = undecidable ? uniformVersion(record) : pickVersion(record, anchorTs);
    const matches = !!version && inTrailingLinkRun(text, lineLinkOf(member, record, version));
    return { member, record, written: matches && formReceipt(sid, member, record, version, anchorUuid) };
  });
}

// markBlocked(sid, text, anchorTs) -> the Stop blocked a turn closing on text: every usable record
// whose line the text presents carries blockedAt, so no recovery forms a receipt from a text at or
// before it (record-to-receipt/recover.js). Never throws.
function markBlocked(sid, text, anchorTs) {
  try {
    const at = timeOf(anchorTs) !== null ? anchorTs : new Date().toISOString();
    for (const { member, record } of presentedRecords({ sid, text, members: undefined, turnId: undefined })) {
      if (timeOf(record.blockedAt) !== null && timeOf(record.blockedAt) >= timeOf(at)) continue;
      PREC.markRecord(sid, member, record.recordId, { blockedAt: at });
    }
  } catch (_) { /* the transcript check and the re-judgment still reject the text */ }
}

// pendingRecords(sid, {excludeTurnId, members}) -> the unspent awaitsSentinel records without a
// receipt of the same recordId.
function pendingRecords(sid, { excludeTurnId, members } = {}) {
  const out = [];
  for (const member of Array.isArray(members) ? members : PM.MEMBERS) {
    const record = PREC.readRecord(sid, member);
    if (!usable(record)) continue;
    if (excludeTurnId !== undefined && excludeTurnId !== null && record.turnId === excludeTurnId) continue;
    const r = PR.readReceipt(sid, PM.stepForMember(member));
    if (r.ok && r.receipt.recordId === record.recordId) continue;
    out.push({ member, record });
  }
  return out;
}

// recoverPending(opts) -> the members recovered from earlier closed turns (b1); the reading and the
// checks are record-to-receipt/recover.js.
function recoverPending(opts) {
  return require("./record-to-receipt/recover").recoverPending(opts);
}

module.exports = {
  timeOf, lineLinkOf, receiptLinkOf, pickVersion, uniformVersion, formReceipt, presentedRecords, convertTurn,
  pendingRecords, markBlocked, recoverPending,
};
