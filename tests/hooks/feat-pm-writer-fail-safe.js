"use strict";
// tests/hooks/feat-pm-writer-fail-safe.js
// Tests: hooks/pm-session/writer.js, hooks/user-prompt-submit-issue-title/title.js, bin/workflow/workflow-init-driver
// Tags: TL1, TL2, scope:common, issue-2942, pm-session, user-prompt-submit, fail-safe, driver, one-owner
// #2942 S1 fail-safe: the PM writer refuses (block with a reason) when a PM command (hit or undecidable)
// meets an unreadable state, or a PM session meets an undecidable prompt; any other prompt passes.
// title.respond turns a throwing writer into a refusal only for PM-command prompts. The driver maps an
// isPmSession exception to ACTION=blocked REASON=pm-session-undecidable. "Unreadable" = invalid JSON.
// TL3 gap: a live UserPromptSubmit / Skill-tool round trip is not driven; writer, respond and the driver
// run directly with a fixture state store and a gh that always fails.

const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const assert = require("node:assert");
const { test, after } = require("node:test");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");

const restore = isolate();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pm-failsafe-"));
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const writer = () => P.load("hooks/pm-session/writer.js");
const WRITER_PATH = path.join(P.ROOT, "hooks", "pm-session", "writer.js");
const title = () => require(path.join(P.ROOT, "hooks", "user-prompt-submit-issue-title", "title.js"));
let n = 0x29420100;
const freshSid = () => P.uuid(n++);
const corrupt = (sid) => fs.writeFileSync(P.statePath(sid), "{ not json");
const DEPS = { now: () => Date.parse("2026-11-21T00:00:00.000Z"), fetchTitle: () => null, spawnSync: () => ({ status: 1, stdout: "", stderr: "offline" }) };
const call = (sid, prompt) => writer().runPmWriter({ session_id: sid, prompt, cwd: tmp }, DEPS) || {};
const isRefusal = (r) => typeof r.block === "string" && /\[pm-session\]/.test(r.block) && r.block.length > "[pm-session]".length + 5;
const UNDECIDABLE = "<ide_opened_file>opened a.md\n/pm-init PM-x #1";

caseBegin("writer-refuses-unreadable-state", "hooks/pm-session/writer.js");
for (const [label, prompt] of [
  ["typed /wf-init", "/wf-init #12"],
  ["typed /workflow-init (wrapped)", P.wrapped("workflow-init", "#12")],
  ["typed /pm-add", "/pm-add #5 reason"],
  ["typed /pm-remove", "/pm-remove #5"],
  ["undecidable prompt carrying /pm-init", UNDECIDABLE],
]) {
  test(`${label} + unreadable state -> refused with a reason`, () => {
    const sid = freshSid();
    corrupt(sid);
    let r;
    assert.doesNotThrow(() => { r = call(sid, prompt); }, "the writer must refuse, not throw");
    assert.ok(isRefusal(r), JSON.stringify(r));
  });
}
caseEnd();

caseBegin("writer-pm-session-undecidable", "hooks/pm-session/writer.js");
test("PM session + undecidable prompt -> refused", () => {
  const sid = freshSid();
  P.seedPm(sid, P.pm({ tag: "PM-fs1", issues: [11] }));
  assert.ok(isRefusal(call(sid, UNDECIDABLE)));
  assert.deepStrictEqual(P.readPm(sid).issues, [{ number: 11 }], "a refusal must not change pm");
});
// #2942 reopen: an unknown tag is undecidable only with a line-head PM command name; the case without one
// (now none, passes) lives in tests/hooks/feature-2942-pm-session-harness-task-notification.js.
test("PM session + unknown tag before a line-head /pm-add -> refused", () => {
  const sid = freshSid();
  P.seedPm(sid, P.pm({ tag: "PM-fs2", issues: [12] }));
  assert.ok(isRefusal(call(sid, "<foo_bar>x</foo_bar>\n/pm-add #5")));
});
caseEnd();

