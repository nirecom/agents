"use strict";
// Tests: hooks/lib/periodic-reinject.js, hooks/conv-lang-reinject.js, hooks/post-compact.js, hooks/session-start.js, hooks/session-start-followup.js
// Tags: TL2, scope:issue-specific, issue-3056, issue-3280, pm-level, reinject, once-payload, post-compact, session-start, sidecar, conv-lang, pm-duties-delivery, continuation-sidecar
// #3056 T6 (detail plan, branch B), on the #3280 call-count ledger: the pm payload never rides the periodic
// re-injection and is delivered once after a compaction: armOnce(sid, names) resets the count and writes
// pendingOnce in one write; the next PostToolUse or UserPromptSubmit emits the pm payload once, under that
// event's hookEventName; a count reset in between keeps pendingOnce; only a SessionStart with source
// "compact" arms. #3056 p3: a queue payload gives one chunk per event; a once render of false is consumed silently.
// TL3 gap: a real Claude Code host delivering additionalContext after /compact (PostCompact and
// SessionStart source=compact) is not exercised here; the plan's Step 8 E2E on a scratch PM session covers it.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const W8 = require("./feature-3019-pm-instructions/world");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pml-reinject-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts-top");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
const SIDECAR = "conv-lang-reinject.json";
const CONV_HEAD = "Respond to the user in japanese.";
const PM_HEAD = "[pm-instructions role=pm ";
const LIB = path.join(W8.ROOT, "hooks", "lib", "periodic-reinject.js");
const DUE = { count: 9, epoch: 0, calls: [] };

const S = W8.makeShared(TMP);
const w = W8.makeWorld(S, "pml-reinject");
const ENV = (lang) => ({ AGENTS_STATE_DIR: path.join(TMP, "agents-state"), CONV_LANG: lang });
const tpath = (sid) => path.join(S.transcripts, `${sid}.jsonl`);
const grow = (sid, n) => fs.appendFileSync(tpath(sid), "x".repeat(n));
const carFile = (dir, sid) => path.join(dir, `${sid}.control`, SIDECAR);
const car = (sid) => {
  const f = carFile(w.state, sid);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {};
};
const seed = (dir, sid, obj) => { fs.mkdirSync(path.dirname(carFile(dir, sid)), { recursive: true }); fs.writeFileSync(carFile(dir, sid), JSON.stringify(obj)); };
let tu = 0;
const fire = (sid, event, lang, over) => w.hook(event === "PostCompact" ? "post-compact.js" : event === "SessionStart" ? "session-start.js" : "conv-lang-reinject.js",
  sid, event, ENV(lang), Object.assign(event === "PostToolUse" ? { tool_name: "Bash", tool_use_id: `toolu_3056_${++tu}` } : {}, over));
const eventName = (r) => { try { return (JSON.parse(r.out.trim()).hookSpecificOutput || {}).hookEventName; } catch (_) { return undefined; } };
const count = (s, sub) => s.split(sub).length - 1;
let seq = 0;
function pmSession() {
  const sid = W8.P.uuid(0x30560600 + ++seq);
  w.pm(sid, W8.P.pm({ id: `pm-pmlre${String(seq).padStart(5, "0")}`, name: `PM-re${seq}`, issues: [6100 + seq] }));
  grow(sid, 5000);
  return sid;
}

caseBegin("periodic-carries-no-pm-payload", "hooks/conv-lang-reinject.js");
test("T6 (#3280): the due periodic run emits CONV_LANG but no pm payload (#3228 S7 inverted)", () => {
  const sid = pmSession();
  seed(w.state, sid, DUE);
  const r = fire(sid, "PostToolUse", "japanese");
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(r.ctx.includes(CONV_HEAD), `CONV_LANG directive missing: ${r.ctx.slice(0, 200)}`);
  assert.ok(!r.ctx.includes(PM_HEAD), `the periodic run must not carry the pm payload: ${r.ctx.slice(0, 300)}`);
});
test("T6 (#3280): with a noop CONV_LANG the due run emits nothing for a PM session", () => {
  const sid = pmSession();
  seed(w.state, sid, DUE);
  assert.strictEqual(fire(sid, "PostToolUse", "english").ctx, "");
});
caseEnd();

