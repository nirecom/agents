"use strict";
// C-RCT: weighted token share (%) of the sessions in the TL3 launch ledger, over every session of the host, main and
// subagent transcripts. Usage counts by its own message time, and a message.id counts once over all files. Every
// result carries three session counts, because a launch whose transcript is missing makes the value too low, and the
// test sessions' two daily averages (sessions and API calls), which show the volume behind the share.
const fs = require("fs");
const path = require("path");
const { readLaunches } = require("../../../../hooks/lib/tl3-launch-ledger");
const { windowBounds } = require("./step-reentry");
const { records, weighted } = require("./token-share");

const SID_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\.jsonl)?$/i;
const DAY_MS = 86400000;
const listDir = (dir) => { try { return fs.readdirSync(dir).sort(); } catch { return []; } };
const mtimeOf = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return -Infinity; } };

// launchesOf(ctx) -> readLaunches of the ledger the TL3 helpers write: the process env first, then the `.env` map.
const launchesOf = (ctx) => readLaunches(Object.assign({}, ctx.env, process.env));

// sessionFiles(base) -> [{sid, main, file}] of every main and subagent transcript in every project directory.
function* sessionFiles(base) {
  for (const proj of listDir(base)) {
    for (const name of listDir(path.join(base, proj))) {
      const m = name.match(SID_RE);
      if (!m) continue;
      if (m[2]) { yield { sid: m[1], main: true, file: path.join(base, proj, name) }; continue; }
      const subDir = path.join(base, proj, name, "subagents");
      for (const f of listDir(subDir)) if (f.endsWith(".jsonl")) yield { sid: m[1], main: false, file: path.join(subDir, f) };
    }
  }
}

// scanUsage(base, {from, to}, onUsage) -> {transcripts, active}: calls onUsage(sid, ts, usage) once per message.id whose
// first record lies in from..to (epoch ms, both ends in). transcripts: every id with a main transcript; active: the ids
// with usage in the range. A file last modified before `from` is not opened.
function scanUsage(base, { from, to }, onUsage) {
  const transcripts = new Set();
  const active = new Set();
  const seen = new Set();
  for (const { sid, main, file } of sessionFiles(base)) {
    if (main) transcripts.add(sid);
    if (mtimeOf(file) < from) continue;
    for (const rec of records(file)) {
      const msg = rec && rec.message;
      if (!msg || rec.type !== "assistant" || !msg.usage) continue;
      const ts = Date.parse(rec.timestamp || "");
      const inside = ts >= from && ts <= to;
      if (inside) active.add(sid);
      if (msg.id) { if (seen.has(msg.id)) continue; seen.add(msg.id); }
      if (inside) onUsage(sid, ts, msg.usage);
    }
  }
  return { transcripts, active };
}

function uncovered(launches, from) {
  if (!launches.ok) return `launch ledger unreadable (${launches.error})`;
  if (launches.oldestAt === null) return "launch ledger empty";
  if (Date.parse(launches.oldestAt) > from) return "launch ledger starts inside the window";
  return null;
}

// perDay(n, {from, to}) -> n over the length of the range in days, rounded to 2 decimals.
const perDay = (n, { from, to }) => Math.round((100 * n * DAY_MS) / (to - from)) / 100;

function measure(ctx) {
  const w = ctx.formula && ctx.formula.weights;
  if (!w) return { unmeasured: "formula has no weights" };
  const range = windowBounds(ctx);
  const launches = launchesOf(ctx);
  const launched = new Set(launches.rows.map((r) => r.session_id));
  let inside = 0;
  let total = 0;
  let testCalls = 0;
  const { transcripts, active } = scanUsage(ctx.roots.transcriptBase, range, (sid, ts, usage) => {
    const v = weighted(usage, w);
    total += v;
    if (launched.has(sid)) { inside += v; testCalls += 1; }
  });
  const testSessions = [...active].filter((sid) => launched.has(sid)).length;
  const inWindow = launches.rows.filter((r) => Date.parse(r.at) >= range.from && Date.parse(r.at) <= range.to);
  const components = {
    test_sessions: testSessions,
    all_sessions: active.size,
    missing_transcripts: new Set(inWindow.map((r) => r.session_id).filter((sid) => !transcripts.has(sid))).size,
    test_sessions_per_day: perDay(testSessions, range),
    test_calls_per_day: perDay(testCalls, range),
  };
  const why = uncovered(launches, range.from) || (total === 0 ? "no token usage in the window" : null);
  if (why) return { unmeasured: `${why}; ${Object.entries(components).map(([k, n]) => `${k}=${n}`).join(" ")}` };
  return { value: (100 * inside) / total, components };
}

module.exports = { measure, launchesOf, scanUsage };
