"use strict";
// agents-repo-gates check (#2507, D7): runs each registry gate's CLI module in process, in order,
// with a section marker per gate. rc 0 is clean, rc 1/2 blocks with the gate's report, and any
// other outcome (missing module, throw, other rc) fails closed. Wording is the former bash lib's.
// A full report (#3085) runs every gate and returns one row each instead of stopping at the first.
// readStaged hands a gate the snapshot's staged blobs; a gate that ignores it reads git itself.

const path = require("path");
const { marker, out, err, linesOf } = require("../output");
const { fromCfg, captureStreams, violationRow } = require("../lib/support");
const { AGENTS_REPO_GATES } = require("../registry");
const { staleBaseAdvice } = require("../stale-base");

const FAIL_CLOSED = "Commit blocked: the agents-repo gate fails closed. Emergency bypass: git commit --no-verify";
const RULES_MD = /^rules\/.*\.md$/;
const RULES_POLICY = "hooks/lib/rules-injection-policy.js";

function extraArgs(gate, files) {
  if (gate.module === "bin/lib/check-on-demand-rules.js") return files.filter((f) => RULES_MD.test(f) || f === RULES_POLICY);
  // The checker itself holds back the format axes for rules/*.md and tests/; the retired-token axis needs them.
  if (gate.module === "bin/lib/check-migration-blocks.js") return files;
  return [];
}

// judgeGate(...) -> { rc: 0 } clean, { rc: 1 | 2, lines, cap } violation, or { broken: lines } without a verdict.
async function judgeGate(gate, context, files, snapshot, narrowed) {
  const at = path.join(context.cfgDir, gate.module);
  let mod;
  try {
    mod = fromCfg(context.cfgDir, gate.module);
    if (!mod || typeof mod.run !== "function") throw new Error("no run() export");
  } catch (e) {
    return { broken: [`pre-commit: ${gate.cliPath} missing or not runnable (${String((e && e.message) || e).split(/\r?\n/)[0]}) at ${at}.`] };
  }
  const cap = captureStreams();
  let rc;
  try {
    const readStaged = snapshot ? (rel) => snapshot.content(rel) : null;
    const stagedPaths = narrowed ? files : null;
    rc = await mod.run({ argv: [...gate.args, ...extraArgs(gate, files)], cwd: context.repoTop, env: context.env || process.env, stdout: cap.stdout, stderr: cap.stderr, readStaged, stagedPaths });
  } catch (e) {
    return { broken: [...linesOf(cap.text()), `pre-commit: ${gate.cliPath} failed (${(e && e.message) || e}).`] };
  }
  if (rc === 0) return { rc };
  if (rc === 1 || rc === 2) return { rc, lines: linesOf(cap.text()), cap };
  return { broken: [...linesOf(cap.text()), `pre-commit: ${gate.cliPath} rc=${rc} is not a verdict (0 clean, 1 or 2 violation).`] };
}

function blockMessages(gate, judged, advice) {
  if (judged.broken) return [...judged.broken.map(err), err(FAIL_CLOSED)];
  const messages = [...judged.lines.map(out), out(""), out(`Commit blocked: ${gate.what} (checker rc=${judged.rc}).`)];
  if (gate.doc) messages.push(out(`See ${gate.doc}.`));
  return [...messages, ...advice.map(out)];
}

// A gate that blocked without a line of its own still needs one to count as a violation. At rc 2 the
// error line is the only clue, so every line counts.
function rowOf(gate, judged, advice) {
  if (judged.broken) return { name: gate.name, violations: [], unconfirmed: judged.broken };
  if (judged.rc === 1) return { name: gate.name, ...violationRow(judged.cap, gate.what), advice };
  const lines = judged.lines.filter((l) => l.trim() !== "");
  if (lines.length === 0) lines.push(gate.what);
  return { name: gate.name, violations: lines.map((text) => ({ text })), advice };
}

async function run({ context, snapshot, files, narrowed = false }) {
  const rows = [];
  let stale;
  for (const gate of AGENTS_REPO_GATES) {
    marker(gate.name);
    const judged = await judgeGate(gate, context, files || [], snapshot, narrowed);
    if (judged.rc === 0) {
      rows.push({ name: gate.name, violations: [] });
      continue;
    }
    if (judged.lines && gate.mainCheckoutDependent && stale === undefined) stale = staleBaseAdvice(context);
    const advice = judged.lines && gate.mainCheckoutDependent && stale ? [stale] : [];
    if (!context.fullReport) return { verdict: "block", messages: blockMessages(gate, judged, advice) };
    rows.push(rowOf(gate, judged, advice));
  }
  return context.fullReport ? { verdict: "pass", messages: [], details: { report: rows } } : { verdict: "pass", messages: [] };
}

module.exports = { run, FAIL_CLOSED };
