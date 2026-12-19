#!/usr/bin/env node
"use strict";
// Tests: hooks/gate-reset-from-sentinel.js, settings.json
// Tags: TL2, reset-from, reentry-limit, pretooluse, permission, settings, scope:issue-specific, pwsh-not-required
// #2852 / #3143: the RESET_FROM PreToolUse gate allows the canonical echo, asks (`reentry-limit: <steps>`
// plus the reset reason block) when this reset takes a complete step to 3 reentries, asks on lookalikes
// and on runInTerminal / runCommands, and abstains otherwise. Its one deny (a limit-reaching reset
// without tool_use_id) is tests/hooks/feature-3143-reentry-limit.js's. settings.json registers the hook.
// TL3 gap: live claude -p firing is tests/hooks/TL3-hook-reset-from-gate.sh's (Bash only); neither file
// catches runInTerminal / runCommands on a live host, nor two RESET_FROM echoes racing in one turn.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const X = require("./feature-3143-reentry/fixture");
const { F } = X;
const E = X.env("f2852g");
after(() => { E.cleanup(); restore(); });

const HOOK = path.join(F.ROOT, "hooks", "gate-reset-from-sentinel.js");
const CUR = "review_security";

let n = 0;
const newSid = (tag) => `f2852g-${tag}-${++n}`;
const sentinel = (step, reason) => X.resetCmd(step, reason);
const bodyCmd = (body) => `echo "<<WORKFLOW_RESET_FROM_write_code: ${body}>>"`;

// runHook(sid, input, opts) - one PreToolUse call; answers { decision, reason } where decision is
// allow / ask / deny / none. An object input gets a fresh tool_use_id unless it carries one.
function runHook(sid, input, opts) {
  const o = opts || {};
  assert.ok(fs.existsSync(HOOK), "hooks/gate-reset-from-sentinel.js does not exist");
  const env = Object.assign(X.childEnv(E, o.cfg), { WORKFLOW_SESSION_ID: sid }, o.env || {});
  const body = typeof input === "string" ? input : JSON.stringify(Object.assign(
    { session_id: sid, cwd: E.REPO, hook_event_name: "PreToolUse", tool_use_id: `toolu_g${++n}` }, input));
  const done = spawnSync(process.execPath, [HOOK], { input: body, env, cwd: E.REPO, encoding: "utf8", timeout: 30000 });
  const lines = String(done.stdout || "").trim().split(/\r?\n/).filter(Boolean);
  let out = null;
  try { out = lines.length === 0 ? {} : JSON.parse(lines[lines.length - 1]); } catch { out = null; }
  assert.ok(!done.error && done.status === 0 && out !== null,
    `hook did not answer: status=${done.status} error=${done.error} stdout=${done.stdout} stderr=${done.stderr}`);
  if (out.decision === "block") return { decision: "deny", reason: String(out.reason || "") };
  const h = out.hookSpecificOutput;
  if (!h || !h.permissionDecision) return { decision: "none", reason: "" };
  return { decision: h.permissionDecision, reason: String(h.permissionDecisionReason || "") };
}
const bash = (command) => ({ tool_name: "Bash", tool_input: { command } });

function expectDecision(got, want, label) {
  assert.notStrictEqual(got.decision, "deny", `${label}: the hook does not deny an input with a tool_use_id (${got.reason})`);
  assert.strictEqual(got.decision, want, `${label}: ${JSON.stringify(got)}`);
}

// session(items) - a fresh session at review_security whose past resets carry their step_reentry
// events. Items are a target step or { to, reason }.
function session(items, tag) {
  const sid = newSid(tag || "s");
  const list = items || [];
  const ev = X.history(CUR, list.map((it) => (typeof it === "string" ? it : it.to)));
  let k = 0;
  for (const e of ev) {
    if (e.kind !== "reset") continue;
    const it = list[k++];
    if (it && typeof it === "object" && it.reason) e.reason = it.reason;
  }
  F.seed(sid, ev, { cwd: E.REPO });
  return sid;
}

caseBegin("not-a-sentinel-abstains", "hooks/gate-reset-from-sentinel.js");
test("commands without the sentinel and other tools get no decision", () => {
  const sid = session([]);
  for (const command of ["ls", "echo hello", "git status", 'echo "<<WORKFLOW_CONFIRM_OUTLINE: ok>>"']) {
    expectDecision(runHook(sid, bash(command)), "none", command);
  }
  expectDecision(runHook(sid, { tool_name: "Read", tool_input: { file_path: "x" } }), "none", "Read");
});
caseEnd();

