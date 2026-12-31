"use strict";
// The shape of one host-wide session reservation (hooks/lib/session-reservations.js): the QCD fixer reservation and the
// launch reservation (#3380), which carries `spawn`.

const PURPOSE_QCD_FIXER = "qcd-fixer";
const PURPOSE_SPAWN = "session-spawn";
// The share of one session slot a PM session takes, live or about to start.
const PM_WEIGHT = 0.25;

const isStr = (v) => typeof v === "string" && v !== "";
const isIso = (v) => isStr(v) && Number.isFinite(Date.parse(v));
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

const isSpawn = (r) => r.purpose === PURPOSE_SPAWN;
const isFixer = (r) => r.purpose === PURPOSE_QCD_FIXER;

function isSpawnPart(s) {
  return isObject(s) && ["workflow", "pm"].includes(s.kind) && isStr(s.launch_id) && isStr(s.claude_dir)
    && (s.short_id === null || isStr(s.short_id)) && Number.isFinite(s.weight) && s.weight > 0 && isIso(s.launch_until)
    && Array.isArray(s.issues) && s.issues.every(isStr) && (s.kind === "workflow" || isStr(s.name))
    && Array.isArray(s.prior) && s.prior.every((p) => isRecord(p) && !isSpawn(p));
}

// Every field a reader decides on: a bad expires_at would otherwise read as expired and be pruned, freeing capacity.
function isRecord(r) {
  return isObject(r) && [r.id, r.purpose, r.issue].every(isStr) && isIso(r.expires_at)
    && (r.claimed_by === null || isStr(r.claimed_by)) && (!isSpawn(r) || isSpawnPart(r.spawn));
}

const isLive = (r, nowMs) => Date.parse(r.expires_at) > nowMs;

module.exports = { PURPOSE_QCD_FIXER, PURPOSE_SPAWN, PM_WEIGHT, isSpawn, isFixer, isRecord, isLive };
