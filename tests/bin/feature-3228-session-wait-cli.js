"use strict";
// Tests: bin/lib/pm-state/wait.js, bin/lib/pm-state/cli.js
// Tags: TL2, scope:issue-specific, issue-3228, pm-session, session-wait, cli
// #3228 detail S4: `bin/pm-state wait --session <sid> --on <ref>… | --clear` writes the session wait state through
// write.js with by "pm-cli" and never reads CLAUDE_CODE_SESSION_ID (the guard hook owns the permission); `waits [--all]`
// is read-only JSON carrying the census (qcd_max_fixer_sessions, max, workflow, waiting). Exit 0 / 1 refusal / 2 malformed.
// cli.js main runs in process with the home repo o/r. HOME / USERPROFILE / CLAUDE_CONFIG_DIR / AGENTS_MAIN_ROOT are tmp.
// Assumed: several refs are given as repeated --on flags (the parseFlags convention of pm-state); the JSON of `waits`
// (the env PM's waits) and `waits --all` names each listed waiting sid and no other.
// TL3 gap: the real bin/pm-state entrypoint run from a PM session under the PreToolUse guard is not exercised here.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "session-wait-cli-"));
const SAVED = ["CLAUDE_CONFIG_DIR", "HOME", "USERPROFILE", "AGENTS_MAIN_ROOT", "CLAUDE_TRANSCRIPT_BASE_DIR", "CLAUDE_CODE_SESSION_ID"].map((k) => [k, process.env[k]]);
const HOME = path.join(TMP, "home");
const ENV_ROOT = path.join(TMP, "env-root");
const TRANSCRIPTS = path.join(TMP, "transcripts");
for (const d of [HOME, ENV_ROOT, TRANSCRIPTS]) fs.mkdirSync(d);
fs.writeFileSync(path.join(ENV_ROOT, ".env"), "MAX_SESSIONS_PER_HOST=7\n");
Object.assign(process.env, { HOME, USERPROFILE: HOME, AGENTS_MAIN_ROOT: ENV_ROOT, CLAUDE_TRANSCRIPT_BASE_DIR: TRANSCRIPTS });
const CWD = process.cwd();
process.chdir(TMP);
// The waits listing may query the forge (list.js): the fake gh answers, never the real one.
const G = require("./feature-2941-pm-state-cli/gh-env").ghEnv("session-wait-cli-gh-");
after(() => {
  G.restore();
  process.chdir(CWD);
  for (const [k, v] of SAVED) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  fs.rmSync(TMP, { recursive: true, force: true });
  restore();
});

let n = 0;
const wfSid = () => { const s = P.uuid(0x32283000 + ++n); P.seedState(s, { wfInit: "complete" }); return s; };
const waitOf = (sid) => (P.io().readState(sid) || {}).session_wait;
// live(sids) -> a fresh CLAUDE_CONFIG_DIR whose sessions/ lists each sid as live (this test's pid).
function live(sids) {
  const dir = path.join(TMP, `cfg-${++n}`);
  fs.mkdirSync(path.join(dir, "sessions"), { recursive: true });
  sids.forEach((sid, i) => fs.writeFileSync(path.join(dir, "sessions", `${i}.json`), JSON.stringify({ sessionId: sid, name: `s${i}`, updatedAt: Date.now(), pid: process.pid })));
  process.env.CLAUDE_CONFIG_DIR = dir;
}
// run(args) -> {code, out, err, json}: bin/lib/pm-state/cli.js main in process, home repo o/r.
function run(args) {
  let out = "";
  let err = "";
  let code;
  try {
    code = P.load("bin/lib/pm-state/cli.js").main(args, {
      resolveOwnerRepoFromOrigin: () => ({ ok: true, ownerRepo: "o/r" }),
      out: (s) => { out += s; }, err: (s) => { err += s; },
    });
  } catch (e) { code = -1; err += e.message; }
  let json;
  try { json = JSON.parse(out.trim()); } catch (_) { json = undefined; }
  return { code, out, err, json };
}
const brief = (r) => JSON.stringify(r).slice(0, 600);
const eventsOf = (sid) => P.raw(sid).events.length;