caseBegin("canonical-sentinel-allow-and-ask", "hooks/gate-reset-from-sentinel.js");
test("no step reaches the reentry limit -> allow", () => {
  expectDecision(runHook(session([]), bash(sentinel("write_code"))), "allow", "first reset");
  expectDecision(runHook(session(["write_code"]), bash(sentinel("write_code"))), "allow", "second reset (count 2)");
});
test("this reset takes a step to 3 reentries -> ask with reentry-limit, the steps and the approval line", () => {
  const got = runHook(session([{ to: "write_code", reason: "beta-one" }, { to: "write_code", reason: "beta-two" }]), bash(sentinel("write_code")));
  expectDecision(got, "ask", "third reset");
  assert.match(got.reason, /reentry-limit/);
  assert.match(got.reason, /RESET_FROM_write_code needs your approval:/);
  for (const s of ["write_code", "run_tests"]) assert.ok(got.reason.includes(s), `${s} named: ${got.reason}`);
});
caseEnd();

// review_code_security C1 (HIGH): runInTerminal / runCommands may run pwsh, where U+201C / U+201D /
// U+201E delimit strings like `"`. Only Bash is judged; a non-Bash command tool always asks.
const terminal = (command) => ({ tool_name: "runInTerminal", tool_input: { command } });
const commands = (command) => ({ tool_name: "runCommands", tool_input: { commands: [command] } });
function expectNonBashAsk(got, label) {
  assert.notStrictEqual(got.decision, "allow", `${label}: a non-Bash command tool is never allowed (${got.reason})`);
  expectDecision(got, "ask", label);
  assert.ok(!/[\x00-\x09\x0b-\x1f\x7f]/.test(got.reason), `${label}: control character in ${JSON.stringify(got.reason)}`);
}
caseBegin("non-bash-command-tool-asks", "hooks/gate-reset-from-sentinel.js");
test("runInTerminal with the canonical safe echo asks with no reentry recorded", () => {
  expectNonBashAsk(runHook(session([], "nb-term"), terminal(sentinel("write_code"))), "runInTerminal canonical");
});
test("runCommands with one canonical safe element asks with no reentry recorded", () => {
  expectNonBashAsk(runHook(session([], "nb-cmds"), commands(sentinel("write_code"))), "runCommands canonical");
});
const SMART_QUOTES = [["U+201C", "\u{201C}"], ["U+201D", "\u{201D}"], ["U+201E", "\u{201E}"]];
for (const [name, q] of SMART_QUOTES) {
  const cmd = bodyCmd(`abc${q}; Remove-Item foo ;${q}`);
  test(`smart quote ${name} breakout: the command still matches RESET_FROM_RE_DQ`, () => {
    const { RESET_FROM_RE_DQ, hasUnsafeSentinelBody } = require(path.join(F.ROOT, "hooks", "lib", "sentinel-patterns.js"));
    const m = RESET_FROM_RE_DQ.exec(cmd);
    assert.ok(m && m[1] === "write_code", `fixture must reach stage 2 shape: ${cmd}`);
    assert.strictEqual(hasUnsafeSentinelBody(m[2]), false, "fixture must pass the Bash body check");
  });
  test(`runInTerminal smart quote ${name} breakout asks`, () => {
    expectNonBashAsk(runHook(session([], "nb-sq-term"), terminal(cmd)), `runInTerminal ${name}`);
  });
  test(`runCommands smart quote ${name} breakout asks`, () => {
    expectNonBashAsk(runHook(session([], "nb-sq-cmds"), commands(cmd)), `runCommands ${name}`);
  });
}
test("control: Bash with the same canonical safe echo still allows", () => {
  expectDecision(runHook(session([], "nb-bash"), bash(sentinel("write_code"))), "allow", "Bash canonical");
});
test("control: a non-Bash command without the RESET_FROM token gets no decision", () => {
  const sid = session([], "nb-none");
  const rows = [
    ["runInTerminal echo hello", terminal("echo hello")],
    ["runInTerminal other sentinel", terminal('echo "<<WORKFLOW_CONFIRM_OUTLINE: ok>>"')],
    ["runCommands ls, git status", { tool_name: "runCommands", tool_input: { commands: ["ls", "git status"] } }],
  ];
  for (const [label, input] of rows) expectDecision(runHook(sid, input), "none", label);
});
for (const [label, cmds] of [["commands as a string", sentinel("write_code")], ["commands with an empty element first", ["", sentinel("write_code")]]]) {
  test(`runCommands payload variant asks: ${label}`, () => {
    expectNonBashAsk(runHook(session([], "nb-shape"), { tool_name: "runCommands", tool_input: { commands: cmds } }), label);
  });
}
caseEnd();

