"use strict";
// bin/lib/jev-replay/rubric-mode.js — mode rubric (#2985 D5): the detail-skip inputs of one
// stage that carry a decidable label, sent to Jev once and, when a key falls in the delegated
// band, to `claude -p` once per run. The registry entry, its adapter (questions, answer mapping,
// parseSubagent), the gate and the rubric text all come from the --rubric-root checkout, so a
// before / after comparison differs only in that checkout. Results go to the output JSONL.

const fs = require("fs");
const path = require("path");

const { parseLabels } = require("./labels");
const { hasPointLine, insertHeaderLines, loadDecisions, checkDecision, sha256 } = require("./inputs");
const { readRows, pendingRuns, appendRow } = require("./results");
const { jevClient } = require("./jev");
const { askLlm } = require("./llm");
const { rebuildInput } = require("./rebuild");

const POINT = "detail-skip";
const VARIANT = "rubric";

// The rubric-root checkout's own parts: registry entry, adapter and gate.
function rubricParts(rubricRoot) {
  const { registryEntry } = require(path.join(rubricRoot, "hooks", "lib", "jev", "registry.js"));
  const { applyGate } = require(path.join(rubricRoot, "hooks", "lib", "jev", "two-stage", "gate.js"));
  const entry = registryEntry(POINT);
  if (!entry) throw new Error(`no ${POINT} entry in ${rubricRoot}`);
  return { entry, adapter: require(entry.adapter), applyGate };
}

function readLabels(file, allowed) {
  const bytes = fs.readFileSync(file);
  return { rows: parseLabels(bytes.toString("utf8"), allowed), sha256: sha256(bytes) };
}

// selectInputs(opts, {rebuild}) -> {items, counts}: the stage's labelled inputs. Undecidable
// labels are counted and not run; a recorded input must match its sha256; stage complexity has
// no record to match, so its input is rebuilt when `rebuild` is set and counted otherwise.
// `points`: the judgment points whose decisions may carry the input (mode complexity reads both).
function selectInputs(opts, labelRows, { rebuild, points = [POINT] }) {
  const counts = { labelled: 0, undecidable: 0, sha256_mismatch: 0, missing: 0, no_record: 0, rebuilt: 0, rebuild_failed: 0, rebuild_pending: 0 };
  const items = [];
  const seen = new Set();
  const { decisions } = loadDecisions(opts.log);
  const decisionOf = (l) => decisions.find((r) => points.includes(r.point) && r.stage === l.stage && r.ticket === l.ticket) || null;
  for (const l of labelRows) {
    if (l.stage !== opts.stage) continue;
    counts.labelled++;
    if (l.label === "undecidable") { counts.undecidable++; continue; }
    const r = decisionOf(l);
    let got;
    if (r) {
      const c = checkDecision(r);
      if (!c.ok) { counts[c.reason === "sha256-mismatch" ? "sha256_mismatch" : "missing"]++; continue; }
      got = { text: c.text, sha256: c.sha256, source: "record" };
    } else if (opts.stage !== "complexity") {
      counts.no_record++;
      continue;
    } else if (!rebuild) {
      counts.rebuild_pending++;
      continue;
    } else {
      const b = rebuildInput(l.session, l.ticket);
      if (!b.ok) { counts.rebuild_failed++; continue; }
      counts.rebuilt++;
      got = { text: b.text, sha256: b.sha256, source: "rebuilt" };
    }
    if (seen.has(got.sha256)) continue;
    seen.add(got.sha256);
    items.push(Object.assign({ ticket: l.ticket, session: l.session, stage: l.stage, label: l.label }, got));
  }
  return { items, counts };
}

const itemsOf = (p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { p: v }]));

// The text the LLM reads: the judgment header lines added unless the input already has them.
function llmText(text) {
  return hasPointLine(text) ? text : insertHeaderLines(text, POINT, "detail");
}

async function runRubric(opts, overrides, out) {
  const parts = rubricParts(opts.rubricRoot);
  const labels = readLabels(opts.labels);
  const { items, counts } = selectInputs(opts, labels.rows, { rebuild: true });
  const client = jevClient(overrides);
  const policy = { confidence_threshold_by_answer: parts.entry.confidence_threshold_by_answer, short_circuit_answer: parts.entry.short_circuit_answer };
  const tally = { runs_appended: 0, jev_failed: 0, llm_failed: 0 };
  for (const it of items) {
    const pending = pendingRuns(opts.out, [{ input_sha256: it.sha256, variant: VARIANT }], opts.runs);
    if (pending.length === 0) continue;
    // D8: Jev is asked once per input, as production asks once; every run reuses that p.
    const prior = readRows(opts.out).find((x) => x.input_sha256 === it.sha256 && x.variant === VARIANT && x.mode === "rubric");
    let p = prior ? prior.p : null;
    if (!p) {
      const j = await client.ask(parts.entry, parts.adapter, it.text);
      if (j.status !== "ok") { tally.jev_failed++; out.err(`jev-replay: Jev ${j.status} for ticket ${it.ticket}`); continue; }
      p = j.p;
    }
    const gate = parts.applyGate(itemsOf(p), policy);
    for (const pr of pending) {
      let llm = null;
      if (gate.delegated.length > 0) {
        llm = askLlm(opts.rubricRoot, parts.adapter, llmText(it.text), parts.entry.target);
        if (llm.status === "call-failed") { tally.llm_failed++; out.err(`jev-replay: claude call failed for ticket ${it.ticket} run ${pr.run}`); continue; }
      }
      appendRow(opts.out, {
        input_sha256: it.sha256, ticket: it.ticket, session: it.session, stage: it.stage, point: POINT,
        mode: "rubric", variant: VARIANT, run: pr.run, source: it.source, labels_sha256: labels.sha256,
        p, delegated: gate.delegated, llm,
      });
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

module.exports = { POINT, VARIANT, rubricParts, readLabels, selectInputs, runRubric };
