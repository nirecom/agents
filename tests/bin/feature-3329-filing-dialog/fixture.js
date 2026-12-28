"use strict";
// Shared fixture of tests/bin/feature-3329-filing-{dialog,flow}.js: survey, final and notes files, and
// the dialog and gate scripts run as real processes. The caller runs harness isolate() first.
// The session id reaches bin/filing-approval-dialog through CLAUDE_CODE_SESSION_ID, as for other scripts.

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { gitInit } = require("../../lib/harness");
const W = require("../../hooks/feature-3329-filing/world");

const DIALOG = path.join(W.ROOT, "bin", "filing-approval-dialog");
const GATE = path.join(W.ROOT, "bin", "finding-filing-gate");
const TRIAGE = path.join(W.ROOT, "bin", "worktree-notes-triage.js");
const EMPTY_ROOT = path.join(W.SCRATCH, "empty-root");
fs.mkdirSync(EMPTY_ROOT);
let counter = 0;

function envOf(sid, extra) {
  const env = {
    ...process.env, JEV: "off", CONV_LANG: "english", AGENTS_MAIN_ROOT: EMPTY_ROOT,
    CLAUDE_TRANSCRIPT_BASE_DIR: path.join(W.SCRATCH, "transcripts"), AGENTS_STATE_DIR: path.join(W.SCRATCH, "agents-state"), ...extra,
  };
  delete env.NODE_OPTIONS;
  delete env.CLAUDE_CODE_SESSION_ID;
  if (sid) env.CLAUDE_CODE_SESSION_ID = sid;
  return env;
}
function node(args, { sid, env, cwd = W.SCRATCH } = {}) {
  const r = spawnSync(process.execPath, args, { cwd, env: envOf(sid, env), encoding: "utf8", timeout: 60000 });
  return { status: r.status, stdout: String(r.stdout || ""), stderr: String(r.stderr || "") };
}

// --- artifacts ---------------------------------------------------------------------------------
const scratch = (name) => path.join(W.SCRATCH, `${++counter}-${name}`);
function writeFile(name, text) {
  const file = scratch(name);
  fs.writeFileSync(file, text);
  return file;
}
// survey(title) — a MEDIUM proposal, so G0 never passes it without an approval.
function survey(title) {
  const proposal = { title, severity: "medium", body: `## Background\nSummary of ${title}.\n` };
  return writeFile("survey.json", JSON.stringify({ ...proposal, proposal }));
}
// finalOf(claim, over) — the reviewed artifact; like the real one it carries no `proposal`.
function finalOf(claim, { verdict = "none", surveyVerdict = verdict, reviewVerdict = verdict, status = "upheld" } = {}) {
  const sha = crypto.createHash("sha256").update(fs.readFileSync(claim)).digest("hex");
  return writeFile("final.json", JSON.stringify({
    verdict, target: null, children: [], related: [], survey: { verdict: surveyVerdict },
    review: { status, verdict: reviewVerdict, severity: "medium", worth_filing: true, proposal_sha256: sha, artifact_path: claim },
  }));
}
// finding(title) -> {title, claim, final}
function finding(title) {
  const claim = survey(title);
  return { title, claim, final: finalOf(claim) };
}
const keyArgs = (keys = []) => keys.flatMap((k) => ["--finding-key", k]);

