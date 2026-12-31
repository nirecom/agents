"use strict";
// Runs bin/aws-scan for tests/skills/feature-3331-drivers-aws-scan.js (#3331) against aws-stub.js. No case markers.
// A real `aws` cannot start: preload.js redirects it, PATH loses every directory that holds one, and HOME, the AWS
// files and the proxy point at nothing usable. The caller runs isolate() first.
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const A = require("./account");

const BIN = path.join(__dirname, "..", "..", "..", "bin", "aws-scan");
const fwd = (p) => p.replace(/\\/g, "/");
const PRELOAD = fwd(path.join(__dirname, "preload.js"));
const STUB = fwd(path.join(__dirname, "aws-stub.js"));
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "aws-scan-"));
const HOME = path.join(ROOT, "home");
fs.mkdirSync(HOME);

const holdsAws = (dir) => ["aws", "aws.exe", "aws.cmd", "aws.bat"].some((f) => fs.existsSync(path.join(dir, f)));
const CLEAN_PATH = (process.env.PATH || "").split(path.delimiter).filter((d) => d && !holdsAws(d));
const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AWS_|PATH$|HOME$|USERPROFILE$|NODE_OPTIONS$|TZ$)/i.test(k)));

const ymd = (iso) => iso.slice(0, 10).replace(/-/g, "");
// The state directory holds a space and a backslash: a nested directory on Windows, part of the name elsewhere.
function stateDir() {
  const dir = `${fs.mkdtempSync(path.join(ROOT, "s-"))}${path.sep}state dir\\in ner`;
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// installStub(box): `aws` as a file, for an implementation that looks it up in PATH or starts it through a shell.
function installStub(box, spec, log) {
  const node = fwd(process.execPath);
  fs.writeFileSync(path.join(box, "aws"), `#!/bin/sh\nexec "${node}" "${STUB}" "${fwd(spec)}" "${fwd(log)}" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(box, "aws.cmd"), `@"${process.execPath}" "${STUB}" "${spec}" "${log}" %*\r\n`);
}

// run(args, o) -> { code, out, err, show, calls, dir, json(), md() }.
// o: answers | all (a failure for every call) | noAws; now, tz, dir; env (a null value removes the variable).
// Every run is checked for the rules that hold for all verbs, see checkAlways.
async function run(args, o = {}) {
  assert.ok(fs.existsSync(BIN), "bin/aws-scan does not exist");
  const now = o.now || A.NOW;
  const dir = o.dir || stateDir();
  const box = fs.mkdtempSync(path.join(ROOT, "r-"));
  const [spec, log] = ["spec.json", "log.jsonl"].map((f) => path.join(box, f));
  fs.writeFileSync(spec, JSON.stringify({ answers: o.answers || {}, all: o.all }));
  fs.writeFileSync(log, "");
  if (!o.noAws) installStub(box, spec, log);
  const env = {
    ...BASE_ENV, PATH: [box, ...CLEAN_PATH].join(path.delimiter), HOME, USERPROFILE: HOME, TZ: o.tz || "UTC",
    NODE_OPTIONS: `--require "${PRELOAD}"`, F3331_NOW: now, F3331_STUB: o.noAws ? "" : JSON.stringify([spec, log]),
    AWS_PROFILE: A.PROFILE, AWS_DEFAULT_REGION: A.REGION, AWS_STATE_DIR: dir,
    AWS_CONFIG_FILE: path.join(HOME, "none"), AWS_SHARED_CREDENTIALS_FILE: path.join(HOME, "none"), AWS_EC2_METADATA_DISABLED: "true",
    HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", ...o.env,
  };
  for (const k of Object.keys(env)) if (env[k] === null) delete env[k];
  const started = Date.now();
  const r = await new Promise((done) => {
    const child = spawn(process.execPath, [BIN, ...args], { cwd: HOME, env, timeout: 60000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const got = { out: "", err: "" };
    child.stdout.setEncoding("utf8").on("data", (d) => { got.out += d; });
    child.stderr.setEncoding("utf8").on("data", (d) => { got.err += d; });
    child.on("close", (code) => done({ ...got, code }));
  });
  // Files are written at the real time; move them to the time the run believed in.
  for (const f of fs.readdirSync(dir)) {
    const file = path.join(dir, f);
    if (fs.statSync(file).mtimeMs > started - 2000) fs.utimesSync(file, new Date(now), new Date(now));
  }
  const file = (ext) => path.join(dir, `${args[0]}-${ymd(now)}.${ext}`);
  const read = (ext) => {
    assert.ok(fs.existsSync(file(ext)), `${path.basename(file(ext))} was not written; there are ${fs.readdirSync(dir)}\n${r.show}`);
    return fs.readFileSync(file(ext), "utf8");
  };
  Object.assign(r, {
    dir, file, show: `exit ${r.code}\n${r.out}${r.err.slice(0, 800)}`,
    calls: fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    json: () => JSON.parse(read("json")), md: () => read("md"),
  });
  checkAlways(r);
  return r;
}

const READ_ONLY = /^(list|describe|get)-/;
function checkAlways(r) {
  for (const c of r.calls) {
    assert.ok(!c.unsupported, `the fixture does not support ${c.unsupported}`);
    assert.ok(c.flags["--version"] || READ_ONLY.test(c.words[1]), `not a read-only call: ${c.args.join(" ")}`);
  }
  assert.doesNotMatch(r.out + r.err, A.IDENTIFIER, "an identifier reached the screen");
  assert.doesNotMatch(r.err, /^\s+at .+:\d+:\d+\)?$/m, "the run crashed");
  for (const f of fs.readdirSync(r.dir).filter((n) => n.endsWith(".md"))) {
    assert.doesNotMatch(fs.readFileSync(path.join(r.dir, f), "utf8"), A.IDENTIFIER, `an identifier reached ${f}`);
  }
}

// counts(text, label) -> each number that follows the label on its line: "EC2: 3", "| EC2 | 3 |", "ec2=3" all give 3.
const counts = (text, label) => [...text.matchAll(new RegExp(`(?:${label.source})[^0-9\\n]*(\\d+)`, "gi"))].map((m) => Number(m[1]));
const lines = (text) => text.split(/\r\n|\r|\n/).filter((l) => l.trim());
// callsOf(r, key) -> the calls of one operation; arg(call, flag) -> its first value.
const callsOf = (r, key) => r.calls.filter((c) => c.key === key);
const arg = (c, flag) => (c.flags[flag] || [])[0];

const cleanup = () => fs.rmSync(ROOT, { recursive: true, force: true });
module.exports = { run, stateDir, counts, lines, callsOf, arg, cleanup, HOME };
