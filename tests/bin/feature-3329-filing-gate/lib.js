"use strict";
// Shared helpers of tests/bin/feature-3329-filing-gate.js: claim and review files, the G0 runner, the
// stand-in Jev server and hand-written record rows. The entry runs harness isolate() first.

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const W = require("../../hooks/feature-3329-filing/world");

const G0 = path.join(W.ROOT, "bin", "finding-filing-gate");
const FS_GATE = path.join(W.ROOT, "tests", "hooks", "feature-3329-filing", "fs-gate.js");
const HIGH_BODY = "Crash on save.\n\n## Severity\nHIGH — data loss on every save of a CRLF file";
let counter = 0;
const newPath = (stem) => path.join(W.SCRATCH, `${stem}-${++counter}`);

// --- claim and review --------------------------------------------------------------------------
// scene(title, {severity, body, status, reviewSeverity}) — the --claim and --review files of one finding.
function scene(title, { severity = "MEDIUM", body = `${title} (details).`, status = "upheld", reviewSeverity = severity } = {}) {
  const claim = newPath("claim.json");
  const review = newPath("review.json");
  const proposal = { title, severity, body };
  fs.writeFileSync(claim, JSON.stringify({ proposal, ...proposal }));
  const sha = crypto.createHash("sha256").update(fs.readFileSync(claim)).digest("hex");
  const row = { status, proposal_sha256: sha };
  if (reviewSeverity) row.severity = reviewSeverity;
  fs.writeFileSync(review, JSON.stringify({ verdict: "none", survey: { verdict: "none" }, review: row }));
  return { claim, review };
}
const highAuto = (title) => scene(title, { severity: "HIGH", body: HIGH_BODY });
const highNoEvidence = (title) => scene(title, { severity: "HIGH", body: "Crash on save." });
const highUnjudged = (title) => scene(title, { severity: "HIGH", body: HIGH_BODY, status: "invalid", reviewSeverity: null });

