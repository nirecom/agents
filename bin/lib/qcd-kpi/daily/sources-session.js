"use strict";
// Session-backed daily series of ./sources.js (#3328 S8): C-UWT, C-RTT and C-RTR per local day a session ended,
// read from the workflow state files and transcripts under ctx.roots, and C-RCT (#3333) per local day of each message,
// read from the transcripts and the launch ledger. Each answers Map<day, value> for the days with something that
// counts; ./sources.js fills the other days with null.
const fs = require("node:fs");
const path = require("node:path");
const { localDay, dayShift, dayStartMs, dayEndMs } = require("./day");
const { readLaunches } = require("../../../../hooks/lib/tl3-launch-ledger");
const { findTranscripts, scanTranscript, stateSegments } = require("../../../step-durations/sources");
const { stepSegments, median } = require("../sources/step-reentry");
const { records, weighted } = require("../sources/token-share");
const { scanUsage } = require("../sources/test-token-share");
const { answeredBySession, waitCount } = require("../sources/user-waits");

const SID_STATE_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const listDir = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
const inRange = (day, r) => day !== null && day >= r.from && day <= r.to;

// sessions(roots, r) -> [{sid, day, segs}] of the state-file sessions whose last segment ends in r.
function sessions(roots, r) {
  const out = [];
  for (const f of listDir(roots.stateDir)) {
    const m = f.match(SID_STATE_RE);
    if (!m) continue;
    const segs = stateSegments(roots.stateDir, m[1]);
    const day = segs && segs.length ? localDay(segs[segs.length - 1].e) : null;
    if (inRange(day, r)) out.push({ sid: m[1], day, segs });
  }
  return out;
}

function medianByDay(pairs) {
  const by = new Map();
  for (const [d, v] of pairs) by.set(d, (by.get(d) || []).concat(v));
  return new Map([...by].map(([d, vs]) => [d, median(vs)]));
}

const sharePerDay = (sums) => new Map([...sums].filter(([, s]) => s.total > 0).map(([d, s]) => [d, (100 * s.inside) / s.total]));

// C-UWT: per day, the median user waits (minus the dialogs Jev answered) of the transcripts ended that day.
async function userWaits(ctx, r) {
  const answered = answeredBySession(ctx.roots.logDir);
  const pairs = [];
  for (const [sid, file] of findTranscripts(ctx.roots.transcriptBase)) {
    const t = await scanTranscript(file);
    const day = t.last === null ? null : localDay(t.last);
    if (inRange(day, r)) pairs.push([day, Math.max(0, waitCount(t) - (answered.get(sid) || 0))]);
  }
  return medianByDay(pairs);
}

// C-RTT: per day, the weighted token share (%) inside formula.step over that day's sessions; a message.id counts once.
function tokenShare(ctx, r, formula) {
  const w = formula.weights || {};
  const step = formula.step || "review_tests";
  const transcripts = findTranscripts(ctx.roots.transcriptBase);
  const sums = new Map();
  for (const { sid, day, segs } of sessions(ctx.roots, r)) {
    const main = transcripts.get(sid);
    if (!main) continue;
    const subDir = path.join(path.dirname(main), sid, "subagents");
    const files = [main, ...listDir(subDir).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(subDir, f))];
    const spans = stepSegments(segs, step);
    const seen = new Set();
    const s = sums.get(day) || { inside: 0, total: 0 };
    for (const file of files) {
      for (const rec of records(file)) {
        const msg = rec.message;
        if (rec.type !== "assistant" || !msg || !msg.usage) continue;
        if (msg.id) { if (seen.has(msg.id)) continue; seen.add(msg.id); }
        const v = weighted(msg.usage, w);
        const ts = Date.parse(rec.timestamp || "");
        s.total += v;
        if (spans.some((g) => ts >= g.s && ts < g.e)) s.inside += v;
      }
    }
    sums.set(day, s);
  }
  return sharePerDay(sums);
}

// C-RTR: per day, the median (formula.step segments - 1) of that day's sessions that ran the step.
function stepReentries(ctx, r, formula) {
  const step = formula.step || "review_tests";
  const pairs = sessions(ctx.roots, r).map((s) => [s.day, stepSegments(s.segs, step).length]).filter(([, n]) => n > 0);
  return medianByDay(pairs.map(([d, n]) => [d, n - 1]));
}

// launchLedgerStart(now) -> the first day the launch ledger covers whole: the day after its oldest row. Without a
// row no day before now can be recovered. An existing ledger that cannot be read throws, so the next run retries.
function launchLedgerStart(now) {
  const l = readLaunches();
  if (!l.ok && l.error !== "ENOENT") throw new Error(`launch ledger unreadable (${l.error})`);
  return l.oldestAt === null ? localDay(now) : dayShift(localDay(l.oldestAt), 1);
}

// C-RCT: per local day of the messages, the weighted token share (%) of the sessions in the launch ledger.
function testTokenShare(ctx, r, formula) {
  const w = formula.weights || {};
  const l = readLaunches();
  if (!l.ok) throw new Error(`launch ledger unreadable (${l.error})`);
  const launched = new Set(l.rows.map((x) => x.session_id));
  const sums = new Map();
  scanUsage(ctx.roots.transcriptBase, { from: dayStartMs(r.from), to: dayEndMs(r.to) - 1 }, (sid, ts, usage) => {
    const day = localDay(ts);
    const s = sums.get(day) || { inside: 0, total: 0 };
    const v = weighted(usage, w);
    s.total += v;
    if (launched.has(sid)) s.inside += v;
    sums.set(day, s);
  });
  return sharePerDay(sums);
}

module.exports = { userWaits, tokenShare, stepReentries, launchLedgerStart, testTokenShare };