caseBegin("post-compact-arms-once", "hooks/post-compact.js");
test("T6 (#3280): PostCompact arms pendingOnce with pm and resets the count", () => {
  const sid = pmSession();
  seed(w.state, sid, { count: 6, epoch: 1, calls: [] });
  assert.strictEqual(fire(sid, "PostCompact", "english").code, 0);
  const c = car(sid);
  assert.deepStrictEqual([c.count, c.epoch, c.baselineBytes, Array.isArray(c.pendingOnce) && c.pendingOnce.includes("pm")],
    [0, 2, undefined, true], JSON.stringify(c));
});
test("T6: the first PostToolUse after PostCompact emits the pm payload once, as PostToolUse; the second does not", () => {
  const sid = pmSession();
  fire(sid, "PostToolUse", "english");
  fire(sid, "PostCompact", "english");
  const first = fire(sid, "PostToolUse", "english");
  assert.strictEqual(count(first.ctx, PM_HEAD), 1, `pm payload once expected: ${first.ctx.slice(0, 300)}`);
  assert.strictEqual(eventName(first), "PostToolUse");
  assert.strictEqual(fire(sid, "PostToolUse", "english").ctx, "", "the second PostToolUse must not repeat the pm payload");
  for (let i = 0; i < 10; i++) assert.ok(!fire(sid, "PostToolUse", "english").ctx.includes(PM_HEAD), "a later periodic run must not carry the pm payload");
});
test("T6: the first UserPromptSubmit after PostCompact emits the pm payload once, as UserPromptSubmit", () => {
  const sid = pmSession();
  fire(sid, "PostToolUse", "english");
  fire(sid, "PostCompact", "english");
  const first = fire(sid, "UserPromptSubmit", "english", { prompt: "go on" });
  assert.strictEqual(count(first.ctx, PM_HEAD), 1, `pm payload once expected: ${first.ctx.slice(0, 300)}`);
  assert.strictEqual(eventName(first), "UserPromptSubmit");
  assert.ok(!fire(sid, "PostToolUse", "english").ctx.includes(PM_HEAD), "the pm payload must not come twice");
});
caseEnd();

caseBegin("session-start-arms-only-on-compact", "hooks/session-start.js");
test("T6: a SessionStart with source compact arms the pm payload", () => {
  const sid = pmSession();
  fire(sid, "SessionStart", "english", { source: "compact" });
  const c = car(sid);
  assert.ok(Array.isArray(c.pendingOnce) && c.pendingOnce.includes("pm"), JSON.stringify(c));
  assert.strictEqual(count(fire(sid, "PostToolUse", "english").ctx, PM_HEAD), 1);
});
// #3056 p3 S1: a SessionStart event is the body hook plus pm-duties-slot.js 1..n; the slots mark the parts they printed,
// so the drain on the next PostToolUse skips them (S1-6). The event is run whole here, as the host runs it.
for (const source of ["startup", "resume", "clear"]) {
  test(`T6 (#3280): a SessionStart with source ${source} does not arm, resets the count; the next PostToolUse emits nothing`, () => {
    const sid = pmSession();
    seed(w.state, sid, { count: 5, epoch: 0, calls: [] });
    w.eventCtx("session-start.js", sid, "SessionStart", ENV("english"), { source });
    const c = car(sid);
    assert.ok(!(Array.isArray(c.pendingOnce) && c.pendingOnce.length), JSON.stringify(c));
    assert.deepStrictEqual([c.count, c.baselineBytes], [0, undefined], `the count resets: ${JSON.stringify(c)}`);
    assert.strictEqual(fire(sid, "PostToolUse", "english").ctx, "");
  });
}
caseEnd();

