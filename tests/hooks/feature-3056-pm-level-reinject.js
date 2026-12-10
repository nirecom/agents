"use strict";
// Tests: hooks/lib/periodic-reinject.js, hooks/conv-lang-reinject.js, hooks/post-compact.js, hooks/session-start.js
// Tags: TL2, scope:issue-specific, issue-3056, pm-level, reinject, once-payload, post-compact, session-start, sidecar, conv-lang
// #3056 T6 (detail plan, branch B): the pm payload leaves the periodic re-injection (inverting #3228 S7's
// growth case) and is delivered once after a compaction: armOnce(sid, transcriptPath, names) writes the
// baseline and pendingOnce in one write; the next PostToolUse or UserPromptSubmit emits the pm payload once,
// under that event's hookEventName; a baseline write in between keeps pendingOnce; only a SessionStart with
// source "compact" arms.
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
const KB128 = 128 * 1024;
const SIDECAR = "conv-lang-reinject.json";
const CONV_HEAD = "Respond to the user in japanese.";
const PM_HEAD = "[pm-instructions role=pm ";
const LIB = path.join(W8.ROOT, "hooks", "lib", "periodic-reinject.js");

const S = W8.makeShared(TMP);
const w = W8.makeWorld(S, "pml-reinject");
const ENV = (lang) => ({ AGENTS_STATE_DIR: path.join(TMP, "agents-state"), CONV_LANG: lang });
const tpath = (sid) => path.join(S.transcripts, `${sid}.jsonl`);
const grow = (sid, n) => fs.appendFileSync(tpath(sid), "x".repeat(n));
const size = (sid) => fs.statSync(tpath(sid)).size;
const car = (sid) => {
  const f = path.join(w.state, `${sid}.control`, SIDECAR);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {};
};
const fire = (sid, event, lang, over) => w.hook(event === "PostCompact" ? "post-compact.js" : event === "SessionStart" ? "session-start.js" : "conv-lang-reinject.js",
  sid, event, ENV(lang), Object.assign(event === "PostToolUse" ? { tool_name: "Bash" } : {}, over));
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
test("T6: over 128 KB of growth the periodic run emits CONV_LANG but no pm payload (#3228 S7 inverted)", () => {
  const sid = pmSession();
  fire(sid, "PostToolUse", "japanese");
  grow(sid, KB128 + 10);
  const r = fire(sid, "PostToolUse", "japanese");
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(r.ctx.includes(CONV_HEAD), `CONV_LANG directive missing: ${r.ctx.slice(0, 200)}`);
  assert.ok(!r.ctx.includes(PM_HEAD), `the periodic run must not carry the pm payload: ${r.ctx.slice(0, 300)}`);
});
test("T6: with a noop CONV_LANG the periodic run over the threshold emits nothing for a PM session", () => {
  const sid = pmSession();
  fire(sid, "PostToolUse", "english");
  grow(sid, KB128 + 10);
  assert.strictEqual(fire(sid, "PostToolUse", "english").ctx, "");
});
caseEnd();