// #2942 reopen: an unreadable state refuses only a PM command (hit or undecidable); a task-notification and an
// unknown tag without a line-head PM command name are none and pass.
caseBegin("writer-unreadable-state-unknown-tag", "hooks/pm-session/writer.js");
for (const [label, prompt, verdict] of [
  ["recorded task-notification", P.recordedTaskNotification("agent"), "pass"],
  ["unknown tag + prose", "<foo_bar>x</foo_bar>\nplease continue", "pass"],
  ["unknown tag + line-head /pm-add", "<foo_bar>x</foo_bar>\n/pm-add #5", "refused"],
]) {
  test(`unreadable state + ${label} -> ${verdict}`, () => {
    const sid = freshSid();
    corrupt(sid);
    let r;
    assert.doesNotThrow(() => { r = call(sid, prompt); }, "the writer must not throw");
    if (verdict === "pass") assert.deepStrictEqual(r, {}, JSON.stringify(r));
    else {
      assert.ok(isRefusal(r), JSON.stringify(r));
      assert.match(r.block, /state file cannot be read/, r.block);
    }
  });
}
caseEnd();

caseBegin("writer-passes-non-pm-prompts", "hooks/pm-session/writer.js");
for (const [label, seed, prompt] of [
  ["plain prose + unreadable state", corrupt, "please look at #5"],
  ["non-PM command + unreadable state", corrupt, "/commit-push #12"],
  ["non-PM session + undecidable prompt (state readable)", (sid) => P.seedState(sid), UNDECIDABLE],
  ["PM session + plain prose", (sid) => P.seedPm(sid, P.pm({ tag: "PM-fs3", issues: [13] })), "go on with the plan"],
  ["no state file + typed /wf-init (missing is not unreadable)", () => {}, "/wf-init #12"],
]) {
  test(`${label} -> passes (no block)`, () => {
    const sid = freshSid();
    seed(sid);
    const r = call(sid, prompt);
    assert.ok(!r.block, JSON.stringify(r));
  });
}
caseEnd();

// respond() with a writer that throws: the stand-in replaces runPmWriter on the cached module object,
// which respond reads at call time.
function withThrowingWriter(fn) {
  const mod = require(WRITER_PATH);
  const orig = mod.runPmWriter;
  mod.runPmWriter = () => { throw new Error("writer exploded"); };
  try { return fn(); } finally { mod.runPmWriter = orig; }
}
caseBegin("respond-throwing-writer", "hooks/user-prompt-submit-issue-title/title.js");
for (const [label, prompt] of [["typed /pm-init", "/pm-init PM-a #1"], ["typed /wf-init", "/wf-init #3"], ["undecidable PM command", UNDECIDABLE]]) {
  test(`${label} + throwing writer -> refusal`, () => {
    const r = withThrowingWriter(() => title().respond({ session_id: freshSid(), prompt, cwd: tmp }, DEPS));
    assert.ok(typeof r.block === "string" && r.block.length > 0, JSON.stringify(r));
    assert.strictEqual(r.title, null);
  });
}
for (const [label, prompt] of [["plain prose", "please look at #5"], ["non-PM command", "/commit-push #12"]]) {
  test(`${label} + throwing writer -> passes (no block)`, () => {
    const r = withThrowingWriter(() => title().respond({ session_id: freshSid(), prompt, cwd: tmp }, DEPS));
    assert.ok(!r.block, JSON.stringify(r));
  });
}
caseEnd();

// Driver: same harness shape as tests/bin/feature-2941-workflow-init-driver-pm.js.
const bin = path.join(tmp, "bin");
const repo = path.join(tmp, "repo");
const transcripts = path.join(tmp, "transcripts");
for (const d of [bin, repo, transcripts]) fs.mkdirSync(d);
fs.writeFileSync(path.join(bin, "gh"), "#!/bin/bash\necho 'fake gh: offline' >&2\nexit 1\n", { mode: 0o755 });
gitInit(repo);
function drive(sid) {
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: sid, CLAUDE_TRANSCRIPT_BASE_DIR: transcripts, NON_GITHUB: "1" };
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") || "PATH";
  env[key] = `${bin}${path.delimiter}${env[key]}`;
  const r = cp.spawnSync(process.execPath, [path.join(P.ROOT, "bin", "workflow", "workflow-init-driver")], { cwd: repo, env, encoding: "utf8", timeout: 60000 });
  const kv = {};
  for (const line of String(r.stdout || "").split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !(m[1] in kv)) kv[m[1]] = m[2].replace(/^'(.*)'$/, "$1");
  }
  return { kv, out: `rc=${r.status} stdout=${String(r.stdout).slice(0, 400)} stderr=${String(r.stderr).slice(0, 300)}` };
}
caseBegin("driver-pm-session-undecidable", "bin/workflow/workflow-init-driver");
test("an unreadable state (isPmSession throws) -> ACTION=blocked REASON=pm-session-undecidable", () => {
  const sid = freshSid();
  corrupt(sid);
  const r = drive(sid);
  assert.deepStrictEqual([r.kv.ACTION, r.kv.REASON], ["blocked", "pm-session-undecidable"], r.out);
});
caseEnd();