// In-process cases on stub payloads: the sidecar contract of armOnce and run, apart from role resolution.
caseBegin("arm-once-sidecar-contract", "hooks/lib/periodic-reinject.js");
const CONV = { name: "conv-lang", active: () => true, render: () => "CONV-TEXT" };
const ONCE = { name: "pm", once: true, active: () => true, render: () => "PM-TEXT" };
let calls = 0;
function libSession(n) {
  const sid = W8.P.uuid(0x30560700 + n);
  const tp = path.join(TMP, `lib-${n}.jsonl`);
  fs.writeFileSync(tp, "");
  return { sid, ev: (name) => ({ session_id: sid, transcript_path: tp, hook_event_name: name, tool_name: "Bash", tool_use_id: `toolu_lib_${++calls}` }) };
}
const readCar = (sid) => require(path.join(W8.ROOT, "hooks", "lib", "control-sidecar")).readSidecar(sid, SIDECAR);
test("T6 (#3280): periodic-reinject.js exports armOnce(sid, names)", () => {
  assert.strictEqual(typeof require(LIB).armOnce, "function", "armOnce is not exported");
});
test("T6 (#3280): armOnce resets the count and writes pendingOnce in one sidecar object", () => {
  const lib = require(LIB);
  const s = libSession(1);
  seed(process.env.WORKFLOW_STATE_DIR, s.sid, { count: 5, epoch: 1, calls: [{ id: "x" }] });
  lib.armOnce(s.sid, ["pm"]);
  const c = readCar(s.sid);
  assert.deepStrictEqual([c && c.count, c && c.epoch, c && c.calls, c && c.pendingOnce], [0, 2, [], ["pm"]], JSON.stringify(c));
});
test("T6 (#3280): a count reset by UserPromptSubmit in between keeps pendingOnce; the once payload then comes once", () => {
  const lib = require(LIB);
  const s = libSession(2);
  lib.armOnce(s.sid, ["pm"]);
  assert.strictEqual(lib.run(s.ev("UserPromptSubmit"), [CONV]), null, "a run without the once payload emits nothing");
  const c = readCar(s.sid);
  assert.deepStrictEqual([c.count, c.pendingOnce], [0, ["pm"]], `pendingOnce lost: ${JSON.stringify(c)}`);
  const out = lib.run(s.ev("PostToolUse"), [CONV, ONCE]);
  assert.ok(typeof out === "string" && count(out, "PM-TEXT") === 1, String(out));
  assert.ok(!String(lib.run(s.ev("PostToolUse"), [CONV, ONCE])).includes("PM-TEXT"), "the once payload came twice");
});
test("T6 (#3280): the due periodic run carries the non-once payloads only", () => {
  const lib = require(LIB);
  const s = libSession(3);
  assert.strictEqual(lib.run(s.ev("PostToolUse"), [CONV, ONCE]), null, "the first call is not due");
  seed(process.env.WORKFLOW_STATE_DIR, s.sid, DUE);
  const out = lib.run(s.ev("PostToolUse"), [CONV, ONCE]);
  assert.ok(typeof out === "string" && out.includes("CONV-TEXT"), String(out));
  assert.ok(!out.includes("PM-TEXT"), `a once payload must not ride the periodic run: ${out}`);
});
caseEnd();

// #3056 p3 Step 2: the queue payload ({name, queue:true, take(sid)}) gives one chunk per event, apart from the call count;
// a once payload's active() runs only while it is pending.
caseBegin("queue-payload-one-chunk-per-event", "hooks/lib/periodic-reinject.js");
test("p3: a queue payload emits one taken chunk per event, on calls that are not due, until take gives null", () => {
  const lib = require(LIB);
  const s = libSession(4);
  lib.run(s.ev("PostToolUse"), [CONV]);
  const items = ["CHUNK-1", "CHUNK-2"];
  const takes = [];
  const QUEUE = { name: "pm-cont", queue: true, take: (sid) => { takes.push(sid); return items.length ? items.shift() : null; } };
  const outs = [0, 1, 2].map(() => lib.run(s.ev("PostToolUse"), [CONV, QUEUE]));
  assert.ok(String(outs[0]).includes("CHUNK-1") && !String(outs[0]).includes("CHUNK-2"), `first event: one chunk: ${outs[0]}`);
  assert.ok(String(outs[1]).includes("CHUNK-2"), `second event: the next chunk: ${outs[1]}`);
  assert.ok(!String(outs[2]).includes("CHUNK"), `an empty queue emits no chunk: ${outs[2]}`);
  assert.ok(takes.length >= 2 && takes.every((x) => x === s.sid), `take is called with the session id: ${JSON.stringify(takes)}`);
});
caseEnd();

caseBegin("once-active-only-when-pending", "hooks/lib/periodic-reinject.js");
test("p3: a once payload's active() is not evaluated while nothing is pending, and once after armOnce", () => {
  const lib = require(LIB);
  const s = libSession(5);
  let calls = 0;
  const SPY = { name: "pm", once: true, active: () => { calls++; return true; }, render: () => "PM-SPY" };
  lib.run(s.ev("PostToolUse"), [CONV, SPY]);
  lib.run(s.ev("PostToolUse"), [CONV, SPY]);
  assert.strictEqual(calls, 0, "active() ran with no pendingOnce (a role lookup per event)");
  lib.armOnce(s.sid, ["pm"]);
  const out = lib.run(s.ev("PostToolUse"), [CONV, SPY]);
  assert.ok(String(out).includes("PM-SPY"), String(out));
  assert.strictEqual(calls, 1, "active() ran once for the pending once payload");
});
caseEnd();