caseBegin("pm-state-wait-write", "bin/lib/pm-state/wait.js");
test("wait --on writes by pm-cli to the --session target, never to the env session", () => {
  const target = wfSid();
  const envSid = wfSid();
  process.env.CLAUDE_CODE_SESSION_ID = envSid;
  try {
    const r = run(["wait", "--session", target, "--on", "#7610"]);
    assert.strictEqual(r.code, 0, brief(r));
  } finally { delete process.env.CLAUDE_CODE_SESSION_ID; }
  const w = waitOf(target);
  assert.deepStrictEqual(w && w.refs, [{ repo: "o/r", number: 7610 }], JSON.stringify(w));
  assert.strictEqual(w.by, "pm-cli");
  assert.strictEqual(waitOf(envSid), undefined, "the env session was written");
});
test("wait with repeated --on keeps every ref in order (another repo in full)", () => {
  const target = wfSid();
  const r = run(["wait", "--session", target, "--on", "#7611", "--on", "o/x#5"]);
  assert.strictEqual(r.code, 0, brief(r));
  assert.deepStrictEqual(waitOf(target).refs, [{ repo: "o/r", number: 7611 }, { repo: "o/x", number: 5 }]);
});
test("wait --clear removes the wait; 10 refs are accepted", () => {
  const target = wfSid();
  const ten = Array.from({ length: 10 }, (_, i) => ["--on", `#${7620 + i}`]).flat();
  assert.strictEqual(run(["wait", "--session", target, ...ten]).code, 0);
  assert.strictEqual(waitOf(target).refs.length, 10);
  const r = run(["wait", "--session", target, "--clear"]);
  assert.strictEqual(r.code, 0, brief(r));
  assert.strictEqual(waitOf(target), undefined);
});
caseEnd();

caseBegin("pm-state-wait-refusal-and-malformed", "bin/lib/pm-state/wait.js");
test("a target that is not a workflow session (workflow_init pending) -> exit 1, nothing written", () => {
  const target = P.uuid(0x32283fff);
  P.seedState(target, {});
  const before = eventsOf(target);
  const r = run(["wait", "--session", target, "--on", "#7630"]);
  assert.strictEqual(r.code, 1, brief(r));
  assert.match(r.err, /not-a-workflow-session/);
  assert.strictEqual(eventsOf(target), before);
});
const MALFORMED = [
  ["no --session", () => ["wait", "--on", "#7631"]],
  ["neither --on nor --clear", (s) => ["wait", "--session", s]],
  ["both --on and --clear", (s) => ["wait", "--session", s, "--on", "#7631", "--clear"]],
  ["11 refs", (s) => ["wait", "--session", s, ...Array.from({ length: 11 }, (_, i) => ["--on", `#${7640 + i}`]).flat()]],
  ["a ref that is no issue", (s) => ["wait", "--session", s, "--on", "not-a-ref"]],
  ["an invalid sid", () => ["wait", "--session", "x", "--on", "#7631"]],
];
for (const [name, argsOf] of MALFORMED) {
  test(`malformed request (${name}) -> exit 2, nothing written`, () => {
    // Control: a well-formed wait exits 0, so the exit 2 below is the wait parser's, not the unknown-subcommand usage.
    assert.strictEqual(run(["wait", "--session", wfSid(), "--on", "#7639"]).code, 0, "control: wait is not a subcommand");
    const target = wfSid();
    const before = eventsOf(target);
    const r = run(argsOf(target));
    assert.strictEqual(r.code, 2, `${name}: ${brief(r)}`);
    assert.strictEqual(eventsOf(target), before, name);
    assert.strictEqual(waitOf(target), undefined, name);
  });
}
caseEnd();