// #2942 S7 / #3205: one issue has one owning PM, read from the PM states (no PM field). /pm-add and /pm-init refuse
// an issue whose ancestor or descendant another live PM's state holds, naming that PM; an accepted change is
// recorded in the PM state only. Each case runs in an empty state dir with the PM id migration recorded as done.
// TL3 gap: a real sub-issue tree deeper than the fake gh's nesting cap, or one that needs pagination.
const X = require("../lib/pm-s3-fixture");
const { G } = X;
const DONE = { version: 1, local_done_at: "2026-12-01T00:00:00.000Z", notes_done_at: "2026-12-01T00:00:00.000Z", done_at: "2026-12-01T00:00:00.000Z" };
const iso = (fn) => () => X.F.alone(() => {
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, "pm-id-migration.json"), JSON.stringify(DONE));
  try { return fn(); } finally { G.mode(null); }
});
const B32 = "abcdefghijklmnopqrstuvwxyz234567";
let ooN = 0;
const ooSid = () => P.uuid(0x29420400 + (++ooN));
// ooSeed(o) -> sid of an id-shaped PM (o.name, o.issues, o.archived_at?).
const ooSeed = (o) => { const s = ooSid(); P.seedPm(s, P.pm(Object.assign({ id: `pm-oneownera${B32[ooN % 32]}` }, o))); return s; };
const R = (num) => ({ number: num, repo: "o/r" });
const nums = (sid) => P.readPm(sid).issues.map((i) => i.number);
const refusedNaming = (r, t) => typeof r.block === "string" && r.block.includes(t);
const accepted = (r) => !r.block && !r.threw;

