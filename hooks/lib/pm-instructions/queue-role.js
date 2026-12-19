"use strict";
// The drain of the PM duties continuation queue, matched against the session's role and level now (#3056 p3 R2-2).
//   take(sid) -> the next chunk for the reinject's pm-cont payload, or null.
// No queue gives null; a queue with no tagged chunk is handed out as before, without asking roleOf (no PM-state scan). Otherwise: a
// session no longer in a PM role gets nothing and its queue is dropped; level notices of another level are dropped;
// duties of another level are re-queued as the duties of the level now, behind the level notices still kept.
// roleOf failing hands the queue out as queued (fail-open).

const continuation = require("./continuation");
const role = require("../../pm-session/role");

const consume = (sid) => continuation.consume(sid, { skip: require("./delivered-marks").skipper(sid) });

function take(sid) {
  const q = continuation.queueOf(sid);
  // consume's write-path lookup scans the state roots when no queue file exists; no queue has nothing to hand out.
  if (!q) return null;
  if (q.chunks.length === 0 || !continuation.tagsOf(q).some(Boolean)) return consume(sid);
  let level;
  try {
    level = role.roleOf(sid);
  } catch (_) {
    return consume(sid);
  }
  if (level !== "pml1" && level !== "pml2") {
    continuation.clear(sid);
    return null;
  }
  continuation.retain(sid, (_c, tag) => !(tag && tag.kind === "level-notice" && tag.level !== level));
  const now = continuation.queueOf(sid);
  if (!now) return null;
  const tags = continuation.tagsOf(now);
  if (tags.some((t) => t && t.kind === "duties" && t.level !== level)) {
    const lead = now.chunks.map((chunk, i) => ({ chunk, tag: tags[i] })).filter((l) => l.tag && l.tag.kind === "level-notice");
    const text = require("./delivery").onceText(sid, { lead });
    if (typeof text === "string" && text !== "") return text;
  }
  return consume(sid);
}

module.exports = { take };