// --- dialog script -----------------------------------------------------------------------------
const confirmArgs = (f, { reasons = "G0", keys, unjudged } = {}) => ["confirm-gate", "--final", f.final, "--claim", f.claim, "--reasons", reasons, ...keyArgs(keys), ...(unjudged ? ["--text-unjudged"] : [])];
const itemArgs = (f, { keys, unjudged } = {}) => ["final-list-item", "--claim", f.claim, ...keyArgs(keys), ...(unjudged ? ["--text-unjudged"] : [])];
const blockingArgs = (title) => ["blocking-file", "--title", title];
const runDialog = (sid, args, env) => node([DIALOG, ...args], { sid, env });
function startDialog(sid, args) {
  const child = spawn(process.execPath, [DIALOG, ...args], { cwd: W.SCRATCH, env: envOf(sid), stdio: "ignore" });
  return new Promise((resolve) => child.on("close", resolve));
}
const issuedRows = (sid) => W.rows(sid, null, W.ISSUED);
// dialog(sid, args, env) -> {payload, entry}: what the script printed and the issued record it left.
function dialog(sid, args, env) {
  const r = runDialog(sid, args, env);
  assert.strictEqual(r.status, 0, `${args[0]}: exit 0 (${r.stderr.slice(0, 400)})`);
  return { payload: JSON.parse(r.stdout), entry: issuedRows(sid).at(-1) };
}

// --- notes and the consulted list --------------------------------------------------------------
// notes(titles) -> {file, dir, keys: {<title>: finding key}}
function notes(titles) {
  const dir = scratch("notes");
  fs.mkdirSync(dir);
  gitInit(dir);
  const file = path.join(dir, "WORKTREE_NOTES.md");
  fs.writeFileSync(file, `# Worktree Notes\n\n## BugsFound\n${titles.map((t) => `- ${t} <!-- severity: medium --> <!-- pr-scope: other -->`).join("\n")}\n`);
  const { findingKey } = require(path.join(W.ROOT, "hooks", "lib", "finding-approval.js"));
  return { file, dir, keys: Object.fromEntries(titles.map((t) => [t, findingKey("BugsFound", t)])) };
}
const consult = (n, sid, verb, args = [], env) => node([TRIAGE, "consult", verb, n.file, "--session", sid, ...args], { cwd: n.dir, env });
// decide(n, sid, groups) — prepare and resolve; groups are title arrays, one title = a single item.
function decide(n, sid, groups) {
  const self = path.join(n.dir, "self.txt");
  const line = (g) => (g.length > 1 ? `group ${g.map((t) => n.keys[t]).join("+")} class=filing-flow` : `single ${n.keys[g[0]]}`);
  fs.writeFileSync(self, `${["[peer-ack v1]", ...groups.map(line)].join("\n")}\n`);
  for (const [verb, args] of [["prepare", ["--closes", ""]], ["resolve", ["--self-file", self]]]) {
    const r = consult(n, sid, verb, args);
    assert.strictEqual(r.status, 0, `premise: consult ${verb} (${r.stdout}${r.stderr})`);
  }
}
const lastLine = (text) => text.trim().split(/\r?\n/).at(-1);
// listDialog(n, sid, groups, env) -> {payload, entry} of the whole final list.
function listDialog(n, sid, groups, env) {
  decide(n, sid, groups);
  const r = consult(n, sid, "dialog", [], env);
  assert.strictEqual(r.status, 0, `consult dialog: exit 0 (${r.stderr.slice(0, 400)})`);
  const printed = JSON.parse(lastLine(r.stdout));
  return { payload: { questions: printed.questions, metadata: printed.metadata }, entry: issuedRows(sid).at(-1) };
}

// --- G0 ----------------------------------------------------------------------------------------
// g0(sid, f, {keys, env}) -> {verdict, unjudged}
function g0(sid, f,{ keys, env } = {}) {
  const r = node([GATE, "--session", sid, "--review", f.final, "--claim", f.claim, ...keyArgs(keys)], { env });
  assert.strictEqual(r.status, 0, `finding-filing-gate: exit 0 (${r.stderr.slice(0, 400)})`);
  const m = /^g0: (\S+)/m.exec(r.stdout);
  assert.ok(m, `a g0 line (${r.stdout})`);
  return { verdict: m[1], unjudged: /^text: unjudged\s*$/m.test(r.stdout) };
}

module.exports = {
  W, writeFile, scratch, survey, finalOf, finding, confirmArgs, itemArgs, blockingArgs, runDialog, startDialog, issuedRows, dialog,
  notes, consult, decide, listDialog, g0,
};