caseBegin("one-owner-per-issue", "hooks/pm-session/writer.js");
test("A1 /pm-add of an issue whose ancestor another live PM holds is refused, naming that PM", iso(() => {
  ooSeed({ name: "PM-anc1", issues: [10203] });
  const me = ooSeed({ name: "PM-me1", issues: [10200] });
  const before = P.readPm(me);
  G.setMap({ "o/r#10201": { parent: R(10202) }, "o/r#10202": { parent: R(10203) } });
  const r = X.write(me, P.wrapped("pm-add", "#10201 reason"));
  assert.ok(refusedNaming(r, "PM-anc1"), JSON.stringify(r));
  assert.deepStrictEqual(P.readPm(me), before);
}));
test("A2 /pm-add of an issue whose descendant another live PM holds is refused, naming that PM", iso(() => {
  ooSeed({ name: "PM-desc2", issues: [10213] });
  const me = ooSeed({ name: "PM-me2", issues: [10210] });
  const before = P.readPm(me);
  G.setMap({ "o/r#10212": { parent: R(10211) }, "o/r#10213": { parent: R(10212) } });
  const r = X.write(me, P.wrapped("pm-add", "#10211 reason"));
  assert.ok(refusedNaming(r, "PM-desc2"), JSON.stringify(r));
  assert.deepStrictEqual(P.readPm(me), before);
}));
test("A3 /pm-init with an issue under another live PM is refused the same way; no PM is created", iso(() => {
  ooSeed({ name: "PM-anc3", issues: [10222] });
  const me = ooSid();
  P.seedState(me);
  G.setMap({ "o/r#10221": { parent: R(10222) } });
  const r = X.write(me, P.wrapped("pm-init", "PM-me3 #10221 theme"));
  assert.ok(refusedNaming(r, "PM-anc3"), JSON.stringify(r));
  assert.ok(!P.readPm(me));
}));
test("A4 an ancestor an ended PM held does not block; the issue joins this PM's state", iso(() => {
  ooSeed({ name: "PM-gone4", issues: [10232], archived_at: "2026-11-10T00:00:00.000Z" });
  const me = ooSeed({ name: "PM-me4", issues: [10230] });
  G.setMap({ "o/r#10231": { parent: R(10232) } });
  const r = X.write(me, P.wrapped("pm-add", "#10231 reason"));
  assert.ok(accepted(r), JSON.stringify(r));
  assert.deepStrictEqual(nums(me), [10230, 10231]);
}));
test("A5 no PM above or below: /pm-add appends the issue to the PM state", iso(() => {
  const me = ooSeed({ name: "PM-me5", issues: [10240] });
  G.setMap({ "o/r#10242": { parent: R(10241) } });
  const r = X.write(me, P.wrapped("pm-add", "#10241 reason"));
  assert.ok(accepted(r), JSON.stringify(r));
  assert.deepStrictEqual(nums(me), [10240, 10241]);
}));
test("A6 /pm-remove drops the removed issue from the PM state with no forge call of its own", iso(() => {
  const me = ooSeed({ name: "PM-me6", issues: [10251, 10252] });
  G.setMap({});
  const before = G.calls();
  const r = X.write(me, P.wrapped("pm-remove", "#10252 reason"));
  assert.ok(accepted(r), JSON.stringify(r));
  // The post-lock inbox's one-time sub-issue read (#2942 meta_children baseline) is the inbox's, not the remove's.
  const own = G.queries().slice(before).filter((q) => !/subIssues\(/.test(q));
  assert.deepStrictEqual(own, [], "/pm-remove called gh");
  assert.deepStrictEqual(nums(me), [10251], "the PM state still lists the removed issue");
}));
test("A7 /pm-init records every listed issue under the new name and a fresh PM id", iso(() => {
  const me = ooSid();
  P.seedState(me);
  G.setMap({});
  const r = X.write(me, P.wrapped("pm-init", "PM-me7 #10261 #10262 theme"));
  assert.ok(accepted(r), JSON.stringify(r));
  const pm = P.readPm(me);
  assert.strictEqual(pm.name, "PM-me7");
  assert.match(String(pm.id), /^pm-[a-z2-7]{10}$/, JSON.stringify(pm));
  assert.deepStrictEqual(pm.issues.map((i) => i.number).sort((a, b) => a - b), [10261, 10262], "the PM state does not list every initialized issue");
}));
test("A8 the ancestry read failing on the forge refuses (fail-closed), state untouched", iso(() => {
  ooSeed({ name: "PM-oth8", issues: [10279] });
  const me = ooSeed({ name: "PM-me8", issues: [10270] });
  const before = P.readPm(me);
  G.setMap({});
  G.mode("fail");
  const r = X.write(me, P.wrapped("pm-add", "#10271 reason"));
  assert.ok(typeof r.block === "string" && r.block.length > 0, JSON.stringify(r));
  assert.deepStrictEqual(P.readPm(me), before);
}));
caseEnd();

// #2942: an origin-less checkout cannot resolve a bare ref; the writer's origin read is bounded by forge-kind.js.
caseBegin("origin-unknown-refuses-bare-ref", "hooks/pm-session/writer.js");
test("C2 origin-less checkout + bare /pm-add #N refuses with the unresolved repo", () => {
  const me = ooSeed({ name: "PM-meC2", issues: [10331] });
  const r = call(me, P.wrapped("pm-add", "#10332 reason"));
  assert.ok(typeof r.block === "string" && /repo-unresolved/.test(r.block), JSON.stringify(r));
});
// #3152: the origin stage has one source, forge-kind.js ORIGIN_TIMEOUT_MS (1000); the writer's git read uses it.
test("C4 the writer's origin read runs git with forge-kind's ORIGIN_TIMEOUT_MS (1000)", () => {
  const K = P.load("bin/lib/forge-kind.js");
  assert.strictEqual(K.ORIGIN_TIMEOUT_MS, 1000, "forge-kind.js exports ORIGIN_TIMEOUT_MS = 1000 (#3152)");
  const me = ooSeed({ name: "PM-meC4", issues: [10341] });
  const seen = [];
  const deps = Object.assign({}, DEPS, { spawnSync: (cmd, args, opts) => { seen.push({ cmd: String(cmd), args: [].concat(args || []), timeout: opts && opts.timeout }); return DEPS.spawnSync(); } });
  writer().runPmWriter({ session_id: me, prompt: P.wrapped("pm-add", "o/r#10342 reason"), cwd: tmp }, deps);
  const git = seen.filter((c) => /(^|[\\/])git(\.exe)?$/.test(c.cmd) && c.args.includes("remote"));
  assert.ok(git.length >= 1, `no git origin read through deps.spawnSync: ${JSON.stringify(seen)}`);
  for (const c of git) assert.strictEqual(c.timeout, K.ORIGIN_TIMEOUT_MS, JSON.stringify(c));
});
caseEnd();
