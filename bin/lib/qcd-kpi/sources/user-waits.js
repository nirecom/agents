"use strict";
// C-UWT: per session started in the window, the user waits (scanTranscript userWaitCount) minus the
// AskUserQuestion dialogs Jev answered (askuser-routes.jsonl route "answered"), floored at 0; value = median.
const fs = require("fs");
const path = require("path");
const { findTranscripts, scanTranscript } = require("../../../step-durations/sources");
const { windowBounds, median } = require("./step-reentry");

const ROUTES = "askuser-routes.jsonl";

// session id -> answered count, across the rotated route logs too.
function answeredBySession(logDir) {
  const counts = new Map();
  for (const f of [`${ROUTES}.3`, `${ROUTES}.2`, `${ROUTES}.1`, ROUTES]) {
    let text;
    try { text = fs.readFileSync(path.join(logDir, f), "utf8"); } catch { continue; }
    for (const line of text.split("\n")) {
      let r;
      try { r = JSON.parse(line); } catch { continue; }
      if (r && r.route === "answered" && r.session_id) counts.set(r.session_id, (counts.get(r.session_id) || 0) + 1);
    }
  }
  return counts;
}

// Before step-durations returned userWaitCount, a wait was an interval; count the user ones.
function waitCount(t) {
  if (typeof t.userWaitCount === "number") return t.userWaitCount;
  return (t.waits || []).filter((w) => Array.isArray(w) || w.kind === "user").length;
}

async function measure(ctx) {
  const { from, to } = windowBounds(ctx);
  const answered = answeredBySession(ctx.roots.logDir);
  const perSession = [];
  for (const [sid, file] of findTranscripts(ctx.roots.transcriptBase)) {
    const t = await scanTranscript(file);
    if (t.first === null || t.first < from || t.first > to) continue;
    perSession.push(Math.max(0, waitCount(t) - (answered.get(sid) || 0)));
  }
  if (perSession.length === 0) return { unmeasured: "no session transcript in the window" };
  return { value: median(perSession) };
}

module.exports = { measure, answeredBySession, waitCount };
