"use strict";
// tests-frontmatter check (#2507 D7): the frontmatter, case-marker, required-runner (#2863),
// language-match, prose-read (#1452) and TL3 declaration (#3333) gates of staged tests/ files, in
// process and in that order; the first gate that blocks ends the check, as the bash hook's
// `|| exit 1` chain did. Each gate lives in tests-frontmatter/.

const R = require("../../lib/test-gates/registry");
const { gate: frontmatter } = require("./tests-frontmatter/frontmatter-gate");
const { gate: caseMarkers } = require("./tests-frontmatter/case-markers-gate");
const { gate: testRunner } = require("./tests-frontmatter/test-runner-gate");
const { gate: languageMatch } = require("./tests-frontmatter/language-match-gate");
const { gate: proseRead } = require("./tests-frontmatter/prose-read-gate");
const { gate: tl3DeclaredSettings } = require("./tests-frontmatter/tl3-declared-settings-gate");

const GATES = [frontmatter, caseMarkers, testRunner, languageMatch, proseRead, tl3DeclaredSettings];
// Full-report row names, in the order of GATES.
const GATE_NAMES = ["frontmatter", "case-markers", "test-runner", "language-match", "prose-read", "tl3-declared-settings"];

// The gates' own wording for a judgement they had to skip or leave incomplete.
const INFRA = /\(commit continues\)|check skipped for it|\(fail-open\)/;

// reportRow(name, gate, args) — one full-report row per gate (#3085). A blocking gate prints its
// violations on stdout up to the first empty line; the guidance follows it.
function reportRow(name, gate, args) {
  const row = { name: `tests-frontmatter/${name}`, violations: [], unconfirmed: [] };
  try {
    const r = gate(args);
    const texts = r.messages.filter((m) => m.stream === "stdout").map((m) => m.text.trimEnd());
    const end = texts.indexOf("");
    if (r.block) row.violations = texts.slice(0, end < 0 ? texts.length : end).filter((t) => !t.startsWith("WARN:")).map((text) => ({ text }));
    row.unconfirmed = r.messages.filter((m) => m.stream === "stderr" && INFRA.test(m.text)).map((m) => m.text);
  } catch (e) {
    row.unconfirmed = [String((e && e.message) || e)];
  }
  return row;
}

// A merge-narrowed list is widened back to every staged path: the gates judge a merge against both
// parents themselves (#2812), so a file taken whole from MERGE_HEAD passes as an existing one.
async function run({ context, snapshot, files, narrowed = false }) {
  const all = narrowed ? await snapshot.files() : files || [];
  return R.withEnv(context.env || process.env, () => {
    if (context.fullReport) {
      const report = GATES.map((g, i) => reportRow(GATE_NAMES[i], g, { context, snapshot, files: all }));
      return { verdict: "pass", messages: [], details: { report } };
    }
    const messages = [];
    for (const g of GATES) {
      const r = g({ context, snapshot, files: all });
      messages.push(...r.messages);
      if (r.block) return { verdict: "block", messages };
    }
    return { verdict: "pass", messages };
  });
}

module.exports = { run };