caseBegin("once-workflow-per-sid-opts", "hooks/conv-lang-reinject.js");
test("p3 row 12: after compaction a workflow session's once payload resolves its PM from its own closes issues", () => {
  const pmSid = W8.P.uuid(0x30560800);
  const wf = W8.P.uuid(0x30560801);
  w.pm(pmSid, W8.P.pm({ id: "pm-pmlrewfaa", name: "PM-rewf", issues: [6190] }));
  w.plain(wf);
  w.intent(wf, ["#6190"]);
  grow(wf, 5000);
  const pre = w.hook("session-start-followup.js", wf, "SessionStart", ENV("english"), { source: "startup" });
  assert.ok(pre.ctx.includes("[pm-instructions role=workflow"), `fixture: the follow-up SessionStart hook resolves the workflow role: ${pre.ctx.slice(0, 300)} ${pre.err.slice(0, 300)}`);
  fire(wf, "PostToolUse", "english");
  fire(wf, "PostCompact", "english");
  const r = fire(wf, "PostToolUse", "english");
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(r.ctx.includes("[pm-instructions role=workflow"), `no workflow once payload: ${r.ctx.slice(0, 300)}`);
  assert.ok(r.ctx.includes("PM-rewf"), `the PM of the closes issue is not named: ${r.ctx.slice(0, 300)}`);
});
caseEnd();

caseBegin("continuation-drained-by-reinject", "hooks/conv-lang-reinject.js");
test("p3: a chunk waiting in the continuation sidecar rides the next PostToolUse of the PM session, once", () => {
  const sid = pmSession();
  fire(sid, "PostToolUse", "english");
  const CT = path.join(W8.ROOT, "hooks", "lib", "pm-instructions", "continuation.js");
  assert.ok(fs.existsSync(CT), "continuation.js is not implemented yet");
  w.within(() => require(CT).enqueue(sid, ["CONT-3056-A"], { mode: "append" }));
  const r = fire(sid, "PostToolUse", "english");
  assert.ok(r.ctx.includes("CONT-3056-A"), `the queued chunk did not ride the event: ${r.ctx.slice(0, 300)}`);
  assert.ok(!fire(sid, "PostToolUse", "english").ctx.includes("CONT-3056-A"), "the chunk came twice");
});
caseEnd();

// #3056 p3 merge on #3280: a once render of false (the duties went to the queue, or no role applies) consumes the
// pending name with no output; "" or a throw keeps it pending (#3280's contract). Without that, the PM payload's
// onceText would re-enqueue the whole duties (mode replace) on every event and restart the drain.
caseBegin("once-render-false-consumed", "hooks/lib/periodic-reinject.js");
test("p3: a once render of false is consumed with no output; \"\" and a throw keep it pending", () => {
  const lib = require(LIB);
  for (const [n, label, render, kept] of [[6, "false", () => false, false], [7, "\"\"", () => "", true], [8, "a throw", () => { throw new Error("boom"); }, true]]) {
    const s = libSession(n);
    let renders = 0;
    const P = { name: "pm", once: true, active: () => true, render: () => { renders++; return render(); } };
    lib.armOnce(s.sid, ["pm"]);
    assert.strictEqual(lib.run(s.ev("PostToolUse"), [P]), null, `${label}: no output`);
    assert.strictEqual((readCar(s.sid).pendingOnce || []).includes("pm"), kept, `${label}: pendingOnce ${JSON.stringify(readCar(s.sid))}`);
    lib.run(s.ev("PostToolUse"), [P]);
    assert.strictEqual(renders, kept ? 2 : 1, `${label}: render calls after a second event`);
  }
});
test("p3: with the real PM payload, the compaction delivery queued on one event is not re-enqueued on the next", () => {
  const sid = pmSession();
  fire(sid, "PostToolUse", "english");
  fire(sid, "PostCompact", "english");
  const queueFile = path.join(w.state, `${sid}.control`, "pm-duties-continuation.json");
  const first = fire(sid, "PostToolUse", "english");
  assert.strictEqual(count(first.ctx, PM_HEAD), 1, `the first chunk rides the event: ${first.ctx.slice(0, 300)}`);
  assert.ok(!(car(sid).pendingOnce || []).includes("pm"), `pm still pending after its delivery was queued: ${JSON.stringify(car(sid))}`);
  assert.ok(fs.existsSync(queueFile), "fixture: the PM duties were not queued");
  const id = JSON.parse(fs.readFileSync(queueFile, "utf8")).id;
  const second = fire(sid, "PostToolUse", "english");
  assert.ok(!second.ctx.includes(PM_HEAD), `the duties head came again: ${second.ctx.slice(0, 300)}`);
  assert.strictEqual(JSON.parse(fs.readFileSync(queueFile, "utf8")).id, id, "the queue was re-enqueued on the next event");
});
caseEnd();