// --- the stand-in Jev server -------------------------------------------------------------------
let server = null;
function jev() {
  if (server) return server;
  const portFile = newPath("jev-port");
  const log = newPath("jev-log");
  const child = spawn(process.execPath, [path.join(__dirname, "jev-server.js"), portFile, log], { cwd: W.SCRATCH, stdio: "ignore" });
  child.unref();
  const idle = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 1000 && !fs.existsSync(portFile); i++) Atomics.wait(idle, 0, 0, 10);
  assert.ok(fs.existsSync(portFile), "the stand-in Jev server starts");
  server = { child, log, url: `http://127.0.0.1:${fs.readFileSync(portFile, "utf8")}` };
  return server;
}
const stop = () => { if (server) server.child.kill("SIGKILL"); };
function requests() {
  if (!server || !fs.existsSync(server.log)) return [];
  return fs.readFileSync(server.log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}
// asked(fn) — the requests the server got while fn ran.
function asked(fn) {
  const before = requests().length;
  fn();
  return requests().slice(before);
}

// --- running G0 --------------------------------------------------------------------------------
// opts: {jev: use the stand-in server, httpTimeout: ms, gates: fs-gate rules}. The default timeout is the
// longest one hooks/lib/jev/test-overrides.js accepts, so that no "confirm" comes from a slow machine;
// only a case that wants the timeout passes TIMES_OUT.
const TIMES_OUT = { jev: true, httpTimeout: 1500 };
function envFor({ jev: on = false, httpTimeout = 12000, gates } = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^(JEV|TYPESAFE_)/.test(k) || k === "NODE_OPTIONS" || k === "CLAUDE_CODE_SESSION_ID") delete env[k];
  }
  env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(W.SCRATCH, "transcripts");
  env.AGENTS_STATE_DIR = newPath("agents-state");
  fs.mkdirSync(env.AGENTS_STATE_DIR);
  if (on) {
    Object.assign(env, { JEV: "on", TYPESAFE_API_KEY: "jev-test-sentinel-key-2460", JEV_BASE_URL: jev().url });
    env.JEV_HTTP_TIMEOUT_MS = String(httpTimeout);
  } else env.JEV = "off";
  if (gates) env.F3329_FS_GATE = JSON.stringify(gates);
  return env;
}
function argsOf(sid, files, keys, gates) {
  const args = [G0, "--session", sid, "--review", files.review];
  if (files.claim) args.push("--claim", files.claim);
  for (const k of keys) args.push("--finding-key", k);
  return gates ? ["-r", FS_GATE, ...args] : args;
}
function resultOf(status, stdout, stderr) {
  assert.strictEqual(status, 0, `finding-filing-gate exits 0 (${stderr.slice(0, 300)})`);
  const verdict = /^g0: (.*)$/m.exec(stdout);
  const why = /^reason: (.*)$/m.exec(stdout);
  return { g0: verdict ? verdict[1].trim() : "", reason: why ? why[1] : "", unjudged: /^text: unjudged\s*$/m.test(stdout) };
}
// g0(sid, files, keys, opts) -> { g0, reason, unjudged }.
function g0(sid, files, keys = [], opts = {}) {
  const r = spawnSync(process.execPath, argsOf(sid, files, keys, opts.gates), { env: envFor(opts), cwd: W.SCRATCH, encoding: "utf8", timeout: 60000 });
  return resultOf(r.status, String(r.stdout || ""), String(r.stderr || ""));
}
// startG0 — the same as a background process: done resolves with its result, judgments() reads what
// this run recorded about its Jev answers.
function startG0(sid, files, keys = [], opts = {}) {
  const env = envFor(opts);
  const child = spawn(process.execPath, argsOf(sid, files, keys, opts.gates), { env, cwd: W.SCRATCH, stdio: ["ignore", "pipe", "pipe"] });
  const judgments = () => {
    const file = path.join(env.AGENTS_STATE_DIR, "logs", "jev-decisions.jsonl");
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  };
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { err += d; });
  const closed = new Promise((resolve) => child.on("close", (status) => resolve(status)));
  return { child, closed, judgments, done: closed.then((status) => resultOf(status, out, err)) };
}
async function waitUntil(probe, running, what) {
  let ended = false;
  running.closed.then(() => { ended = true; });
  for (let i = 0; i < 1500 && !ended; i++) {
    if (probe()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  running.child.kill();
  assert.fail(`G0 never reached: ${what}`);
}
// heldBeforeAppend(sid, files) — G0 stopped just before it appends to the approval record.
async function heldBeforeAppend(sid, files, keys = []) {
  const rule = W.gate("append", "before", W.APPROVAL, { hold: true });
  const running = startG0(sid, files, keys, { gates: [rule] });
  await waitUntil(() => fs.existsSync(`${rule.wait}.ready`), running, "the append of its used row");
  return { resume: () => { fs.writeFileSync(`${rule.wait}.go`, ""); return running.done; } };
}
const failingAppend = () => [W.gate("append", "before", W.APPROVAL, { fail: "EPERM" })];

// --- records -----------------------------------------------------------------------------------
const HOUR = 3600 * 1000;
const usedIds = (sid) => W.rows(sid, "used").map((r) => r.record_id);
// put(sid, records) — a session whose rows are written by hand: only for ages, orders and pairs of
// records the hooks cannot make inside one test. Each record is {type, keys, ageMs, …}.
function put(sid, records) {
  const id = crypto.randomBytes(8).toString("hex");
  fs.mkdirSync(path.dirname(W.fileOf(sid, W.PROMPT)), { recursive: true });
  fs.writeFileSync(W.fileOf(sid, W.PROMPT), JSON.stringify({ id }));
  return records.map(({ ageMs = 0, keys = null, dialog_id = null, ...rest }) => {
    const at = new Date(Date.now() - ageMs).toISOString();
    const record = { id: crypto.randomBytes(8).toString("hex"), dialog_id, keys, slots: keys ? keys.length : 1, at, ...rest };
    const row = { prompt_id: id, at };
    if (rest.type === "askuser-answer" || dialog_id) Object.assign(row, { event: "answer", tool_use_id: W.newToolUseId(), records: [record] });
    else Object.assign(row, { event: "prompt", record });
    W.appendRow(sid, W.APPROVAL, row);
    return record.id;
  });
}
// said(title, text, over) — a hand-written utterance about one finding, as the answer hook writes it.
const said = (title, text, over) => ({
  type: "utterance", via: "dialog-text", dialog_id: W.CONFIRM, keys: [[W.titleKey(title)]], text, context: `File this finding: ${title}?`,
  items: [{ title, keys: [W.titleKey(title)] }], ...over,
});

module.exports = {
  W, HOUR, TIMES_OUT, scene, highAuto, highNoEvidence, highUnjudged, jev, stop, requests, asked, g0, startG0, waitUntil,
  heldBeforeAppend, failingAppend, usedIds, put, said, newPath,
};
