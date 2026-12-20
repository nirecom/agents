"use strict";
// levelFor(sid, state, rec, now) -> "pml2" | "pml1" | "retired" (an old generation, #3056 p3): the PM level the session name heads with (#3056).
// A PM without a pml2 record, or an archived one, is pml1 without a state scan unless its cache entry went stale
// (a stale entry rescans once so the cache follows the change). Otherwise one scan decides,
// cached in rec.level = {sid, key, level} while key (pm.pml2, archived_at, successor_session_id) holds:
// every settle that changes a level rewrites the loser's pml2, and a resume writes successor_session_id.
// Fail-open: any error reads pml1.

const crypto = require("crypto");

const keyOf = (pm) => crypto.createHash("sha256")
  .update(JSON.stringify([pm.pml2 === undefined ? null : pm.pml2, pm.archived_at || null, pm.successor_session_id || null]))
  .digest("hex").slice(0, 16);

function levelFor(sid, state, rec, _now) {
  try {
    const pm = state && state.pm;
    if (!pm || typeof pm !== "object" || typeof pm.id !== "string") return "pml1";
    const key = keyOf(pm);
    const hit = rec && rec.level && rec.level.sid === sid ? rec.level : null;
    if (hit && hit.key === key && ["pml1", "pml2", "retired"].includes(hit.level)) return hit.level;
    if (!hit && (!pm.pml2 || pm.archived_at)) return "pml1";
    const scan = require("../pm-session/scan");
    const entries = scan.listPmFilesRaw();
    const level = scan.isCurrentGeneration(sid, entries) ? require("../pm-session/pml2").levelOf(pm.id, scan.listActivePms(entries)) : "retired";
    if (rec && typeof rec === "object") rec.level = { sid, key, level };
    return level;
  } catch (_) {
    return "pml1";
  }
}

module.exports = { levelFor };
