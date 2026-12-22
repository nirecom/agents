"use strict";
// C-RTT: weighted token share inside the formula's step (review_tests), over the main and subagent transcripts of
// the sessions started in the window. A message.id counts once. Weights come only from ctx.formula.weights.
const fs = require("fs");
const path = require("path");
const { findTranscripts } = require("../../../step-durations/sources");
const { sessionsInWindow, stepSegments } = require("./step-reentry");

const listDir = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };

function* records(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return; }
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try { yield JSON.parse(line); } catch { /* a corrupt line carries no usage */ }
  }
}

function weighted(u, w) {
  return (u.input_tokens || 0) * (w.input || 0) + (u.cache_creation_input_tokens || 0) * (w.cache_write || 0)
    + (u.cache_read_input_tokens || 0) * (w.cache_read || 0) + (u.output_tokens || 0) * (w.output || 0);
}

function measure(ctx) {
  const w = ctx.formula && ctx.formula.weights;
  if (!w) return { unmeasured: "formula has no weights" };
  const step = ctx.formula.step || "review_tests";
  const transcripts = findTranscripts(ctx.roots.transcriptBase);
  let inside = 0;
  let total = 0;
  for (const { sid, segs } of sessionsInWindow(ctx)) {
    const main = transcripts.get(sid);
    if (!main) continue;
    const subDir = path.join(path.dirname(main), sid, "subagents");
    const files = [main, ...listDir(subDir).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(subDir, f))];
    const spans = stepSegments(segs, step);
    const seen = new Set();
    for (const file of files) {
      for (const rec of records(file)) {
        const msg = rec.message;
        if (rec.type !== "assistant" || !msg || !msg.usage) continue;
        if (msg.id) { if (seen.has(msg.id)) continue; seen.add(msg.id); }
        const v = weighted(msg.usage, w);
        const ts = Date.parse(rec.timestamp || "");
        total += v;
        if (spans.some((g) => ts >= g.s && ts < g.e)) inside += v;
      }
    }
  }
  if (total === 0) return { unmeasured: "no token usage in the window" };
  return { value: (100 * inside) / total };
}

module.exports = { measure, records, weighted };
