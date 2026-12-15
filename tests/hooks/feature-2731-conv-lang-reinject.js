#!/usr/bin/env node
"use strict";
// Tests: hooks/conv-lang-reinject.js
// Tags: TL2, hooks, conv-lang, reinject, post-tool-use, user-prompt-submit, sidecar, fail-open, issue-3280, scope:issue-specific
// #2731 R1 on the #3280 count: in long autonomous stretches the CONV_LANG directive is re-injected on
// every 10th main-session PostToolUse (one count per tool_use_id). UserPromptSubmit resets the count;
// subagent calls, a no-op CONV_LANG, a legacy byte sidecar and an unwritable sidecar emit {}.
// TL3 gap (what this test does NOT catch):
// - the UserPromptSubmit / PostToolUse registrations firing under a real Claude Code host
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via
// bin/check-verification-gate.sh category: hook-registration.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { after, test } = require("node:test");
const { noNewFailures } = require("../lib/case-verdict");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "conv-reinject-"));
const CFG = path.join(TMP, "cfg");
const TRANSCRIPTS = path.join(TMP, "transcripts");
for (const d of [CFG, TRANSCRIPTS]) fs.mkdirSync(d);
process.env.AGENTS_MAIN_ROOT = CFG;
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = TRANSCRIPTS;
delete process.env.CONV_LANG;
delete process.env.PLAN_LANG;
after(() => {
  process.stdout.write(`Total: ${passed} passed, ${failed} failed\n`);
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const ROOT = path.join(__dirname, "..", "..");
const HOOK = path.join(ROOT, "hooks", "conv-lang-reinject.js");
const { readSidecar, sidecarPath } = require(path.join(ROOT, "hooks", "lib", "control-sidecar"));
const SUFFIX = "conv-lang-reinject.json";
const CONV_HEAD = "Respond to the user in japanese.";

let passed = 0;
let failed = 0;
function check(name, fn) {
  let why = null;
  try {
    const r = fn();
    if (typeof r === "string") why = r;
  } catch (e) {
    why = e && e.message ? e.message : String(e);
  }
  if (why === null) {
    passed += 1;
    process.stdout.write(`PASS: ${name}\n`);
  } else {
    failed += 1;
    process.stdout.write(`FAIL: ${name} — ${why}\n`);
  }
}
const show = (v) => (v === undefined ? "undefined" : JSON.stringify(v));
// verdict(fn) -> the node:test body of one case: it fails when a check inside fn failed.
const verdict = (fn) => () => noNewFailures(() => failed, fn);
function eq(got, want, what) {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what || "value"}: want=${show(want)} got=${show(got)}`);
}

const tpath = (sid) => path.join(TRANSCRIPTS, `${sid}.jsonl`);
const touch = (sid) => fs.appendFileSync(tpath(sid), "");
const car = (sid) => readSidecar(sid, SUFFIX) || {};
const count = (sid) => car(sid).count;
// seed(sid, obj) writes the sidecar directly: { count: 9 } makes the next PostToolUse the due 10th call.
const seed = (sid, obj) => {
  const f = sidecarPath(sid, SUFFIX);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(obj));
};
let tu = 0;
const nextId = () => `toolu_2731_${++tu}`;
const payload = (sid, event, extra) => Object.assign({ session_id: sid, transcript_path: tpath(sid), hook_event_name: event, tool_name: "Bash" },
  event === "PostToolUse" ? { tool_use_id: nextId() } : {}, extra || {});

// fire(input, env) -> parsed stdout of one hook run; throws unless it exits 0 with JSON on stdout.
function fire(input, env) {
  const e = Object.assign({}, process.env, { CONV_LANG: "japanese" }, env || {});
  const raw = typeof input === "string" ? input : JSON.stringify(input);
  const r = spawnSync(process.execPath, [HOOK], { input: raw, cwd: TMP, env: e, encoding: "utf8", timeout: 60000 });
  if (r.error || r.status !== 0) throw new Error(`hook exit=${r.status} err=${r.error} stderr=${String(r.stderr).slice(0, 200)}`);
  return JSON.parse(String(r.stdout).trim() || "null");
}
const post = (sid, env, extra) => fire(payload(sid, "PostToolUse", extra), env);
const isDirective = (out) => !!(out && out.hookSpecificOutput && out.hookSpecificOutput.hookEventName === "PostToolUse" && String(out.hookSpecificOutput.additionalContext).startsWith(CONV_HEAD));

caseBegin("first-post-tool-use-counts", "hooks/conv-lang-reinject.js");
test("first-post-tool-use-counts", verdict(() => {
  const sid = "rj-first";
  touch(sid);
  check("B1: no sidecar -> first PostToolUse emits {}", () => eq(post(sid), {}, "output"));
  check("B2: ... and records count 1 with no byte baseline", () => eq([count(sid), car(sid).baselineBytes], [1, undefined], "[count, baselineBytes]"));
}));
caseEnd();

caseBegin("call-count-threshold", "hooks/conv-lang-reinject.js");
test("call-count-threshold", verdict(() => {
  const sid = "rj-count";
  touch(sid);
  const outs = [];
  for (let i = 0; i < 9; i++) { try { outs.push(post(sid)); } catch (e) { outs.push(String(e.message)); } }
  check("G1: calls 1-9 -> {} each", () => eq(outs, Array(9).fill({}), "outputs"));
  check("G1: ... and the count is 9", () => eq(count(sid), 9, "count"));
  let out = null;
  check("G2: the 10th call -> the CONV_LANG directive as PostToolUse additionalContext", () => { out = post(sid); eq(isDirective(out), true, `output ${show(out)}`); });
  check("G3: ... the directive is the one conv-lang renders (identical text)", () => {
    const prev = process.env.CONV_LANG;
    process.env.CONV_LANG = "japanese";
    const p = require.resolve(path.join(ROOT, "hooks", "lib", "conv-lang"));
    delete require.cache[p];
    const want = require(p).getConvLangInjection();
    if (prev === undefined) delete process.env.CONV_LANG; else process.env.CONV_LANG = prev;
    eq(out && out.hookSpecificOutput && out.hookSpecificOutput.additionalContext, want, "additionalContext");
  });
  check("G4: ... the count returns to 0", () => eq(count(sid), 0, "count"));
  check("G5: the next call after an injection -> {} (emitted once)", () => eq(post(sid), {}, "output"));
  const more = [];
  for (let i = 0; i < 8; i++) { try { more.push(post(sid)); } catch (e) { more.push(String(e.message)); } }
  check("G6: calls 2-9 of the next stretch -> {} each", () => eq(more, Array(8).fill({}), "outputs"));
  check("G7: the 10th call of the next stretch -> injected again", () => eq(isDirective(post(sid)), true, "directive"));
}));
caseEnd();

caseBegin("same-tool-use-id-counts-once", "hooks/conv-lang-reinject.js");
test("same-tool-use-id-counts-once", verdict(() => {
  const sid = "rj-same-id";
  touch(sid);
  seed(sid, { count: 9, epoch: 0, calls: [] });
  const id = { tool_use_id: "toolu_2731_dup" };
  check("D1: the due call -> the directive", () => eq(isDirective(post(sid, {}, id)), true, "directive"));
  check("D2: the same tool_use_id again -> {} (the call was settled once)", () => eq(post(sid, {}, id), {}, "output"));
  check("D3: ... and the count is not advanced by the repeat", () => eq(count(sid), 0, "count"));
}));
caseEnd();

caseBegin("user-prompt-submit-resets-count", "hooks/conv-lang-reinject.js");
test("user-prompt-submit-resets-count", verdict(() => {
  const sid = "rj-ups";
  touch(sid);
  seed(sid, { count: 9, epoch: 4, calls: [], pendingOnce: ["pm"] });
  check("U1: UserPromptSubmit -> {} (lang-inject already carries this turn's directive)", () => eq(fire(payload(sid, "UserPromptSubmit", { prompt: "hi" })), {}, "output"));
  // This fixture session is not a PM session, so the hook drops the inactive pm once payload without emitting it.
  check("U2: ... the count is 0, the epoch advanced, the inactive pm once payload consumed", () => eq([count(sid), car(sid).epoch, car(sid).pendingOnce], [0, 5, undefined], "[count, epoch, pendingOnce]"));
  check("U3: so the call that was due before the prompt no longer triggers -> {}", () => eq(post(sid), {}, "output"));
  const kept = "rj-ups-reset";
  seed(kept, { count: 9, epoch: 4, calls: [], pendingOnce: ["pm"] });
  check("U4: the reset itself (resetCount) keeps pendingOnce", () => {
    const ok = require(path.join(ROOT, "hooks", "lib", "directive-ledger")).resetCount(kept);
    eq([ok, count(kept), car(kept).epoch, car(kept).pendingOnce], [true, 0, 5, ["pm"]], "[written, count, epoch, pendingOnce]");
  });
}));
caseEnd();

caseBegin("legacy-byte-sidecar-reads-as-count-zero", "hooks/conv-lang-reinject.js");
test("legacy-byte-sidecar-reads-as-count-zero", verdict(() => {
  const sid = "rj-legacy";
  fs.writeFileSync(tpath(sid), "y".repeat(2000));
  seed(sid, { baselineBytes: 999999 });
  check("S1: a legacy {baselineBytes} sidecar -> the first PostToolUse emits {}", () => eq(post(sid), {}, "output"));
  check("S2: ... it counts as call 1 and the next write drops baselineBytes", () => eq([count(sid), car(sid).baselineBytes], [1, undefined], "[count, baselineBytes]"));
}));
caseEnd();

caseBegin("no-op-conditions-emit-empty", "hooks/conv-lang-reinject.js");
test("no-op-conditions-emit-empty", verdict(() => {
  const sid = "rj-noop";
  touch(sid);
  seed(sid, { count: 9, epoch: 0, calls: [] });
  check("N1: subagent call (agent_id set) on a due count -> {}", () => eq(post(sid, {}, { agent_id: "agent-1" }), {}, "output"));
  check("N2: CONV_LANG unset on a due count -> {}", () => eq(post(sid, { CONV_LANG: "" }), {}, "output"));
  check("N3: CONV_LANG=english on a due count -> {}", () => eq(post(sid, { CONV_LANG: "english" }), {}, "output"));
  check("N4: CONV_LANG=any on a due count -> {}", () => eq(post(sid, { CONV_LANG: "any" }), {}, "output"));
  check("N4b: ... none of N1-N4 consumed the count", () => eq(count(sid), 9, "count"));
  check("N5: control — the same session with CONV_LANG=japanese does inject", () => eq(isDirective(post(sid)), true, "directive"));
  check("N6: no transcript_path -> {}", () => eq(fire({ session_id: "rj-nopath", hook_event_name: "PostToolUse", tool_use_id: nextId() }), {}, "output"));
  check("N7: no session_id -> {}", () => eq(fire({ transcript_path: tpath(sid), hook_event_name: "PostToolUse", tool_use_id: nextId() }), {}, "output"));
  check("N8: transcript file missing -> {}", () => eq(post("rj-missing"), {}, "output"));
  check("N9: malformed stdin -> {}", () => eq(fire("{not json"), {}, "output"));
  const noid = "rj-noid";
  touch(noid);
  seed(noid, { count: 9, epoch: 0, calls: [] });
  check("N10: no tool_use_id on a due count -> {}", () => eq(fire({ session_id: noid, transcript_path: tpath(noid), hook_event_name: "PostToolUse", tool_name: "Bash" }), {}, "output"));
  check("N10b: ... and the count and epoch are unchanged", () => eq([count(noid), car(noid).epoch], [9, 0], "[count, epoch]"));
}));
caseEnd();

caseBegin("unregistered-event-emits-empty", "hooks/conv-lang-reinject.js");
test("unregistered-event-emits-empty", verdict(() => {
  const sid = "rj-other-event";
  touch(sid);
  seed(sid, { count: 9, epoch: 0, calls: [] });
  const before = JSON.stringify(car(sid));
  check("E1: an unregistered event (PreToolUse) on a due count -> {}", () => eq(fire(payload(sid, "PreToolUse")), {}, "output"));
  check("E2: an unregistered event (Stop) on a due count -> {}", () => eq(fire(payload(sid, "Stop")), {}, "output"));
  check("E3: ... and the sidecar is unchanged", () => eq(JSON.stringify(car(sid)), before, "sidecar"));
  check("E4: control — PostToolUse on the same session does inject", () => eq(isDirective(post(sid)), true, "directive"));
}));
caseEnd();

caseBegin("path-traversal-session-id", "hooks/conv-lang-reinject.js");
test("path-traversal-session-id", verdict(() => {
  const sid = "../rj-escape";
  const outside = [path.dirname(process.env.WORKFLOW_STATE_DIR), TMP];
  // Files carry their mtime; directories only their name (the state dir itself may legitimately change).
  const stamp = (d, n) => { const st = fs.statSync(path.join(d, n)); return st.isDirectory() ? `${n}/` : `${n}@${st.mtimeMs}`; };
  const snap = () => outside.map((d) => fs.readdirSync(d).sort().map((n) => stamp(d, n)));
  touch(sid);
  const before = snap();
  let outs = [];
  try { for (let i = 0; i < 11; i++) outs.push(post(sid)); } catch (e) { outs = [String(e.message)]; }
  check("T1: an existing transcript under a traversal session_id -> {} on every PostToolUse, past 10 calls", () => eq(outs, Array(11).fill({}), "outputs"));
  check("T2: ... and nothing next to the state dir or the transcripts dir was created or modified", () => {
    const after = snap();
    eq(after[0], before[0], "state-dir parent listing");
    eq(after[1].filter((e) => !e.startsWith("rj-escape.jsonl@")), before[1].filter((e) => !e.startsWith("rj-escape.jsonl@")), "transcripts-dir parent listing");
  });
}));
caseEnd();

caseBegin("settings-registration", "hooks/conv-lang-reinject.js");
test("settings-registration", verdict(() => {
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
  const CMD = 'node "$AGENTS_MAIN_ROOT/hooks/conv-lang-reinject.js"';
  const matchersOf = (event) => ((settings.hooks || {})[event] || []).filter((g) => (g.hooks || []).some((h) => h.command === CMD)).map((g) => g.matcher);
  check("R1: the real settings.json registers the hook under UserPromptSubmit", () => eq(matchersOf("UserPromptSubmit").length, 1, "UserPromptSubmit groups"));
  check("R2: the real settings.json registers the hook under PostToolUse with matcher \"\"", () => eq(matchersOf("PostToolUse"), [""], "PostToolUse matchers"));
}));
caseEnd();

caseBegin("unwritable-sidecar-fails-open", "hooks/conv-lang-reinject.js");
test("unwritable-sidecar-fails-open", verdict(() => {
  const sid = "rj-locked";
  const stateDir = process.env.WORKFLOW_STATE_DIR;
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(path.join(stateDir, `${sid}.control`), "a regular file where the control dir should be");
  touch(sid);
  check("W1: sidecar cannot be written -> first PostToolUse still exits 0 with {}", () => eq(post(sid), {}, "output"));
  check("W2: ... and 10 more calls each exit 0 with {} (a failed update emits nothing)", () => {
    const outs = [];
    for (let i = 0; i < 10; i++) outs.push(post(sid));
    eq(outs, Array(10).fill({}), "outputs");
  });
  check("W3: UserPromptSubmit with an unwritable sidecar -> {}", () => eq(fire(payload(sid, "UserPromptSubmit")), {}, "output"));
  check("W4: fixture — the blocking file is still a file (no control dir was forced)", () => eq(fs.statSync(path.join(stateDir, `${sid}.control`)).isFile(), true, "isFile"));
}));
caseEnd();

caseBegin("sidecar-location", "hooks/lib/control-sidecar.js");
test("sidecar-location", verdict(() => {
  check("P1: fixture — the call-count ledger lives under <WORKFLOW_STATE_DIR>/<sid>.control/", () => eq(path.dirname(sidecarPath("rj-first", SUFFIX)), path.join(process.env.WORKFLOW_STATE_DIR, "rj-first.control"), "dir"));
}));
caseEnd();
