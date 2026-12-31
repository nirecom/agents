"use strict";
// --require preload of tests/skills/feature-3331-drivers-aws-scan.js (#3331): sends every start of `aws`, by any path,
// to aws-stub.js, and moves the clock to F3331_NOW (it keeps running, so a time limit still works).
// F3331_STUB is a JSON array [spec file, log file]; empty means `aws` is not installed.
const cp = require("node:child_process");
const path = require("node:path");
const { promisify } = require("node:util");

const STUB = path.join(__dirname, "aws-stub.js");
const files = process.env.F3331_STUB ? JSON.parse(process.env.F3331_STUB) : null;
const isAws = (cmd) => /^aws(\.(exe|cmd|bat))?$/i.test(String(cmd).split(/[\\/]/).pop());

// redirect([cmd, args?, ...rest]) -> the same call aimed at the stub; `shell` is dropped, as it would reparse the arguments.
function redirect(call) {
  if (!isAws(call[0])) return call;
  const args = Array.isArray(call[1]) ? call[1] : [];
  const rest = call.slice(Array.isArray(call[1]) ? 2 : 1).map((o) => (o && typeof o === "object" ? { ...o, shell: false } : o));
  if (!files) return [path.join(__dirname, "no-such-aws"), args, ...rest];
  return [process.execPath, [STUB, ...files, ...args], ...rest];
}

for (const name of ["spawn", "spawnSync", "execFile", "execFileSync"]) {
  const real = cp[name];
  cp[name] = (...call) => real(...redirect(call));
  if (real[promisify.custom]) cp[name][promisify.custom] = (...call) => real[promisify.custom](...redirect(call));
}
// spawnSync answers in this process: a scan makes up to 24 calls, and a process for each would take most of the test's time.
const plainSpawnSync = cp.spawnSync;
cp.spawnSync = (...call) => {
  if (!files || !isAws(call[0])) return plainSpawnSync(...call);
  const [args, options] = Array.isArray(call[1]) ? [call[1], call[2]] : [[], call[1]];
  const { code, out, err } = require("./aws-stub").answer(...files, args.map(String));
  const text = !["buffer", undefined, null].includes(options?.encoding);
  const [stdout, stderr] = [out, err].map((s) => (text ? s : Buffer.from(s)));
  return { pid: 1, status: code, signal: null, stdout, stderr, output: [null, stdout, stderr] };
};
require("node:module").syncBuiltinESMExports();

if (process.env.F3331_NOW) {
  const Real = Date;
  const shift = Real.parse(process.env.F3331_NOW) - Real.now();
  globalThis.Date = class Date extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift); }
    static now() { return Real.now() + shift; }
  };
}
