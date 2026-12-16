"use strict";
// Shared fixture of the #3280 directive-ledger tests: sidecar read/seed, a held lock, stub payloads,
// hook inputs and parallel child drivers. The modules under test are required lazily (lib(name)), so a
// module that does not exist yet fails only the test that needs it.

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SIDECAR = "conv-lang-reinject.json";
const libPath = (name) => path.join(ROOT, "hooks", "lib", name);
const lib = (name) => require(libPath(name));

const ctlDir = (sid) => path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.control`);
const carPath = (sid, suffix = SIDECAR) => path.join(ctlDir(sid), suffix);

function readCar(sid, suffix = SIDECAR) {
  try { return JSON.parse(fs.readFileSync(carPath(sid, suffix), "utf8")); } catch (_e) { return null; }
}

function seedCar(sid, obj, suffix = SIDECAR) {
  fs.mkdirSync(ctlDir(sid), { recursive: true });
  fs.writeFileSync(carPath(sid, suffix), typeof obj === "string" ? obj : JSON.stringify(obj));
}

// holdLock(sid) -> release(): a fresh lock file owned by this (live) process, so withLock waits on it
// well past the ledger's LOCK_WAIT_MS.
function holdLock(sid, suffix = SIDECAR) {
  fs.mkdirSync(ctlDir(sid), { recursive: true });
  const p = `${carPath(sid, suffix)}.lock`;
  fs.writeFileSync(p, `${process.pid}.heldbytest`);
  return () => { try { fs.unlinkSync(p); } catch (_e) { /* already gone */ } };
}

let seq = 0;
const newSid = (tag) => `f3280-${tag}-${process.pid}-${++seq}`;

// input(sid, id, extra) -> a main-session PostToolUse hook input for one tool call.
function input(sid, id, transcript, extra = {}) {
  return Object.assign({ session_id: sid, hook_event_name: "PostToolUse", tool_name: "Bash",
    tool_use_id: id, transcript_path: transcript }, extra);
}

// stubs(opts) -> {CONV, ONCE, calls}: payloads that count how often active / render run.
function stubs(opts = {}) {
  const calls = { convActive: 0, onceActive: 0, onceRender: 0 };
  const CONV = { name: "conv-lang", active: () => { calls.convActive++; return opts.convActive !== false; },
    render: () => "CONV-TEXT" };
  const ONCE = { name: "pm", once: true,
    active: () => {
      calls.onceActive++;
      if (opts.onceActiveThrows) throw new Error("active failed");
      return opts.onceActive !== false;
    },
    render: () => {
      calls.onceRender++;
      if (opts.onceThrows) throw new Error("render failed");
      return opts.onceText === undefined ? "PM-TEXT" : opts.onceText;
    } };
  return { CONV, ONCE, calls };
}

// runSeq(run, sid, transcript, ids, payloads) -> the run() result of each id in order.
const runSeq = (run, sid, transcript, ids, payloads) => ids.map((id) => run(input(sid, id, transcript), payloads));
const ids = (prefix, from, to) => Array.from({ length: to - from + 1 }, (_v, i) => `${prefix}${from + i}`);

// The child driver: waits for a shared start time, then calls settleReinject or run once.
const DRIVER = `
const [, , mode, dir, sid, id, goAt, transcript] = process.argv;
while (Date.now() < Number(goAt)) { /* align the start of every child */ }
const input = { session_id: sid, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: id, transcript_path: transcript };
let out;
if (mode === "settle") out = require(dir + "/directive-ledger.js").settleReinject(input, {});
else out = require(dir + "/periodic-reinject.js").run(input, [{ name: "pm", once: true, active: () => true, render: () => "PM-TEXT" }]);
process.stdout.write(JSON.stringify(out === undefined ? null : out));
`;

// parallel(mode, sid, idList, transcript, cwd) -> Promise<[{code, out, err}]>, all children started together.
function parallel(mode, sid, idList, transcript, cwd) {
  const goAt = Date.now() + 1500;
  const env = Object.assign({}, process.env, { CONV_LANG: "english" });
  delete env.CLAUDE_CODE_SESSION_ID;
  const dir = path.join(ROOT, "hooks", "lib").replace(/\\/g, "/");
  return Promise.all(idList.map((id) => new Promise((resolve) => {
    const c = spawn(process.execPath, ["-e", DRIVER, "--", "eval", mode, dir, sid, id, String(goAt), transcript], { env, cwd });
    let out = "";
    let err = "";
    c.stdout.on("data", (d) => { out += d; });
    c.stderr.on("data", (d) => { err += d; });
    const kill = setTimeout(() => c.kill(), 30000);
    c.on("close", (code) => { clearTimeout(kill); resolve({ code, out, err }); });
  })));
}

module.exports = { ROOT, SIDECAR, lib, libPath, ctlDir, carPath, readCar, seedCar, holdLock, newSid, input, stubs,
  runSeq, ids, parallel };