caseBegin("pm-state-waits-read-only", "bin/lib/pm-state/wait.js");
test("waits --all is read-only JSON with the census and every waiting session", () => {
  const a = wfSid();
  const b = wfSid();
  const plain = wfSid();
  assert.strictEqual(run(["wait", "--session", a, "--on", "#7650"]).code, 0);
  assert.strictEqual(run(["wait", "--session", b, "--on", "#7651"]).code, 0);
  live([a, b, plain]);
  const before = [a, b, plain].map(eventsOf);
  const r = run(["waits", "--all"]);
  assert.strictEqual(r.code, 0, brief(r));
  assert.ok(r.json && typeof r.json === "object", brief(r));
  const text = JSON.stringify(r.json);
  for (const key of ["qcd_max_fixer_sessions", "max", "workflow", "waiting"]) assert.ok(text.includes(`"${key}"`), `${key} missing: ${text}`);
  assert.ok(text.includes(a) && text.includes(b), text);
  assert.ok(!text.includes(plain), `a session without a wait is listed: ${text}`);
  assert.deepStrictEqual([a, b, plain].map(eventsOf), before, "waits wrote an event");
});
// owned(own, pmId, on) -> a workflow session owning o/r#own (pm_owner_records pm_id = pmId) waiting on o/r#on.
function owned(own, pmId, on) {
  const sid = wfSid();
  const st = P.raw(sid);
  st.pm_owner_records = { [`o/r#${own}`]: { pm_id: pmId, at: new Date().toISOString() } };
  P.writeRaw(sid, st);
  fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-intent.md`), `## Issues\n\n- o/r#${own} fixture\n`);
  assert.strictEqual(run(["wait", "--session", sid, "--on", `#${on}`]).code, 0, "fixture: wait set");
  return sid;
}
test("waits lists only the calling PM's waits (env session); --all lists every wait on the host", () => {
  const PM_ID = "pm-cliwaitaa2";
  const pmSid = P.uuid(0x32283100);
  P.seedPm(pmSid, P.pm({ id: PM_ID, name: "PM-cliwait", issues: [7660] }), { wfInit: "complete" });
  const mine = owned(7661, PM_ID, 7670);
  const theirs = owned(7662, "pm-otherpmaa2", 7671);
  live([pmSid, mine, theirs]);
  process.env.CLAUDE_CODE_SESSION_ID = pmSid;
  let own;
  let all;
  try {
    own = run(["waits"]);
    all = run(["waits", "--all"]);
  } finally { delete process.env.CLAUDE_CODE_SESSION_ID; }
  assert.strictEqual(own.code, 0, brief(own));
  const ownText = JSON.stringify(own.json);
  assert.ok(own.json && ownText.includes(mine), `the owned wait is missing: ${brief(own)}`);
  assert.ok(!ownText.includes(theirs), `another PM's wait is listed without --all: ${ownText}`);
  assert.strictEqual(all.code, 0, brief(all));
  const allText = JSON.stringify(all.json);
  assert.ok(allText.includes(mine) && allText.includes(theirs), `--all misses a wait: ${allText}`);
});
test("waits takes no write flag: --on is malformed (exit 2)", () => {
  live([wfSid()]);
  assert.strictEqual(run(["waits"]).code, 0, "control: waits is not a subcommand");
  const r = run(["waits", "--on", "#7652"]);
  assert.strictEqual(r.code, 2, brief(r));
});
caseEnd();

caseBegin("pm-state-cli-dispatch", "bin/lib/pm-state/cli.js");
test("an unknown subcommand's usage names wait and waits", () => {
  const r = run(["no-such-subcommand"]);
  assert.strictEqual(r.code, 2, brief(r));
  assert.match(r.err, /\bwait\b/);
  assert.match(r.err, /\bwaits\b/);
});
caseEnd();
