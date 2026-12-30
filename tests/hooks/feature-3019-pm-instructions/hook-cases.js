"use strict";
// SessionStart / PostCompact cases of tests/hooks/feature-3019-pm-instructions-cli-hooks.js (#3019). No case markers.
// Both hooks append the library's output verbatim (a PM block in the #3056 p3 hook order, hookForm), except that a
// SessionStart PM block is split into part 0 + slot parts of the same event (#3056 p3 S1, see delivered()); a failing
// library never costs the session-id line.
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { gitInit } = require("../../lib/harness");
const { contextOf } = require("../../lib/hook-context");
const W8 = require("./world");

const { P, MD_ENV, fixtureMd, makeWorld } = W8;
const ANNOUNCE = "Current workflow session_id: ";
const bad = (r) => `code=${r.code} ctx=${JSON.stringify(r.ctx.slice(-800))} err=${JSON.stringify(r.err.slice(0, 300))}`;
const HOOKS = [["session-start.js", "SessionStart"], ["post-compact.js", "PostCompact"]];
// #3380: SessionStart runs two hooks. session-start.js prints the session-id line and a PM's own duties; a workflow
// session's owner PM needs a lookup, so its block comes from session-start-followup.js.
const FOLLOWUP = "session-start-followup.js";
const ownerHook = (file) => (file === "session-start.js" ? FOLLOWUP : file);
// noBlock(r) -> asserts a hook run that succeeded and injected no duties block.
const noBlock = (r) => {
  assert.strictEqual(r.code, 0, bad(r));
  assert.ok(!r.ctx.includes("[pm-instructions"), bad(r));
};

// hookForm(value) -> the library block in the hook order (#3056 p3): a PM block puts the header, facts and Source
// (through the blank line after Source) first, then the QCD-KPI block, then the PM session body; others unchanged.
function hookForm(value) {
  if (!value.startsWith("[pm-instructions role=pm ")) return value;
  const lines = value.split("\n");
  // #3228 header forms: `[qcd-kpi]` (pml1) or `[qcd-kpi qcd_max_fixer_sessions=…]` (pml2).
  const q = lines.findIndex((l) => /^\[qcd-kpi[ \]]/.test(l));
  const h = lines.findIndex((l, i) => i > 0 && l === "" && lines[i - 1].startsWith("Source: "));
  assert.ok(q > h && h > 0, `fixture: no Source/QCD-KPI split in the library block: ${JSON.stringify(value)}`);
  const trim = (ls) => ls.join("\n").trimEnd();
  return [lines.slice(0, h + 1).join("\n"), trim(lines.slice(q)), trim(lines.slice(h + 1, q))].join("\n");
}