caseBegin("sentinel-lookalikes-ask", "hooks/gate-reset-from-sentinel.js");
test("a chained, piped or multi-element sentinel asks even with no reentry recorded", () => {
  const sid = session([]);
  const s = sentinel("write_code");
  for (const command of [`${s} && ls`, `ls; ${s}`, `${s} | cat`, `${s} > out.txt`, `true || ${s}`]) {
    expectDecision(runHook(sid, bash(command)), "ask", command);
  }
  const two = { tool_name: "runCommands", tool_input: { commands: [s, "ls"] } };
  expectDecision(runHook(sid, two), "ask", "runCommands with two elements");
});
test("near-miss spellings of the sentinel ask", () => {
  const sid = session([]);
  const lookalikes = [
    'echo "<<WORKFLOW_RESET_FROM_write_code\u{FF1A} full-width colon>>"',
    'echo "<<WORKFLOW_RESET_FROM_write_code : space before colon>>"',
    'echo "<<WORKFLOW_RESET_FROM_WRITE_CODE: upper case>>"',
    "echo '<<WORKFLOW_RESET_FROM_write_code: single quotes>>'",
    'grep "<<WORKFLOW_RESET_FROM_write_code: as an argument>>" log.txt',
    'echo "<<WORKFLOW_RESET_FROM_write_code: no closing"',
  ];
  for (const command of lookalikes) expectDecision(runHook(sid, bash(command)), "ask", command);
});
caseEnd();

caseBegin("stage-two-failures-ask", "hooks/gate-reset-from-sentinel.js");
test("an unknown session asks", () => {
  expectDecision(runHook(newSid("unknown"), bash(sentinel("write_code"))), "ask", "no state file");
});
test("a state file that is not JSON asks", () => {
  const sid = newSid("json");
  fs.writeFileSync(F.statePath(sid), "{ not json", "utf8");
  expectDecision(runHook(sid, bash(sentinel("write_code"))), "ask", "invalid JSON state");
});
test("a decision past its time limit asks", () => {
  const got = runHook(session([]), bash(sentinel("write_code")), { env: { WORKFLOW_DECISION_TIME_LIMIT_MS: "1" } });
  expectDecision(got, "ask", "time limit 1 ms");
});
test("an unknown target step asks", () => {
  expectDecision(runHook(session([]), bash(sentinel("bogus_step"))), "ask", "bogus_step");
});
test("a reset past the current step asks", () => {
  expectDecision(runHook(session([]), bash(sentinel("docs"))), "ask", "docs while at review_security");
});
test("unreadable stdin is never allowed or denied", () => {
  // Stage 1 may abstain on a stdin read failure or ask; only the unsafe answers are excluded.
  const got = runHook(newSid("stdin"), "{ not json");
  assert.ok(["none", "ask"].includes(got.decision), JSON.stringify(got));
});
caseEnd();

caseBegin("confirm-flag-reaches-the-hook", "hooks/gate-reset-from-sentinel.js");
test("the hook reads the CONFIRM_* flags from AGENTS_MAIN_ROOT/.env", () => {
  const sid = session([]);
  expectDecision(runHook(sid, bash(sentinel("outline"))), "allow", "outline, all off");
  expectDecision(runHook(sid, bash(sentinel("outline")), { cfg: E.cfg({ CONFIRM_OUTLINE: "on" }) }), "ask", "outline, CONFIRM_OUTLINE=on");
});
test("#3038: a CONFIRM_* flag on no longer hides the reentry limit; the ask names both, the limit included", () => {
  // decideReset judges the limit before the structural confirm ask returns, so a limit-reaching reset
  // with a flag on answers "limit" with why "confirm-flag-not-off; reentry-limit: <steps>".
  const sid = session([{ to: "outline", reason: "gamma-one" }, { to: "outline", reason: "gamma-two" }], "cfl");
  const got = runHook(sid, bash(sentinel("outline")), { cfg: E.cfg({ CONFIRM_OUTLINE: "on" }) });
  expectDecision(got, "ask", "third reset to outline, CONFIRM_OUTLINE=on");
  assert.match(got.reason, /why: confirm-flag-not-off; reentry-limit: [^\n]*outline/, `why order: ${got.reason}`);
  assert.match(got.reason, /RESET_FROM_outline needs your approval:/, got.reason);
});
caseEnd();

