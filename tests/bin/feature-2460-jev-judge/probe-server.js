"use strict";
// Long-lived node helper of the feature-2460-jev-judge fixtures (#2460), started once per test
// file by _lib.sh. It replaces the bash / timeout / node launch chain around each read of a check.
// A request is "<n>\0" plus n NUL-ended fields: <op> <6 env values> <op args...>; the reply is
// "<rc>\0<text>\0". Ops: probe (a read-only command of a probe script, in this process), run (a
// fresh node process for everything that queries, finalizes, sweeps or records), fixture, keyset,
// find, mtime. A failure of the server itself answers rc 125, which _lib.sh turns into a FAIL.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ENV_NAMES = ["AGENTS_STATE_DIR", "WORKFLOW_STATE_DIR", "WORKFLOW_PLANS_DIR", "AGENTS_MAIN_ROOT",
  "CLAUDE_PROJECT_DIR", "CLAUDE_TRANSCRIPT_BASE_DIR"];
const reply = process.stdout.write.bind(process.stdout);
const realExit = process.exit.bind(process);
const EXIT = Symbol("probe exit");
let envKey = null;

// The fixture dirs of the calling shell. A new fixture also drops the loaded modules, so a module
// that kept a path of the previous fixture can never answer for this one.
function applyEnv(values) {
  const key = values.join("\0");
  if (key === envKey) return;
  envKey = key;
  ENV_NAMES.forEach((n, i) => {
    if (values[i] === "") delete process.env[n];
    else process.env[n] = values[i];
  });
  for (const id of Object.keys(require.cache)) if (id !== __filename) delete require.cache[id];
}

// probe <script> <args...>: evaluate the probe script anew with these arguments, as a launch would.
async function probe([script, ...args]) {
  let text = "";
  let rc = null;
  const file = require.resolve(script);
  delete require.cache[file];
  process.argv = [process.argv[0], file, ...args];
  process.stdout.write = (s) => { text += s; return true; };
  process.exit = (code) => { if (rc === null) rc = code || 0; throw EXIT; };
  try {
    require(file);
  } catch (e) {
    if (e !== EXIT && rc === null) rc = 1;
  }
  await new Promise((resolve) => setImmediate(resolve));
  process.stdout.write = reply;
  process.exit = realExit;
  return [rc || 0, text];
}

// run <cwd> <out|-> <err|-> <err-all|-> <secs> <n> <n env edits: NAME=value or -NAME> <node args...>
function run([cwd, out, err, errAll, secs, n, ...rest]) {
  const env = Object.assign({}, process.env);
  for (const e of rest.slice(0, Number(n))) {
    if (e.startsWith("-")) delete env[e.slice(1)];
    else env[e.slice(0, e.indexOf("="))] = e.slice(e.indexOf("=") + 1);
  }
  const fdOut = out === "-" ? "pipe" : fs.openSync(out, "w");
  const fdErr = err === "-" ? "ignore" : fs.openSync(err, "w");
  const r = spawnSync(process.execPath, rest.slice(Number(n)), {
    cwd, env, stdio: ["ignore", fdOut, fdErr], timeout: Number(secs) * 1000, killSignal: "SIGKILL", windowsHide: true,
  });
  for (const fd of [fdOut, fdErr]) if (typeof fd === "number") fs.closeSync(fd);
  if (errAll !== "-" && err !== "-") fs.appendFileSync(errAll, fs.readFileSync(err));
  const timedOut = r.error && r.error.code === "ETIMEDOUT";
  return [timedOut ? 124 : r.status === null ? 125 : r.status, out === "-" ? String(r.stdout || "") : ""];
}

// fixture <dir> <template repo>: the directories of fx_new; proj is a copy of the template repo.
function fixture([dir, template]) {
  for (const d of ["state", "wf", "plans", "cfg", "cwd", "transcripts", "io"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.cpSync(template, path.join(dir, "proj"), { recursive: true });
  return [0, ""];
}

// keyset <csv>: lowercase, '-' -> '_', sorted, comma-joined.
function keyset([csv]) {
  return [0, csv.split(",").map((k) => k.toLowerCase().replace(/-/g, "_")).filter(Boolean).sort().join(",")];
}

// find <dir> <file|dir> <regex over the '/'-separated path>: the matching paths, one per line, sorted.
function find([dir, kind, pattern]) {
  const re = new RegExp(pattern);
  const hits = [];
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (_e) { return; }
    for (const e of entries) {
      const p = d + "/" + e.name;
      if ((kind === "dir" ? e.isDirectory() : e.isFile()) && re.test(p)) hits.push(p);
      if (e.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return [0, hits.sort().join("\n")];
}

// mtime <file>: mtimeMs, or "absent".
function mtime([file]) {
  return [0, fs.existsSync(file) ? String(fs.statSync(file).mtimeMs) : "absent"];
}

const OPS = { probe, run, fixture, keyset, find, mtime };

async function answer(fields) {
  const op = fields[0];
  try {
    applyEnv(fields.slice(1, 1 + ENV_NAMES.length));
    const [rc, text] = await OPS[op](fields.slice(1 + ENV_NAMES.length));
    reply(rc + "\0" + text.replace(/\0/g, "\\0") + "\0");
  } catch (e) {
    reply("125\0PROBE-SERVER-ERROR:" + op + ":" + String((e && e.message) || e).replace(/\0/g, "") + "\0");
  }
}

// The probe scripts' own promise chains reject with EXIT once process.exit is intercepted.
process.on("unhandledRejection", (e) => { if (e !== EXIT) realExit(1); });

let buf = Buffer.alloc(0);
let queue = Promise.resolve();
// next(): take one complete request off the buffer, or null while it is still partial.
function next() {
  const fields = [];
  let at = 0;
  let n = -1;
  while (n < 0 || fields.length < n) {
    const end = buf.indexOf(0, at);
    if (end < 0) return null;
    const s = buf.toString("utf8", at, end);
    at = end + 1;
    if (n < 0) n = Number(s);
    else fields.push(s);
  }
  buf = buf.subarray(at);
  return fields;
}
process.stdin.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  for (let f = next(); f; f = next()) {
    const fields = f;
    queue = queue.then(() => answer(fields));
  }
});
process.stdin.on("end", () => queue.then(() => realExit(0)));