// delivered(w, file, sid, event, extra, over, value) -> asserts the hook event delivers the library block. On
// SessionStart a PM block is split (#3056 p3 S1): part 0 from session-start.js and the body in pm-duties-slot.js
// parts 1..n of the same event, so every line of hookForm(value) must arrive there in order (part head lines aside);
// otherwise the block is in the hook output verbatim. Returns the hook result (ctx = part 0 + slots on the split path).
function delivered(w, file, sid, event, extra, over, value) {
  const split = file === "session-start.js" && value.startsWith("[pm-instructions role=pm ");
  const r = split ? w.eventCtx(file, sid, event, extra, over) : w.hook(file, sid, event, extra, over);
  assert.strictEqual(r.code, 0, bad(r));
  if (!split) {
    assert.ok(r.ctx.includes(hookForm(value)), `library block not in the ${event} context: ${bad(r)}`);
    return r;
  }
  const got = r.ctx.split("\n").filter((l) => l.trim() && !/^\[PM duties part \d+\/\d+ set=/.test(l));
  let at = 0;
  for (const l of hookForm(value).split("\n").filter((x) => x.trim())) {
    const i = got.indexOf(l, at);
    assert.ok(i >= 0, `library line not delivered in order by part 0 + slots: ${JSON.stringify(l)}; ${bad(r)}`);
    at = i + 1;
  }
  return r;
}

function setup(S, which) {
  const w = makeWorld(S, `hook-${which}`);
  const pmSid = P.uuid(0x30190901);
  const wf = P.uuid(0x30190902);
  const plain = P.uuid(0x30190903);
  w.pm(pmSid, P.pm({ id: "pm-hookaaaaaa", name: "PM-hook", issues: [4901] }));
  w.plain(wf);
  w.intent(wf, ["#4901"]);
  w.plain(plain);
  return { w, pmSid, wf, plain };
}

// symmetry(S, which) -> the cases of one hook (which = 0 session-start, 1 post-compact).
function symmetry(S, which) {
  const { w, pmSid, wf, plain } = setup(S, which);
  const [file, event] = HOOKS[which];
  const md = { [MD_ENV]: S.md(`hook-${which}`, fixtureMd()) };
  for (const [label, sid, from] of [["workflow session", wf, ownerHook(file)], ["PM session", pmSid, file]]) {
    test(`hook-${event}: a ${label} carries the library output verbatim (${from})`, () => {
      const lib = w.probe({ sid, deadline: "hook" }, md);
      assert.strictEqual(typeof lib.value, "string", `the library gave no block: ${JSON.stringify(lib.value)}`);
      const r = delivered(w, from, sid, event, md, undefined, lib.value);
      assert.strictEqual(r.ctx.split("[pm-instructions role=").length - 1, 1, `block count: ${bad(r)}`);
    });
  }
  test(`hook-${event}: the md missing -> the session-id line survives and nothing is injected`, () => {
    const absent = { [MD_ENV]: S.md(`hook-absent-${which}`, null) };
    const r = w.hook(file, wf, event, absent);
    assert.ok(r.ctx.includes(`${ANNOUNCE}${wf}`), bad(r));
    noBlock(r);
    if (ownerHook(file) !== file) noBlock(w.hook(ownerHook(file), wf, event, absent));
  });
  test(`hook-${event}: a session with no PM role -> no block, the session-id line intact`, () => {
    const r = w.hook(file, plain, event, md);
    assert.ok(r.ctx.includes(`${ANNOUNCE}${plain}`), bad(r));
    noBlock(r);
    if (ownerHook(file) !== file) noBlock(w.hook(ownerHook(file), plain, event, md));
  });
}

// hookIn(w, S, file, event, sid, cwd, extra) -> {code, err, ctx}: the hook run with cwd as both the hook
// input `cwd` and the child process cwd (world.js pins both to the shared o/r repo).
// procCwd (optional) splits the child process cwd from the input cwd.
function hookIn(w, S, file, event, sid, cwd, extra, procCwd) {
  const input = JSON.stringify({ session_id: sid, hook_event_name: event, source: event === "SessionStart" ? "resume" : undefined, cwd, transcript_path: path.join(S.transcripts, `${sid}.jsonl`) });
  const env = w.env(Object.assign({ CLAUDE_PROJECT_DIR: cwd, GIT_CEILING_DIRECTORIES: path.dirname(cwd) }, extra));
  const r = cp.spawnSync(process.execPath, [path.join(W8.ROOT, "hooks", file)], { cwd: procCwd || cwd, env, input, encoding: "utf8", timeout: 90000 });
  return { code: r.status, err: `${r.stderr || ""}${r.error ? String(r.error) : ""}`, ctx: contextOf(file, event, r.stdout) };
}

function originDir(S, name, origin) {
  const d = path.join(S.tmp, `hook-cwd-${name}`);
  fs.mkdirSync(d, { recursive: true });
  if (origin === null) return d;
  gitInit(d);
  const g = cp.spawnSync("git", ["-C", d, "remote", "add", "origin", origin], { encoding: "utf8", timeout: 30000 });
  if (g.status !== 0) throw new Error(`git remote add: ${g.stderr}`);
  return d;
}

// hookHomeRepo: both hooks resolve a workflow session's bare intent #N against the hook cwd's origin (the
// owner spawn runs `bin/pm-state owner` there), so a PM holding ownerA/repoA#N is injected only when the
// session runs in ownerA/repoA; in ownerB/repoB no PM holds ownerB/repoB#N.
function hookHomeRepo(S) {
  const w = makeWorld(S, "hook-home");
  const pmSid = P.uuid(0x30190a01);
  const wf = P.uuid(0x30190a02);
  w.pm(pmSid, P.pm({ id: "pm-hookhomeaa", name: "PM-hookhome", issues: [{ number: 4950, repo: "ownerA/repoA" }] }));
  w.plain(wf);
  w.intent(wf, ["#4950"]);
  const md = { [MD_ENV]: S.md("hook-home", fixtureMd()) };
  const inA = originDir(S, "a", "https://github.com/ownerA/repoA.git");
  const inB = originDir(S, "b", "https://github.com/ownerB/repoB.git");
  const neutral = originDir(S, "none", null);
  for (const [announcer, event] of HOOKS) {
    const file = ownerHook(announcer);
    // `bin/pm-state owner` reads the origin of its own cwd, so only a neutral hook process cwd shows
    // whether the hook input cwd itself reaches resolveRole.
    test(`hook-home-repo-${event}: input cwd origin ownerA/repoA, process cwd without origin -> the PM block`, () => {
      const r = hookIn(w, S, file, event, wf, inA, md, neutral);
      assert.strictEqual(r.code, 0, bad(r));
      assert.ok(r.ctx.includes("[pm-instructions role=workflow"), `no workflow block: ${bad(r)}`);
      assert.ok(r.ctx.includes("PM-hookhome") && r.ctx.includes("pm-hookhomeaa"), `the PM is not named: ${bad(r)}`);
      assert.ok(!r.ctx.includes(pmSid), `the PM session id was injected: ${bad(r)}`);
    });
    test(`hook-home-repo-${event}: input cwd origin ownerB/repoB, process cwd without origin -> no PM block`, () => {
      const r = hookIn(w, S, file, event, wf, inB, md, neutral);
      assert.strictEqual(r.code, 0, bad(r));
      assert.ok(!r.ctx.includes("[pm-instructions role="), bad(r));
    });
    test(`hook-home-repo-${event}: cwd origin ownerA/repoA, bare intent #N held as ownerA/repoA#N -> the PM block`, () => {
      const r = hookIn(w, S, file, event, wf, inA, md);
      assert.strictEqual(r.code, 0, bad(r));
      assert.ok(r.ctx.includes("[pm-instructions role=workflow"), `no workflow block: ${bad(r)}`);
      assert.ok(r.ctx.includes("PM-hookhome") && r.ctx.includes("pm-hookhomeaa"), `the PM is not named: ${bad(r)}`);
      assert.ok(!r.ctx.includes(pmSid), `the PM session id was injected: ${bad(r)}`);
    });
    test(`hook-home-repo-${event}: cwd origin ownerB/repoB, the same bare intent #N -> no PM block`, () => {
      const r = hookIn(w, S, file, event, wf, inB, md);
      assert.strictEqual(r.code, 0, bad(r));
      assert.ok(!r.ctx.includes("[pm-instructions role="), bad(r));
      const a = file === announcer ? r : hookIn(w, S, announcer, event, wf, inB, md);
      assert.ok(a.ctx.includes(`${ANNOUNCE}${wf}`), bad(a));
      assert.ok(!a.ctx.includes("[pm-instructions role="), bad(a));
    });
  }
}

// startup: source only gates inheritance and the resume mark in session-start.js; the PM block depends on
// the session's own state and intent, so a fresh id gets none and an existing PM/workflow session gets its own.
function startup(S) {
  const w = makeWorld(S, "hook-startup");
  const pmSid = P.uuid(0x30190b01);
  const wf = P.uuid(0x30190b02);
  const fresh = P.uuid(0x30190b03);
  w.pm(pmSid, P.pm({ id: "pm-startupaaa", name: "PM-startup", issues: [4902] }));
  w.plain(wf);
  w.intent(wf, ["#4902"]);
  const md = { [MD_ENV]: S.md("hook-startup", fixtureMd()) };
  const START = { source: "startup" };
  test("hook-SessionStart-startup: a fresh session id without a state file -> no block, the session-id line intact", () => {
    assert.ok(!w.within(() => P.exists(fresh)), "the fresh id already has a state file");
    const r = w.hook("session-start.js", fresh, "SessionStart", md, START);
    assert.strictEqual(r.code, 0, bad(r));
    assert.ok(r.ctx.includes(`${ANNOUNCE}${fresh}`), bad(r));
    assert.ok(!r.ctx.includes("[pm-instructions"), bad(r));
  });
  for (const [label, sid, role, from] of [["workflow session", wf, "workflow", FOLLOWUP], ["PM session", pmSid, "pm", "session-start.js"]]) {
    test(`hook-SessionStart-startup: a ${label} gets the same block as on resume`, () => {
      const lib = w.probe({ sid, deadline: "hook" }, md);
      assert.strictEqual(typeof lib.value, "string", `the library gave no block: ${JSON.stringify(lib.value)}`);
      const r = delivered(w, from, sid, "SessionStart", md, START, lib.value);
      const a = from === "session-start.js" ? r : w.hook("session-start.js", sid, "SessionStart", md, START);
      assert.ok(a.ctx.includes(`${ANNOUNCE}${sid}`), bad(a));
      assert.ok(r.ctx.includes(`[pm-instructions role=${role} `), bad(r));
    });
  }
}

module.exports = { sessionStart: (S) => symmetry(S, 0), postCompact: (S) => symmetry(S, 1), hookHomeRepo, startup };