caseBegin("ask-reason-block", "hooks/gate-reset-from-sentinel.js");
test("the reentry-limit ask reason names this reset and lists the most recent five reset reasons only", () => {
  const items = [];
  for (let i = 1; i <= 7; i++) items.push({ to: "write_code", reason: `alpha${i}` });
  const got = runHook(session(items, "block"), bash(sentinel("write_code", "alpha8")));
  expectDecision(got, "ask", "eighth reset");
  assert.match(got.reason, /reentry-limit/);
  assert.match(got.reason, /alpha8/, `this reset's reason: ${got.reason}`);
  for (let i = 3; i <= 7; i++) assert.ok(got.reason.includes(`alpha${i}`), `alpha${i} listed: ${got.reason}`);
  for (const old of ["alpha1", "alpha2"]) assert.ok(!new RegExp(`${old}(?!\\d)`).test(got.reason), `${old} dropped: ${got.reason}`);
});
caseEnd();

caseBegin("no-reservation-between-judgments", "hooks/gate-reset-from-sentinel.js");
test("audit WARN(2): judging twice records nothing; only a recorded reset moves the count", () => {
  // Below the limit the hook only reads: two evaluations allow and write nothing. The count moves
  // only when workflow-mark records the reset and its step_reentry events.
  const sid = session(["write_code"], "warn2");
  const before = X.events(sid).length;
  expectDecision(runHook(sid, bash(sentinel("write_code"))), "allow", "first evaluation");
  expectDecision(runHook(sid, bash(sentinel("write_code"))), "allow", "second evaluation");
  assert.strictEqual(X.events(sid).length, before, "an allow writes nothing");
  F.append(sid, X.history(CUR, ["write_code"]).slice(F.completeRange("workflow_init", CUR).length));
  expectDecision(runHook(sid, bash(sentinel("write_code"))), "ask", "after the reset was recorded");
});
caseEnd();

// #3267 S1: the reentry limit counts from the step's anchor (here a reset-gate-approved reentry), so a
// step that already reentered 3 times is under the limit again right after the approval.
caseBegin("limit-counts-from-the-anchor", "hooks/gate-reset-from-sentinel.js");
test("#3267: after a reset-gate-approved reentry the next two resets allow and the third after it asks", () => {
  const sid = session(["write_code", "write_code"], "anchor");
  const gated = (s, k) => Object.assign(X.reentryEv(s, "reset", `reset:anchor-${k}`), { approved_by: "reset-gate", ask_seq: 1 });
  F.append(sid, [gated("write_code", 1), gated("run_tests", 1)]);
  expectDecision(runHook(sid, bash(sentinel("write_code"))), "allow", "0 since the anchor");
  F.append(sid, ["write_code", "run_tests"].map((s) => X.reentryEv(s, "reset", "reset:anchor-2")));
  expectDecision(runHook(sid, bash(sentinel("write_code"))), "allow", "1 since the anchor");
  F.append(sid, ["write_code", "run_tests"].map((s) => X.reentryEv(s, "reset", "reset:anchor-3")));
  const got = runHook(sid, bash(sentinel("write_code")));
  expectDecision(got, "ask", "2 since the anchor: this reset is the third");
  assert.match(got.reason, /reentry-limit/);
});
test("#3267: a cycle_boundary is not an anchor — the count over it still reaches the limit", () => {
  const sid = session(["write_code", "write_code"], "anchor-cb");
  F.append(sid, [F.cycleBoundary(1)]);
  expectDecision(runHook(sid, bash(sentinel("write_code"))), "ask", "third reset across a cycle_boundary");
});
caseEnd();

