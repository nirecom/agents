"use strict";
// bin/lib/jev-replay/complexity-mode.js — mode complexity (#2720 D4): S2-architecture of
// complexity-judge replayed on the labelled stage-complexity inputs. Every run asks Jev again;
// when the --rubric-root gate does not adopt S2 (held, or left unjudged by a short circuit), the
// complexity-judge prompt of that checkout goes to `claude -p`. Past answers are never reused.
// On an s2-needed input an undecidable LLM answer is asked once more (retry: 1).

const path = require("path");

const { COMPLEXITY_LABELS } = require("./labels");
const { hasPointLine, insertHeaderLines } = require("./inputs");
const { readRows, appendRow } = require("./results");
const { jevClient } = require("./jev");
const { COMPLEXITY_JUDGE, buildPrompt, callClaude } = require("./llm");
const { readLabels, selectInputs } = require("./rubric-mode");

const POINT = "complexity-judge";
const MODE = "complexity";
const S2_KEY = "s2_architecture";
const S2 = "S2-architecture";
const S0 = "S0-undecidable";
// The decisions that may carry a stage-complexity input: this point's own, then detail-skip's.
const INPUT_POINTS = Object.freeze([POINT, "detail-skip"]);

// The rubric-root checkout's complexity-judge entry, adapter and gate.
function complexityParts(rubricRoot) {
  const { registryEntry } = require(path.join(rubricRoot, "hooks", "lib", "jev", "registry.js"));
  const { applyGate } = require(path.join(rubricRoot, "hooks", "lib", "jev", "two-stage", "gate.js"));
  const entry = registryEntry(POINT);
  if (!entry) throw new Error(`no ${POINT} entry in ${rubricRoot}`);
  return { entry, adapter: require(entry.adapter), applyGate };
}

// The text Jev and the LLM read: the judgment header lines added unless the input has them.
function stateOf(text, entry) {
  return hasPointLine(text) ? text : insertHeaderLines(text, POINT, entry.target);
}

// askJudge -> {status: "call-failed"} | {status, s2, undecidable, model}; the last non-blank
// line is read with the rubric root's parseSubagent.
function askJudge(rubricRoot, adapter, state) {
  const built = buildPrompt(rubricRoot, state, COMPLEXITY_JUDGE);
  const fm = typeof adapter.frontmatterModel === "function" ? adapter.frontmatterModel() : "unknown";
  const model = fm === "unknown" ? built.model : fm;
  const raw = callClaude(built.prompt, model);
  if (raw === null) return { status: "call-failed", model };
  const lines = raw.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  const parsed = adapter.parseSubagent(lines.length ? lines[lines.length - 1] : "");
  const ids = typeof parsed.csv === "string" ? parsed.csv.split(",").map((s) => s.trim()) : [];
  return { status: parsed.status, s2: ids.includes(S2), undecidable: parsed.status !== "ok" || ids.includes(S0), model };
}

const itemsOf = (p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { p: v }]));
const runKey = (sha, run) => `${sha}\u0000${run}`;

// One run's verdict: {fields} for the row, or {failed: "jev" | "llm"}.
async function judgeRun(ctx, it, state) {
  const { parts, client, opts } = ctx;
  const j = await client.ask(parts.entry, parts.adapter, state);
  if (j.status !== "ok") return { failed: "jev", why: `Jev ${j.status}` };
  const policy = { confidence_threshold_by_answer: parts.entry.confidence_threshold_by_answer, short_circuit_answer: parts.entry.short_circuit_answer };
  const gate = parts.applyGate(itemsOf(j.p), policy);
  const base = { jev_p_s2: j.p[S2_KEY], retry: 0, s0: false, unresolved: false, model: null };
  if (Object.prototype.hasOwnProperty.call(gate.adopted, S2_KEY)) return { fields: Object.assign(base, { adopted_by: "jev", s2: gate.adopted[S2_KEY] }) };
  const adoptedBy = gate.short_circuited ? "short-circuit-llm" : "llm";
  let a = askJudge(opts.rubricRoot, parts.adapter, state);
  if (a.status === "call-failed") return { failed: "llm", why: "claude call failed" };
  let retry = 0;
  if (it.label === "s2-needed" && a.undecidable) {
    retry = 1;
    a = askJudge(opts.rubricRoot, parts.adapter, state);
    if (a.status === "call-failed") return { failed: "llm", why: "claude call failed on retry" };
  }
  return { fields: Object.assign(base, {
    adopted_by: adoptedBy, s2: a.s2, s0: a.undecidable, unresolved: retry === 1 && a.undecidable, retry, model: a.model,
  }) };
}

async function runComplexity(opts, overrides, out) {
  const parts = complexityParts(opts.rubricRoot);
  const labels = readLabels(opts.labels, COMPLEXITY_LABELS);
  const { items, counts } = selectInputs(opts, labels.rows, { rebuild: true, points: INPUT_POINTS });
  const ctx = { parts, client: jevClient(overrides), opts };
  const done = new Set(readRows(opts.out).filter((r) => r.mode === MODE).map((r) => runKey(r.input_sha256, r.run)));
  const tally = { runs_appended: 0, jev_failed: 0, llm_failed: 0 };
  for (const it of items) {
    const state = stateOf(it.text, parts.entry);
    for (let run = 1; run <= opts.runs; run++) {
      if (done.has(runKey(it.sha256, run))) continue;
      const v = await judgeRun(ctx, it, state);
      if (v.failed) {
        tally[`${v.failed}_failed`]++;
        out.err(`jev-replay: ${v.why} for ticket ${it.ticket} run ${run}`);
        continue;
      }
      appendRow(opts.out, Object.assign({
        labels_sha256: labels.sha256, input_sha256: it.sha256, ticket: it.ticket, session: it.session, stage: it.stage,
        label: it.label, mode: MODE, point: POINT, run, source: it.source,
      }, v.fields));
      tally.runs_appended++;
    }
  }
  out.kv("labels_sha256", labels.sha256);
  out.kv("stage", opts.stage);
  out.kv("inputs", items.length);
  for (const [k, v] of Object.entries(counts)) out.kv(k, v);
  for (const [k, v] of Object.entries(tally)) out.kv(k, v);
  return tally.jev_failed + tally.llm_failed > 0 ? 1 : 0;
}

module.exports = { POINT, MODE, INPUT_POINTS, complexityParts, stateOf, askJudge, judgeRun, runComplexity };
