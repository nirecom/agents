"use strict";
// Fixture: the record rules of session-reservations.js and session-census.js as they were before #3380, copied so that
// an older checkout on the same host can be checked against the records the new code writes. Do not update them.

const PURPOSE_QCD_FIXER = "qcd-fixer";
const isStr = (v) => typeof v === "string" && v !== "";
const isRecord = (r) => !!r && typeof r === "object" && !Array.isArray(r) && [r.id, r.purpose, r.issue].every(isStr)
  && isStr(r.expires_at) && Number.isFinite(Date.parse(r.expires_at)) && (r.claimed_by === null || isStr(r.claimed_by));
const isLive = (r, nowMs) => Date.parse(r.expires_at) > nowMs;
const prune = (records, nowMs, consumedIds) => records.filter((r) => isLive(r, nowMs) && !(consumedIds || []).includes(r.id));
const claim = (records, sessionId, keys, nowMs) => records.map((r) => (r.claimed_by || !isLive(r, nowMs) || !keys.includes(r.issue) ? r : Object.assign({}, r, { claimed_by: sessionId })));
const releaseFixer = (records, key) => records.filter((r) => !(r.purpose === PURPOSE_QCD_FIXER && r.issue === key));

const ownsIssue = (raw, issue) => !!raw && !!raw.pm_owner_records && Object.keys(raw.pm_owner_records).some((k) => k.toLowerCase() === issue);
const standsAsWorkflow = (kind) => kind === "workflow" || kind === "waiting";
function standing(records, live, atMs) {
  let reserved = 0;
  const consumedIds = [];
  for (const r of records) {
    if (!isLive(r, atMs)) continue;
    if (r.claimed_by) {
      const k = live.get(r.claimed_by);
      const kind = k && k.kind;
      if (kind === "pending") reserved += 1;
      else if (!standsAsWorkflow(kind) && kind !== "pm") consumedIds.push(r.id);
      continue;
    }
    if (![...live.values()].some((k) => standsAsWorkflow(k.kind) && ownsIssue(k.raw, r.issue))) reserved += 1;
  }
  return { reserved, consumedIds };
}

module.exports = { isRecord, prune, claim, releaseFixer, standing };
