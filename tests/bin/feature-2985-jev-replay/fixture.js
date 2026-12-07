"use strict";
// Private fixture of tests/bin/feature-2985-jev-replay-cli.js (#2985 D5). Each scenario gets its
// own state / plans / workflow dirs and a decision log holding the records it adds. Jev is the
// mock server of feature-2460-jev-shadow (JEV_BASE_URL, loopback only); `claude` is a stub reached
// both as CLAUDE_BIN and as `claude` on PATH, so neither path reaches the real CLI. The stub logs
// argv and stdin and answers {"result": CLAUDE_STUB_ANSWER} in --output-format json shape.
// Holds no cases of its own.
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const REPO = path.resolve(__dirname, "..", "..", "..");
const CLI = path.join(REPO, "bin", "jev-replay");
const { startMock, SENTINEL_KEY } = require(path.join(REPO, "tests", "hooks", "feature-2677-jev", "jj-fixture.js"));
const { DECISION_RECORD_VERSION } = require(path.join(REPO, "hooks", "lib", "jev", "decision-record.js"));
const DROPPED = ["CLAUDE_CODE_SESSION_ID", "CLAUDECODE", "JEV", "TYPESAFE_API_KEY", "JEV_BASE_URL",
  "JEV_HTTP_TIMEOUT_MS", "JEV_PENDING_TTL_MS", "NODE_OPTIONS", "CLAUDE_BIN"];

const fwd = (p) => p.replace(/\\/g, "/");
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2985-cli-"));
const BIN = path.join(TMP, "bin");
fs.mkdirSync(BIN);
const STUB_JS = path.join(TMP, "fake-claude.js");
fs.writeFileSync(STUB_JS, [
  "const fs = require('fs');",
  "let stdin = ''; try { stdin = fs.readFileSync(0, 'utf8'); } catch (_e) { stdin = ''; }",
  "fs.appendFileSync(process.env.CLAUDE_STUB_LOG, JSON.stringify({ argv: process.argv.slice(2), stdin }) + '\\n');",
  "process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: process.env.CLAUDE_STUB_ANSWER || '' }));",
].join("\n"));
const CLAUDE = path.join(BIN, "claude");
fs.writeFileSync(CLAUDE, `#!/usr/bin/env bash\nexec node '${fwd(STUB_JS)}' "$@"\n`, { mode: 0o755 });

let mock = null;
// The one mock Jev of the file; mode(obj) re-arms it and clears its request log.
function jev() {
  if (!mock) mock = startMock(path.join(TMP, "mock"));
  return mock;
}

let n = 0;
function scenario(name) {
  const dir = path.join(TMP, `${name}-${++n}`);
  for (const d of ["state/logs", "wf", "plans", "cfg", "cwd", "transcripts"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  return {
    dir, plans: path.join(dir, "plans"), cwd: path.join(dir, "cwd"),
    log: path.join(dir, "state", "logs", "jev-decisions.jsonl"),
    claudeLog: path.join(dir, "claude.log"), out: path.join(dir, "out.jsonl"),
    pins: {
      AGENTS_STATE_DIR: path.join(dir, "state"), WORKFLOW_STATE_DIR: path.join(dir, "wf"),
      WORKFLOW_PLANS_DIR: path.join(dir, "plans"), AGENTS_MAIN_ROOT: path.join(dir, "cfg"),
      CLAUDE_TRANSCRIPT_BASE_DIR: path.join(dir, "transcripts"),
    },
  };
}

// addInput: the plans-dir Jev input of (sid, tid) and its v2 decision record; recordedSha
// overrides the sha256 the record carries (a mismatch fixture).
function addInput(sc, { point, stage, sid, tid, text, recordedSha }) {
  fs.writeFileSync(path.join(sc.plans, `${sid}-jev-${tid}-input.md`), text);
  const rec = {
    version: DECISION_RECORD_VERSION, record_type: "decision", ts: "2026-11-01T00:00:00.000Z", point,
    mode: "production", stage, session_id: sid, ticket: tid,
    input: { bytes: Buffer.byteLength(text), sha256: recordedSha || sha(Buffer.from(text, "utf8")), truncated: false, sources: [] },
  };
  fs.appendFileSync(sc.log, JSON.stringify(rec) + "\n");
}

function env(sc, extra = {}) {
  const e = Object.assign({}, process.env);
  for (const k of DROPPED) delete e[k];
  Object.assign(e, sc.pins, {
    JEV: "on", TYPESAFE_API_KEY: SENTINEL_KEY, JEV_BASE_URL: mock ? mock.url : "http://127.0.0.1:1",
    CLAUDE_BIN: fwd(CLAUDE), CLAUDE_STUB_LOG: sc.claudeLog,
  }, extra);
  const key = Object.keys(e).find((k) => k.toUpperCase() === "PATH") || "PATH";
  e[key] = `${BIN}${path.delimiter}${e[key]}`;
  return e;
}

// replay(sc, args, extra) -> {status, stdout, stderr, kv(KEY)}; kv is null when the line is absent.
function replay(sc, args, extra) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: sc.cwd, env: env(sc, extra), encoding: "utf8", timeout: 120000, input: "" });
  const stdout = String(r.stdout || "").replace(/\r/g, "");
  const kv = (k) => { const l = stdout.split("\n").find((x) => x.startsWith(`${k}=`)); return l === undefined ? null : l.slice(k.length + 1); };
  return { status: r.status, stdout, stderr: String(r.stderr || ""), kv };
}

const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim() !== "") : []);
const jsonl = (f) => lines(f).map((l) => JSON.parse(l));
const claudeCalls = (sc) => jsonl(sc.claudeLog).map((c) => `${c.argv.join("\n")}\n${c.stdin}`);
// The `state` of every /v1/systemone request since the last mode() (capture mode only).
const jevStates = () => jsonl(path.join(TMP, "mock", "requests.jsonl"))
  .filter((r) => r.path === "/v1/systemone" && typeof r.body_text === "string").map((r) => JSON.parse(r.body_text).state);
const tree = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).sort();

function cleanup() {
  if (mock) mock.stop();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
}

module.exports = { REPO, CLI, sha, jev, scenario, addInput, replay, jsonl, claudeCalls, jevStates, tree, cleanup };
