"use strict";
// Tests: bin/step-durations.js
// Tags: TL2, scope:issue-specific, issue-3228, step-durations, peer-wait, cli, usage
// #3228: bin/step-durations.js run as a child process against a fixture transcript dir and state dirs in a
// temp root (HOME, WORKFLOW_STATE_DIR, CLAUDE_TRANSCRIPT_BASE_DIR re-pointed); the real $HOME is never read.
// A peer wait inside a user wait is deducted from net once, in both csv and md output. Exit 2 = usage error.
// TL3 gap: transcripts written by a real Claude Code session — the fixture subset stands in for them.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "step-dur-cli-"));
const HOME_DIR = path.join(ROOT, "home");
const STATE_DIR = path.join(ROOT, "workflow");
const PLANS_DIR = path.join(ROOT, "plans");
const AGENTS_STATE = path.join(ROOT, "agents-state");
const BASE_DIR = path.join(ROOT, "projects");
const PROJ_DIR = path.join(BASE_DIR, "c--fixture-repo");
for (const d of [HOME_DIR, STATE_DIR, PLANS_DIR, AGENTS_STATE, PROJ_DIR]) fs.mkdirSync(d, { recursive: true });
after(() => { fs.rmSync(ROOT, { recursive: true, force: true }); restore(); });

const CLI = path.join(__dirname, "../../bin/step-durations.js");
const ENV = Object.assign({}, process.env, {
  HOME: HOME_DIR, USERPROFILE: HOME_DIR, WORKFLOW_STATE_DIR: STATE_DIR,
  WORKFLOW_PLANS_DIR: PLANS_DIR, AGENTS_STATE_DIR: AGENTS_STATE, CLAUDE_TRANSCRIPT_BASE_DIR: BASE_DIR,
});
delete ENV.CLAUDE_CODE_SESSION_ID;

const T = (hm) => `2026-05-15T${hm}:00.000Z`;
const user = (hm, content, extra) => Object.assign({ type: "user", timestamp: T(hm), message: { role: "user", content } }, extra);
const asstText = (hm, text) => ({ type: "assistant", timestamp: T(hm), message: { role: "assistant", content: [{ type: "text", text }] } });
const asstTool = (hm, name, id, input) => ({ type: "assistant", timestamp: T(hm), message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } });
const toolResult = (hm, id) => user(hm, [{ type: "tool_result", tool_use_id: id, content: "ok" }]);
const stopHook = (hm) => ({ type: "system", subtype: "stop_hook_summary", timestamp: T(hm), isSidechain: false });
const peerMeta = (hm) => user(hm, "Another Claude session sent a message: hi", { isMeta: true, origin: { kind: "peer" } });

// session(head, mid): start 12:00, make-outline-plan 12:05, last assistant text 13:00 (60 min).
function session(head, mid) {
  const records = [user("12:00", "start the task"), asstTool("12:05", "Skill", "s1", { skill: "make-outline-plan" }), ...mid, asstText("13:00", "done")];
  fs.writeFileSync(path.join(PROJ_DIR, `${head}-1111-2222-3333-444444444444.jsonl`), records.map((r) => JSON.stringify(r)).join("\n") + "\n");
  return head;
}
// AskUserQuestion waits 12:10-12:40 (30 min); a peer wait 12:11-12:30 sits inside it.
const OVERLAP = () => session("c3228001", [asstTool("12:10", "AskUserQuestion", "q1", { questions: [] }), stopHook("12:11"), peerMeta("12:30"), toolResult("12:40", "q1")]);
// A peer wait 12:11-12:41 with no user wait around it, for contrast.
const PEER_ONLY = () => session("c3228002", [asstText("12:10", "waiting"), stopHook("12:11"), peerMeta("12:41")]);

const run = (args) => cp.spawnSync(process.execPath, [CLI, ...args], { env: ENV, cwd: ROOT, encoding: "utf8", timeout: 60000 });
const PERIOD = ["--since", "2026-05-01", "--until", "2026-05-31"];

// csvRow(head) -> "wall/span/wait/peer/net" of the session row the CLI prints for that sid prefix.
function csvRow(head) {
  const r = run(["--format", "csv", ...PERIOD, "--session", head]);
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  const lines = r.stdout.replace(/^\u{FEFF}/u, "").split(/\r?\n/);
  const header = lines[0].split(",");
  const rows = lines.filter((l) => l.startsWith("session,"));
  assert.strictEqual(rows.length, 1, r.stdout);
  const f = rows[0].split(",");
  return ["wall_min", "span_min", "wait_min", "peer_wait_min", "net_min"].map((c) => {
    assert.ok(header.includes(c), `CSV header lacks ${c}: ${lines[0]}`);
    return f[header.indexOf(c)];
  }).join("/");
}

caseBegin("cli-user-peer-overlap-deducted-once", "bin/step-durations.js");
test("3228: csv — a peer wait inside a user wait leaves peer_wait 0 and net 30, not 11", () => {
  assert.strictEqual(csvRow(OVERLAP()), "60.0/60.0/30.0/0.0/30.0");
});
test("3228: csv — a peer wait alone is still deducted as peer wait", () => {
  assert.strictEqual(csvRow(PEER_ONLY()), "60.0/60.0/0.0/30.0/30.0");
});
test("3228: md — the session line shows wait 0.5 h, peer wait 0.0 h, net 0.5 h", () => {
  const r = run([...PERIOD, "--session", OVERLAP()]);
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  assert.match(r.stdout, /span 1\.0 h \(wait 0\.5 h, peer wait 0\.0 h\) -> net 0\.5 h/, r.stdout);
});
test("3228: --out writes the report to the file and names it on stderr", () => {
  const out = path.join(ROOT, "report.csv");
  const r = run(["--format", "csv", ...PERIOD, "--session", OVERLAP(), "--out", out]);
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  assert.strictEqual(r.stdout, "");
  assert.match(r.stderr, /sessions=1 /);
  assert.ok(fs.readFileSync(out, "utf8").includes("c3228001"), "the report names the session");
});
caseEnd();

caseBegin("cli-usage-error-exit-2", "bin/step-durations.js");
for (const [what, args] of [["an unknown option", ["--bogus"]], ["--format without a value", ["--format"]], ["an unknown --format", ["--format", "xml"]],
  ["--days with --since", ["--days", "3", "--since", "2026-05-01"]], ["a non-integer --days", ["--days", "0"]], ["--since after --until", ["--since", "2026-05-31", "--until", "2026-05-01"]]]) {
  test(`3228: ${what} -> exit 2 with the usage line on stderr and nothing on stdout`, () => {
    const r = run(args);
    assert.strictEqual(r.status, 2, `exit ${r.status}: ${r.stderr}`);
    assert.match(r.stderr, /^step-durations: .+\nUsage: step-durations\.js /);
    assert.strictEqual(r.stdout, "");
  });
}
test("3228: --help -> exit 0 with the usage line on stdout", () => {
  const r = run(["--help"]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Usage: step-durations\.js /);
});
caseEnd();