caseBegin("settings-registration", "settings.json");
const settings = () => JSON.parse(fs.readFileSync(path.join(F.ROOT, "settings.json"), "utf8"));
const hookRows = (event) => (settings().hooks[event] || []).flatMap((e) => (e.hooks || []).map((h) => Object.assign({ matcher: e.matcher }, h)));
test("no static permission row names the RESET_FROM sentinel", () => {
  const perms = settings().permissions || {};
  for (const list of ["ask", "allow", "deny"]) {
    const rows = (perms[list] || []).filter((r) => r.includes("WORKFLOW_RESET_FROM"));
    assert.deepStrictEqual(rows, [], `permissions.${list}`);
  }
});
test("PreToolUse runs gate-reset-from-sentinel.js for Bash, runInTerminal and runCommands", () => {
  const rows = hookRows("PreToolUse").filter((h) => String(h.command).includes("hooks/gate-reset-from-sentinel.js"));
  assert.strictEqual(rows.length, 1, JSON.stringify(rows));
  assert.strictEqual(rows[0].matcher, "Bash|runInTerminal|runCommands");
  assert.strictEqual(rows[0].command, 'node "$AGENTS_MAIN_ROOT/hooks/gate-reset-from-sentinel.js"');
  assert.strictEqual(rows[0].timeout, 15);
});
test("PostToolUse still records the reset through workflow-mark.js", () => {
  const rows = hookRows("PostToolUse").filter((h) => String(h.command).includes("hooks/workflow-mark.js"));
  assert.ok(rows.some((h) => h.matcher === "Bash|runInTerminal|runCommands"), JSON.stringify(rows));
  const src = fs.readFileSync(path.join(F.ROOT, "hooks", "workflow-mark.js"), "utf8");
  assert.match(src, /require\(["']\.\/workflow-mark\/reset-handler["']\)/);
});
caseEnd();

// review_security F1 (HIGH): RESET_FROM_RE_DQ alone lets a body that closes the quote, expands or
// spans lines through to an allow. Every row runs on a session with no reentry and flags off, so the
// same command with a clean body would allow (control rows below).
caseBegin("unsafe-sentinel-body-asks", "hooks/gate-reset-from-sentinel.js");
const unsafeBodyCases = [
  { name: "command substitution", input: bash(bodyCmd("$(touch pwned)")) },
  { name: "backtick substitution", input: bash(bodyCmd("`touch pwned`")) },
  { name: "variable expansion", input: bash(bodyCmd("$HOME")) },
  { name: "quote closed and chained", input: bash('echo "<<WORKFLOW_RESET_FROM_write_code: a"; touch x; echo "b>>"') },
  { name: "LF splits into commands", input: bash(bodyCmd("a\ntouch x\nb")) },
  { name: "CR alone in the body", input: bash(bodyCmd("a\rtouch x")) },
  { name: "backslash in the body", input: bash(bodyCmd("a\\ b")) },
  { name: "runInTerminal command substitution", input: terminal(bodyCmd("$(touch pwned)")) },
  { name: "runCommands command substitution", input: commands(bodyCmd("$(touch pwned)")) },
];
for (const { name, input } of unsafeBodyCases) {
  test(`unsafe body asks with no reentry recorded: ${name}`, () => {
    const got = runHook(session([], "unsafe"), input);
    assert.notStrictEqual(got.decision, "allow", `${name}: an unsafe body must never be allowed (${got.reason})`);
    expectDecision(got, "ask", name);
  });
}
const safeBodyCases = [
  { name: "plain ascii", body: "fixture reset" },
  { name: "japanese with colon, parentheses and comma", body: "\u{518D}\u{5B9F}\u{884C}: \u{30C6}\u{30B9}\u{30C8}\u{5931}\u{6557} (2\u{56DE}\u{76EE}, review)" },
];
for (const { name, body } of safeBodyCases) {
  test(`control: a clean body still allows: ${name}`, () => {
    expectDecision(runHook(session([], "safe"), bash(bodyCmd(body))), "allow", name);
  });
}
caseEnd();

// review_security F2 (MEDIUM) through the hook: TAB and other control characters are not in the F1
// unsafe set, so they reach the judge; the reentry-limit ask text shows them as spaces and keeps this
// reset on one line.
const CTRL_REASON = "tab\there bell\x07here";
caseBegin("control-characters-in-ask-text", "hooks/gate-reset-from-sentinel.js");
test("askReason path (reentry-limit): control characters become spaces", () => {
  const got = runHook(session(["write_code", "write_code"], "ctrl"), bash(bodyCmd(CTRL_REASON)));
  expectDecision(got, "ask", "third reset");
  assert.match(got.reason, /reentry-limit/);
  assert.ok(!/[\x00-\x09\x0b-\x1f\x7f]/.test(got.reason), `control character left in ${JSON.stringify(got.reason)}`);
  const line = got.reason.split("\n").find((l) => l.includes("RESET_FROM_write_code"));
  assert.ok(line && /tab\s+here/.test(line) && /bell\s+here/.test(line), `this reset on one line: ${JSON.stringify(got.reason)}`);
});
caseEnd();
