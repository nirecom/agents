#!/usr/bin/env node
// tests/hooks/feature-2935-user-verified.js
// Tests: hooks/confirm-checkpoint/user-verified.js, hooks/lib/resolve-cwd.js
// Tags: TL1, hooks, confirm-checkpoint, user-verified, delivery-path, pr-link, head-sha, resolve-cwd, fail-closed, staged-files, standalone-echo, scope:issue-specific
// TL3 gap: the module runs in-process with its collaborators (state read, session profile, audit and PM
// verdicts, git and forge head reads) replaced on their cached module objects; the presentation state is
// real. The child-process scenes live in feature-2935-approval-*.js; a real gh is not covered.
// #2935: USER_VERIFIED skips the PR head check only when the session provably delivers without a PR
// (direct push, bootstrap); a delivery that cannot be read runs the check (fail-closed). The cwd handed to
// the head read is resolveInputCwd's (tool_input.cwd before input.cwd, trimmed, else process.cwd()).
"use strict";

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert/strict");
const { test, after: afterAll } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f2935uv-"));
fs.mkdirSync(path.join(SCRATCH, "no-transcripts"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(SCRATCH, "no-transcripts");
delete process.env.CLAUDE_CODE_SESSION_ID;
process.env.CONV_LANG = "english";
process.chdir(SCRATCH);
afterAll(() => {
  process.chdir(os.tmpdir());
  restore();
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const ROOT = path.resolve(__dirname, "..", "..");
const lib = (rel) => require(path.join(ROOT, rel));
const UV = lib("hooks/confirm-checkpoint/user-verified.js");
const STATE_IO = lib("hooks/workflow-state/state-io.js");
const PROFILE = lib("hooks/workflow-state/session-profile.js");
const PRL = lib("hooks/lib/pr-link.js");
const PST = lib("hooks/lib/presentation-state.js");
const PEND = lib("hooks/lib/presentation-pending.js");
const AUDIT = lib("hooks/workflow-gate/user-verified-audit.js");
const PM = lib("hooks/workflow-gate/user-verified-pm-review.js");
const { resolveInputCwd } = lib("hooks/lib/resolve-cwd.js");
// #3229: these sessions are not bug fixes. The state they read is stubbed, so the signal is given as the judgement;
// the reproduction result itself is covered in feature-2935-approval-echo-retry.js.
const RESULT_LIB = "hooks/lib/reproduction-result.js";
const RESULT = fs.existsSync(path.join(ROOT, RESULT_LIB)) ? lib(RESULT_LIB) : {};
const realResultOf = RESULT.resultOf;
let asked = null; // the session handle() runs for; a result asked for another one refuses the dialog
RESULT.resultOf = (s) => (s === asked ? { kind: "not-required", line: "", key: "", why: "" }
  : { kind: "unreadable", line: "", key: "", why: `asked for ${s}, not ${asked}` });

const SHOWN = "a".repeat(40);
const OTHER = "b".repeat(40);
const URL = "https://github.com/example/demo/pull/77";
const ECHO = 'echo "<<WORKFLOW_USER_VERIFIED: the user verified the release>>"';
let n = 0;
const sid = () => `f2935uv${++n}`;

// withStubs(stubs, fn): lays [module, key, value] stubs on the cached module objects for fn, then restores.
function withStubs(stubs, fn) {
  const saved = stubs.map(([m, k]) => [m, k, m[k]]);
  for (const [m, k, v] of stubs) m[k] = v;
  try { return fn(); } finally { for (const [m, k, v] of saved) m[k] = v; }
}
// handle(input, s) -> {code, json}: handleUserVerified with process.exit and stdout captured. As with
// the real exit, nothing written after the first exit counts (a caller's catch cannot write again).
function handle(input, s) {
  asked = s;
  const exit = process.exit;
  const write = process.stdout.write;
  let out = "";
  let code = null;
  process.exit = (c) => { if (code === null) code = c === undefined ? 0 : c; throw Object.assign(new Error("exit"), { uvExit: true }); };
  process.stdout.write = (chunk) => { if (code === null) out += String(chunk); return true; };
  try {
    UV.handleUserVerified({ input, sid: s });
  } catch (e) {
    if (!e || !e.uvExit) throw e;
  } finally {
    process.exit = exit;
    process.stdout.write = write;
  }
  let json = {};
  try { json = out ? JSON.parse(out) : {}; } catch (_) { json = { unparsed: out }; }
  return { code, json, denied: (json.hookSpecificOutput || {}).permissionDecision === "deny", msg: String(json.systemMessage || ""),
    reason: String(json.reason || "") };
}
const inputOf = (s, o) => Object.assign({ session_id: s, hook_event_name: "PreToolUse", tool_name: "Bash", cwd: SCRATCH,
  tool_input: { command: ECHO, cwd: SCRATCH } }, o || {});
const MEMBER = UV.MEMBER;
const stageOf = (s) => (PST.readState(s, MEMBER).state || {}).stage;
// prCheck(s, readHead): the echo was asked for at SHOWN; the audit and the PM review are settled; readHead
// answers the PR head now.
function prCheck(s, readHead) {
  const calls = [];
  assert.equal(PST.advance(s, MEMBER, { version: SHOWN, turnId: "t1", stage: PST.STAGES.SENTINEL_ASKED }), "advanced", "fixture: state");
  const stubs = [
    [PEND, "isSuspended", () => false],
    [AUDIT, "judgeUserVerifiedAudit", () => ({ action: "approve" })],
    [PM, "checkUserVerifiedPmReview", () => ({ ok: true })],
    [PRL, "readHead", (cwd) => { calls.push(cwd); return readHead(cwd); }],
  ];
  return { stubs, calls };
}
const headAt = (sha) => () => ({ ok: true, url: URL, number: "77", headSha: sha });
const DELIVERY = {
  "readState throws": [[STATE_IO, "readState", () => { throw new Error("corrupt state"); }]],
  "resolveSessionProfile throws": [[STATE_IO, "readState", () => ({})], [PROFILE, "resolveSessionProfile", () => { throw new Error("no profile"); }]],
  "deliveryPath missing": [[STATE_IO, "readState", () => ({})], [PROFILE, "resolveSessionProfile", () => ({})]],
  "deliveryPath pull_request": [[STATE_IO, "readState", () => ({})], [PROFILE, "resolveSessionProfile", () => ({ deliveryPath: "pull_request" })]],
};
const DIRECT = [[STATE_IO, "readState", () => ({})], [PROFILE, "resolveSessionProfile", () => ({ deliveryPath: "direct" })]];

const pushState = (decision) => [[STATE_IO, "readState", () => ({ steps: { push_branch: { decision } } })],
  [PROFILE, "resolveSessionProfile", () => ({ deliveryPath: "pull_request" })]];

caseBegin("delivers-without-pr-only-on-proof", "hooks/confirm-checkpoint/user-verified.js");
test("deliversWithoutPr: true only for direct or bootstrap; every unreadable or other delivery is false", () => {
  withStubs(DIRECT, () => assert.equal(UV.deliversWithoutPr("s1", SCRATCH), true, "direct"));
  withStubs(pushState("bootstrap"), () => assert.equal(UV.deliversWithoutPr("s1", SCRATCH), true, "bootstrap"));
  withStubs(pushState("pushed"), () => assert.equal(UV.deliversWithoutPr("s1", SCRATCH), false, "another push decision"));
  for (const [name, stubs] of Object.entries(DELIVERY)) withStubs(stubs, () => assert.equal(UV.deliversWithoutPr("s1", SCRATCH), false, name));
});
caseEnd();

caseBegin("unreadable-delivery-checks-the-head", "hooks/confirm-checkpoint/user-verified.js");
for (const [name, dstubs] of Object.entries(DELIVERY)) {
  test(`${name}: the head is read and a moved head is denied (not-presented), no pr= line`, () => {
    const s = sid();
    const pc = prCheck(s, headAt(OTHER));
    const r = withStubs(dstubs.concat(pc.stubs), () => handle(inputOf(s), s));
    assert.equal(pc.calls.length, 1, `${name}: the PR head was not read`);
    assert.ok(r.denied && r.code === 0, `${name}: ${JSON.stringify(r.json)}`);
    assert.match(r.reason, /\(not-presented\)/, r.reason);
    assert.ok(!/\bpr=/.test(r.msg), r.msg);
  });
}
test("readState throws + the head unreadable: denied (unverifiable-head), never the direct-push dialog", () => {
  const s = sid();
  const pc = prCheck(s, () => ({ ok: false, reason: "forge down" }));
  const r = withStubs(DELIVERY["readState throws"].concat(pc.stubs), () => handle(inputOf(s), s));
  assert.ok(r.denied, JSON.stringify(r.json));
  assert.match(r.reason, /unverifiable-head/, r.reason);
});
test("readState throws + the head as shown: the dialog with the pr= line of that head", () => {
  const s = sid();
  const pc = prCheck(s, headAt(SHOWN));
  const r = withStubs(DELIVERY["readState throws"].concat(pc.stubs), () => handle(inputOf(s), s));
  assert.ok(!r.denied && r.code === 0, JSON.stringify(r.json));
  assert.ok(r.msg.includes(`[user-verified] pr=${URL} (#77 ${SHOWN.slice(0, 7)})`), r.msg);
});
test("#3229 readState throws, the result read for real: denied (reproduction-unreadable), /enforce-workflow-off named last", () => {
  assert.equal(typeof realResultOf, "function", `NOT YET IMPLEMENTED: ${RESULT_LIB}`);
  const s = sid();
  const pc = prCheck(s, headAt(SHOWN));
  const stubs = DELIVERY["readState throws"].concat(pc.stubs, [[RESULT, "resultOf", realResultOf]]);
  const r = withStubs(stubs, () => handle(inputOf(s), s));
  assert.ok(r.denied && /reproduction-unreadable/.test(r.reason), JSON.stringify(r.json));
  const at = ["reproduction-evidence run", "WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED", "/enforce-workflow-off"].map((w) => r.reason.indexOf(w));
  assert.ok(at[0] >= 0 && at[0] < at[1] && at[1] < at[2], `the ways out in order: ${r.reason}`);
  assert.equal(stageOf(s), PST.STAGES.SENTINEL_ASKED, "the presentation is not used up");
});
caseEnd();

caseBegin("direct-delivery-skips-the-head", "hooks/confirm-checkpoint/user-verified.js");
test("deliveryPath direct: no head read, the state untouched, the staged context without pr=", () => {
  const s = sid();
  const pc = prCheck(s, headAt(OTHER));
  const r = withStubs(DIRECT.concat(pc.stubs), () => handle(inputOf(s), s));
  assert.equal(pc.calls.length, 0, "the PR head was read on a direct push");
  assert.equal(stageOf(s), PST.STAGES.SENTINEL_ASKED, "a direct push moved the PR state");
  assert.ok(!r.denied && r.code === 0, JSON.stringify(r.json));
  assert.match(r.msg, /^\[user-verified\] staged=\d+/, r.msg);
  assert.ok(!/\bpr=/.test(r.msg), r.msg);
  assert.match(String((r.json.hookSpecificOutput || {}).additionalContext || ""), /direct push/, JSON.stringify(r.json));
});
test("no session id: the direct exception is not consulted and the check denies", () => {
  let profileReads = 0;
  const stubs = [[STATE_IO, "readState", () => { profileReads++; return {}; }], [PROFILE, "resolveSessionProfile", () => ({ deliveryPath: "direct" })]];
  const r = withStubs(stubs, () => handle(inputOf(""), ""));
  assert.equal(profileReads, 0, "the delivery was read without a session");
  assert.ok(r.denied, JSON.stringify(r.json));
  assert.match(r.reason, /unverifiable-session/, r.reason);
});
caseEnd();

// The dialog lists the files staged in the resolved cwd (git diff --cached), one line each, ahead of
// the pr= line; a cwd outside any repo shows staged=0.
const REPO = path.join(SCRATCH, "staged-repo");
function stagedRepo() {
  if (fs.existsSync(REPO)) return REPO;
  fs.mkdirSync(path.join(REPO, "dir"), { recursive: true });
  const git = (...a) => {
    const r = require("node:child_process").spawnSync("git", ["-C", REPO, ...a], { encoding: "utf8", timeout: 30000 });
    assert.equal(r.status, 0, `fixture: git ${a.join(" ")}: ${r.stderr}`);
  };
  git("init", "-q");
  git("config", "core.hooksPath", "/dev/null");
  for (const f of ["a.txt", "dir/b.txt", "unstaged.txt"]) fs.writeFileSync(path.join(REPO, f), `${f}\n`);
  git("add", "a.txt", "dir/b.txt");
  return REPO;
}
const STAGED = ["[user-verified] staged=2", "[user-verified] staged-file=a.txt", "[user-verified] staged-file=dir/b.txt"];
const inRepo = (s, cwd) => inputOf(s, { cwd, tool_input: { command: ECHO, cwd } });

caseBegin("dialog-lists-staged-files", "hooks/confirm-checkpoint/user-verified.js");
test("PR route: staged count, one staged-file line per staged file, then the pr= line; unstaged files are not listed", () => {
  const s = sid();
  const pc = prCheck(s, headAt(SHOWN));
  const r = withStubs(DELIVERY["deliveryPath pull_request"].concat(pc.stubs), () => handle(inRepo(s, stagedRepo()), s));
  assert.ok(!r.denied && r.code === 0, JSON.stringify(r.json));
  assert.deepEqual(r.msg.split("\n"), STAGED.concat([`[user-verified] pr=${URL} (#77 ${SHOWN.slice(0, 7)})`]), r.msg);
});
test("direct route: the same staged lines and no pr= line", () => {
  const s = sid();
  const r = withStubs(DIRECT, () => handle(inRepo(s, stagedRepo()), s));
  assert.ok(!r.denied && r.code === 0, JSON.stringify(r.json));
  assert.deepEqual(r.msg.split("\n"), STAGED, r.msg);
});
test("a cwd outside any repo: staged=0 and no staged-file line", () => {
  const s = sid();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "f2935uv-norepo-"));
  try {
    const r = withStubs(DIRECT, () => handle(inRepo(s, outside), s));
    assert.deepEqual(r.msg.split("\n"), ["[user-verified] staged=0"], r.msg);
  } finally { fs.rmSync(outside, { recursive: true, force: true }); }
});
caseEnd();

// #2935: only the standalone echo may open the release dialog; any compound form is denied
// (not-standalone) before the PR head is read, with the state unchanged.
const UV_COMPOUND = [
  ["chained with &&", `${ECHO} && git push`],
  ["chained with ;", `${ECHO}; git push`],
  ["$(...) inside the reason", 'echo "<<WORKFLOW_USER_VERIFIED: verified $(id)>>"'],
  ["newline-joined", `${ECHO}\ngit push`],
];
caseBegin("user-verified-standalone-echo-only", "hooks/confirm-checkpoint/user-verified.js");
function uvRun(command, extra) {
  const s = sid();
  const pc = prCheck(s, headAt(SHOWN));
  const stubs = DELIVERY["deliveryPath pull_request"].concat(pc.stubs, extra || []);
  const r = withStubs(stubs, () => handle(inputOf(s, { tool_input: { command, cwd: SCRATCH } }), s));
  return Object.assign(r, { stage: stageOf(s), heads: pc.calls.length });
}
for (const [name, command] of UV_COMPOUND) {
  test(`USER_VERIFIED ${name}: denied (not-standalone); no head read, the state unchanged`, () => {
    const r = uvRun(command);
    assert.ok(r.denied && r.code === 0, `${name}: ${JSON.stringify(r.json)}`);
    assert.match(r.reason, /USER_VERIFIED denied \(not-standalone\)/, r.reason);
    assert.deepEqual([r.heads, r.stage], [0, PST.STAGES.SENTINEL_ASKED], `${name}: head reads/stage`);
  });
}
test("USER_VERIFIED echo alone padded with whitespace: the dialog, recorded as reached", () => {
  const r = uvRun(`  ${ECHO}  \n`);
  assert.ok(!r.denied && r.code === 0, JSON.stringify(r.json));
  assert.equal(r.stage, PST.STAGES.DIALOG_REACHED);
  assert.ok(r.msg.includes(`[user-verified] pr=${URL}`), r.msg);
});
// The direct delivery pair: the standalone rule holds whatever the delivery path is.
const uvDirect = (command) => withStubs(DIRECT, () => { const s = sid(); return handle(inputOf(s, { tool_input: { command, cwd: SCRATCH } }), s); });
for (const [name, command] of UV_COMPOUND) test(`USER_VERIFIED direct delivery, ${name}: denied (not-standalone)`, () => {
  const r = uvDirect(command);
  assert.ok(r.denied && /USER_VERIFIED denied \(not-standalone\)/.test(r.reason), `${name}: ${JSON.stringify(r.json)}`);
});
test("USER_VERIFIED direct delivery, echo alone: the direct-push dialog", () => {
  const r = uvDirect(`  ${ECHO}  \n`);
  assert.ok(!r.denied && /^\[user-verified\] staged=\d+/.test(r.msg), JSON.stringify(r.json));
});
caseEnd();

// A check that cannot finish denies, and the echo can be asked for again: the state stays as it was.
caseBegin("user-verified-unfinished-check-denies", "hooks/confirm-checkpoint/user-verified.js");
const boom = () => { throw new Error("injected"); };
for (const [name, cause, extra] of [
  ["the PR head read throws", "check-threw", [[PRL, "readHead", boom]]],
  ["the audit judgment throws", "check-threw", [[AUDIT, "judgeUserVerifiedAudit", boom]]],
  ["the state cannot be written", "unwritable-state", [[PST, "advance", () => "failed"]]],
]) {
  test(`USER_VERIFIED: ${name} -> denied (${cause}), the state unchanged`, () => {
    const r = uvRun(ECHO, extra);
    assert.ok(r.denied && r.code === 0, JSON.stringify(r.json));
    assert.ok(r.reason.includes(`(${cause})`), r.reason);
    assert.equal(r.stage, PST.STAGES.SENTINEL_ASKED);
  });
}
caseEnd();

caseBegin("resolve-input-cwd-rule", "hooks/lib/resolve-cwd.js");
test("resolveInputCwd: a trimmed non-empty string, else process.cwd()", () => {
  const cases = [
    ["plain", "/repo", "/repo"], ["padded", "  /repo \n", "/repo"], ["empty", "", process.cwd()],
    ["blank", "   ", process.cwd()], ["undefined", undefined, process.cwd()], ["null", null, process.cwd()],
    ["number", 42, process.cwd()], ["object", { cwd: "/repo" }, process.cwd()],
  ];
  for (const [name, raw, want] of cases) assert.equal(resolveInputCwd(raw), want, name);
});
test("USER_VERIFIED reads the head in tool_input.cwd, else input.cwd (trimmed), else process.cwd()", () => {
  const other = fs.mkdtempSync(path.join(SCRATCH, "cwd-"));
  const norm = (p) => path.resolve(p).replace(/\\/g, "/").toLowerCase();
  const cases = [
    { name: "tool_input.cwd wins", o: { cwd: other, tool_input: { command: ECHO, cwd: SCRATCH } }, want: SCRATCH },
    { name: "input.cwd when tool_input has none", o: { cwd: `  ${other}  `, tool_input: { command: ECHO } }, want: other },
    { name: "process.cwd() when neither", o: { cwd: "", tool_input: { command: ECHO } }, want: process.cwd() },
  ];
  for (const { name, o, want } of cases) {
    const s = sid();
    const pc = prCheck(s, headAt(SHOWN));
    withStubs(DELIVERY["readState throws"].concat(pc.stubs), () => handle(inputOf(s, o), s));
    assert.equal(pc.calls.length, 1, name);
    assert.equal(norm(pc.calls[0]), norm(want), name);
  }
});
caseEnd();
