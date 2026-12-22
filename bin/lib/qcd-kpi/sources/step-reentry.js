"use strict";
// C-RTR: per session, the number of review_tests segments minus one; the value is the median over the sessions
// started in the window that ran review_tests. Also owns the session walk C-RTT and C-UWT share.
const fs = require("fs");
const { stateSegments } = require("../../../step-durations/sources");

const D = 24 * 3600 * 1000;
const SID_STATE_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;

const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const windowBounds = (ctx) => {
  const to = new Date(ctx.now).getTime();
  return { from: to - ((ctx.window && ctx.window.days) || 0) * D, to };
};

// sessionsInWindow(ctx) -> [{sid, segs}] of the state-file sessions whose first segment starts in the window.
function sessionsInWindow(ctx) {
  const { from, to } = windowBounds(ctx);
  let files;
  try { files = fs.readdirSync(ctx.roots.stateDir); } catch { return []; }
  const out = [];
  for (const f of files) {
    const m = f.match(SID_STATE_RE);
    if (!m) continue;
    const segs = stateSegments(ctx.roots.stateDir, m[1]);
    if (segs && segs.length && segs[0].s >= from && segs[0].s <= to) out.push({ sid: m[1], segs });
  }
  return out;
}

// Segments of one step; a step folded into an instant batch ("a + step") counts too, a skip does not.
const stepSegments = (segs, step) => segs.filter((g) => g.label.split(" + ").includes(step));

function measure(ctx) {
  const step = (ctx.formula && ctx.formula.step) || "review_tests";
  const counts = sessionsInWindow(ctx).map((s) => stepSegments(s.segs, step).length).filter((n) => n > 0);
  if (counts.length === 0) return { unmeasured: `no session in the window ran ${step}` };
  return { value: median(counts.map((n) => n - 1)) };
}

module.exports = { measure, sessionsInWindow, stepSegments, windowBounds, median };