caseBegin("post-compact-arms-once", "hooks/post-compact.js");
test("T6: PostCompact arms pendingOnce with pm and moves the baseline to the transcript size", () => {
  const sid = pmSession();
  fire(sid, "PostToolUse", "english");
  grow(sid, 3000);
  assert.strictEqual(fire(sid, "PostCompact", "english").code, 0);
  const c = car(sid);
  assert.deepStrictEqual([c.baselineBytes, Array.isArray(c.pendingOnce) && c.pendingOnce.includes("pm")], [size(sid), true], JSON.stringify(c));
});
test("T6: the first PostToolUse after PostCompact emits the pm payload once, as PostToolUse; the second does not", () => {
  const sid = pmSession();
  fire(sid, "PostToolUse", "english");
  fire(sid, "PostCompact", "english");
  const first = fire(sid, "PostToolUse", "english");
  assert.strictEqual(count(first.ctx, PM_HEAD), 1, `pm payload once expected: ${first.ctx.slice(0, 300)}`);
  assert.strictEqual(eventName(first), "PostToolUse");
  assert.strictEqual(fire(sid, "PostToolUse", "english").ctx, "", "the second PostToolUse must not repeat the pm payload");
  grow(sid, KB128 + 10);
  assert.ok(!fire(sid, "PostToolUse", "english").ctx.includes(PM_HEAD), "a later periodic run must not carry the pm payload");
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
for (const source of ["startup", "resume", "clear"]) {
  test(`T6: a SessionStart with source ${source} does not arm; the next PostToolUse emits nothing`, () => {
    const sid = pmSession();
    fire(sid, "SessionStart", "english", { source });
    const c = car(sid);
    assert.ok(!(Array.isArray(c.pendingOnce) && c.pendingOnce.length), JSON.stringify(c));
    assert.strictEqual(c.baselineBytes, size(sid), "the baseline still moves to the transcript size");
    assert.strictEqual(fire(sid, "PostToolUse", "english").ctx, "");
  });
}
caseEnd();

// In-process cases on stub payloads: the sidecar contract of armOnce and run, apart from role resolution.
caseBegin("arm-once-sidecar-contract", "hooks/lib/periodic-reinject.js");
const CONV = { name: "conv-lang", active: () => true, render: () => "CONV-TEXT" };
const ONCE = { name: "pm", once: true, active: () => true, render: () => "PM-TEXT" };
function libSession(n) {
  const sid = W8.P.uuid(0x30560700 + n);
  const tp = path.join(TMP, `lib-${n}.jsonl`);
  fs.writeFileSync(tp, "x".repeat(4000));
  return { sid, tp, ev: (name) => ({ session_id: sid, transcript_path: tp, hook_event_name: name, tool_name: "Bash" }) };
}
test("T6: periodic-reinject.js exports armOnce(sid, transcriptPath, names)", () => {
  assert.strictEqual(typeof require(LIB).armOnce, "function", "armOnce is not exported");
});
test("T6: armOnce writes baseline and pendingOnce in one sidecar object", () => {
  const lib = require(LIB);
  assert.strictEqual(typeof lib.armOnce, "function", "armOnce is not exported");
  const s = libSession(1);
  lib.armOnce(s.sid, s.tp, ["pm"]);
  const c = require(path.join(W8.ROOT, "hooks", "lib", "control-sidecar")).readSidecar(s.sid, SIDECAR);
  assert.deepStrictEqual([c && c.baselineBytes, c && c.pendingOnce], [4000, ["pm"]], JSON.stringify(c));
});
test("T6: a baseline write by run in between keeps pendingOnce; the once payload then comes once", () => {
  const lib = require(LIB);
  assert.strictEqual(typeof lib.armOnce, "function", "armOnce is not exported");
  const s = libSession(2);
  lib.armOnce(s.sid, s.tp, ["pm"]);
  fs.appendFileSync(s.tp, "y".repeat(100));
  assert.strictEqual(lib.run(s.ev("UserPromptSubmit"), [CONV]), null, "a run without the once payload emits nothing");
  const c = require(path.join(W8.ROOT, "hooks", "lib", "control-sidecar")).readSidecar(s.sid, SIDECAR);
  assert.deepStrictEqual([c.baselineBytes, c.pendingOnce], [4100, ["pm"]], `pendingOnce lost: ${JSON.stringify(c)}`);
  const out = lib.run(s.ev("PostToolUse"), [CONV, ONCE]);
  assert.ok(typeof out === "string" && count(out, "PM-TEXT") === 1, String(out));
  assert.ok(!String(lib.run(s.ev("PostToolUse"), [CONV, ONCE])).includes("PM-TEXT"), "the once payload came twice");
});
test("T6: the periodic run over the threshold carries the non-once payloads only", () => {
  const lib = require(LIB);
  const s = libSession(3);
  assert.strictEqual(lib.run(s.ev("PostToolUse"), [CONV, ONCE]), null, "the first run only writes the baseline");
  fs.appendFileSync(s.tp, "z".repeat(KB128 + 10));
  const out = lib.run(s.ev("PostToolUse"), [CONV, ONCE]);
  assert.ok(typeof out === "string" && out.includes("CONV-TEXT"), String(out));
  assert.ok(!out.includes("PM-TEXT"), `a once payload must not ride the periodic run: ${out}`);
});
caseEnd();
