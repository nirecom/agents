"use strict";
// Tests: bin/peer-msg.d/common.js, bin/peer-msg.d/timer.js, bin/peer-msg
// Tags: TL1, TL2, scope:issue-specific, issue-3171, peer-msg, cross-session, timer, pm-session
// #3171: the shared parts of the bin/peer-msg verbs (bin/peer-msg.d/common.js) called in process, and the
// timer verb, both through the CLI and in process under node:test mocked timers (the 86400 s bound).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after, mock } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./feature-2668-find-peer/fixtures");

const restore = isolate();
const tmp = F.tmpRoot();
const P = F.makeFixtures(tmp);
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const C = F.load("bin/peer-msg.d/common.js");
const T = F.load("bin/peer-msg.d/timer.js");
const MSG = "a0a03171-3171-4171-8171-a0a031710000";
const brief = (r) => `exit=${r.code}\n${r.out}${r.err}`;

// capture(fn) -> {ret, out, err}: fn runs with process.stdout / stderr writes collected, then restored.
function capture(fn) {
  const o = process.stdout.write;
  const e = process.stderr.write;
  let out = "";
  let err = "";
  process.stdout.write = (s) => { out += String(s); return true; };
  process.stderr.write = (s) => { err += String(s); return true; };
  try { const ret = fn(); return { ret, o: out, err }; } finally { process.stdout.write = o; process.stderr.write = e; }
}
// withSid(value, fn) -> fn() with CLAUDE_CODE_SESSION_ID set to value (undefined: removed), then put back.
function withSid(value, fn) {
  const saved = process.env.CLAUDE_CODE_SESSION_ID;
  if (value === undefined) delete process.env.CLAUDE_CODE_SESSION_ID; else process.env.CLAUDE_CODE_SESSION_ID = value;
  try { return fn(); } finally { if (saved === undefined) delete process.env.CLAUDE_CODE_SESSION_ID; else process.env.CLAUDE_CODE_SESSION_ID = saved; }
}

caseBegin("common flags parses flag pairs and names the first usage error", "bin/peer-msg.d/common.js");
const ALLOWED = ["--a", "--b"];
for (const [label, argv, want] of [
  ["two pairs", ["--a", "1", "--b", "2"], { "--a": "1", "--b": "2" }],
  ["an empty argv", [], {}],
  ["a value that looks like a flag", ["--a", "--b"], { "--a": "--b" }],
  ["an empty value", ["--a", ""], { "--a": "" }],
  ["a repeated flag (the last value wins)", ["--a", "1", "--a", "2"], { "--a": "2" }],
  ["an unknown argument", ["--a", "1", "--c", "3"], "unknown argument: --c"],
  ["a positional argument", ["x"], "unknown argument: x"],
  ["a flag without a value", ["--a", "1", "--b"], "--b needs a value"],
]) {
  test(`flags: ${label}`, () => assert.deepStrictEqual(C.flags(argv, ALLOWED), want));
}
caseEnd();

caseBegin("common usage and refuse print the stdout lines, the stderr message and the exit code", "bin/peer-msg.d/common.js");
test("usage: stdout REASON=usage, stderr peer-msg: <message>, returns 2", () => {
  const c = capture(() => C.usage("bad flag"));
  assert.deepStrictEqual([c.ret, c.o, c.err], [2, "REASON=usage\n", "peer-msg: bad flag\n"]);
});
for (const [label, code, want] of [["no code", undefined, 1], ["code 3", 3, 3], ["code 0", 0, 0]]) {
  test(`refuse with ${label} -> returns ${want}, every line on stdout, the message on stderr`, () => {
    const c = capture(() => C.refuse(["DECISION=ask", "REASON=x"], "refused", code));
    assert.deepStrictEqual([c.ret, c.o, c.err], [want, "DECISION=ask\nREASON=x\n", "peer-msg: refused\n"]);
  });
}
caseEnd();

caseBegin("common selfSid gives the own session id or null", "bin/peer-msg.d/common.js");
for (const [label, value, want] of [
  ["a UUID", MSG, MSG],
  ["an id with surrounding spaces (trimmed)", ` ${MSG} `, MSG],
  ["no session variable", undefined, null],
  ["an empty value", "", null],
  ["a value with a slash", "a/b", null],
  ["a value with a space inside", "a b", null],
  ["a value with a dot", "../x", null],
]) {
  test(`selfSid: ${label} -> ${want}`, () => assert.strictEqual(withSid(value, () => C.selfSid()), want));
}
caseEnd();

caseBegin("common readText reads a file or gives null", "bin/peer-msg.d/common.js");
test("readText: an existing file -> its text, unchanged", () => {
  const p = P.writeFile("text.txt", "a\r\nb\n");
  assert.strictEqual(C.readText(p), "a\r\nb\n");
});
test("readText: an empty file -> the empty string, not null", () => assert.strictEqual(C.readText(P.writeFile("empty.txt", "")), ""));
test("readText: a missing file -> null", () => assert.strictEqual(C.readText(path.join(tmp, "no-such.txt")), null));
test("readText: a directory -> null", () => assert.strictEqual(C.readText(tmp), null));
test("readText: a /c/... POSIX drive path is read on win32", { skip: process.platform !== "win32" }, () => {
  const p = P.writeFile("posix.txt", "posix\n");
  const posix = p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_m, d) => `/${d.toLowerCase()}`);
  assert.ok(posix.startsWith("/"), posix);
  assert.strictEqual(C.readText(posix), "posix\n");
});
caseEnd();

caseBegin("common kvOf reads the KEY=value lines", "bin/peer-msg.d/common.js");
for (const [label, text, want] of [
  ["two lines", "A=1\nB=2\n", { A: "1", B: "2" }],
  ["a repeated key (the first value wins)", "A=1\nA=2\n", { A: "1" }],
  ["CRLF line ends (the trailing CR is stripped)", "A=1\r\nB=2\r\n", { A: "1", B: "2" }],
  ["an = inside the value (kept)", "CMD=node x --k=v\n", { CMD: "node x --k=v" }],
  ["an empty value", "A=\n", { A: "" }],
  ["a line without = and a line starting with =", "prose line\n=orphan\nA=1\n", { A: "1" }],
  ["an empty input", "", {}],
]) {
  test(`kvOf: ${label}`, () => assert.deepStrictEqual(C.kvOf(text), want));
}
caseEnd();

caseBegin("common headingOf maps the two review timings to their duty heading", "bin/peer-msg.d/common.js");
const H3 = fs.readFileSync(path.join(F.ROOT, "skills", "_shared", "pm-supervisor-duties.md"), "utf8").split(/\r?\n/).filter((l) => l.startsWith("### ")).map((l) => l.slice(4));
for (const [timing, want] of [["before-plan-confirm", "Before plan confirmation sentinel"], ["before-user-verification", "Before user verification"]]) {
  test(`headingOf: ${timing} -> the H3 ${want} of pm-supervisor-duties.md`, () => {
    assert.ok(H3.includes(want), `the duties md has no H3 ${want}: ${H3.join(" | ")}`);
    assert.strictEqual(C.headingOf(timing), want);
  });
}
for (const [label, timing] of [["another contract timing", "issue-start"], ["session-start", "session-start"], ["an unknown string", "before-merge"], ["undefined", undefined]]) {
  test(`headingOf: ${label} -> null`, () => assert.strictEqual(C.headingOf(timing), null));
}
caseEnd();

caseBegin("common MSG_ID_RE and SID_RE accept and reject at the boundary", "bin/peer-msg.d/common.js");
for (const [v, ok] of [
  [MSG, true], ["00000000-0000-0000-0000-000000000000", true],
  [MSG.toUpperCase(), false], [MSG.slice(0, 35), false], [`${MSG}0`, false], [`{${MSG}}`, false],
  [`${MSG}\n`, false], [MSG.replace(/-/g, ""), false], ["a0a03171", false], ["", false], [MSG.replace("a", "g"), false],
]) {
  test(`MSG_ID_RE ${ok ? "accepts" : "rejects"} ${JSON.stringify(v)}`, () => assert.strictEqual(C.MSG_ID_RE.test(v), ok));
}
for (const [v, ok] of [
  ["a", true], ["A-b_9", true], [MSG, true],
  ["", false], ["a b", false], ["a/b", false], ["a.b", false], ["a\n", false], ["a;b", false], ["a$b", false],
]) {
  test(`SID_RE ${ok ? "accepts" : "rejects"} ${JSON.stringify(v)}`, () => assert.strictEqual(C.SID_RE.test(v), ok));
}
caseEnd();

caseBegin("timer through the CLI waits, then names the msg-id", "bin/peer-msg.d/timer.js");
const EXPIRED = (s) => `PEER_MSG_TIMER_EXPIRED msg-id=${MSG} seconds=${s}`;
const timerCli = (args) => P.runBin("bin/peer-msg", ["timer", ...args], { timeout: 30000 });
test("timer --seconds 1: exit 0, exactly the expiry line, not before 1 s", () => {
  const t0 = Date.now();
  const r = timerCli(["--msg-id", MSG, "--seconds", "1"]);
  const ms = Date.now() - t0;
  assert.strictEqual(r.code, 0, brief(r));
  assert.deepStrictEqual(r.out.split(/\r?\n/).filter((l) => l !== ""), [EXPIRED(1)], brief(r));
  assert.ok(ms >= 950, `returned after ${ms} ms`);
});
for (const [label, args] of [
  ["an uppercase --msg-id", ["--msg-id", MSG.toUpperCase(), "--seconds", "1"]],
  ["a short --msg-id", ["--msg-id", "a0a03171", "--seconds", "1"]],
  ["no --msg-id", ["--seconds", "1"]],
  ["no --seconds", ["--msg-id", MSG]],
  ...["", "0", "-1", "1.5", "abc", "01", "86401"].map((s) => [`--seconds ${JSON.stringify(s)}`, ["--msg-id", MSG, "--seconds", s]]),
  ["an unknown flag", ["--msg-id", MSG, "--seconds", "1", "--repeat", "2"]],
  ["a flag without a value", ["--msg-id", MSG, "--seconds"]],
]) {
  test(`timer with ${label} -> 2, REASON=usage, no expiry line`, () => {
    const r = timerCli(args);
    assert.strictEqual(r.code, 2, brief(r));
    assert.strictEqual(r.kv.REASON, "usage", brief(r));
    assert.ok(!r.out.includes("PEER_MSG_TIMER_EXPIRED"), brief(r));
  });
}
caseEnd();

caseBegin("timer in process under mocked timers: the line comes only when the wait elapses", "bin/peer-msg.d/timer.js");
for (const s of [1, 86400]) {
  test(`timer --seconds ${s}: nothing before ${s} s, the expiry line at ${s} s, once`, () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const start = capture(() => T.timer(["--msg-id", MSG, "--seconds", String(s)]));
      assert.deepStrictEqual([start.ret, start.o, start.err], [0, "", ""]);
      assert.strictEqual(capture(() => mock.timers.tick(s * 1000 - 1)).o, "");
      assert.strictEqual(capture(() => mock.timers.tick(1)).o, `${EXPIRED(s)}\n`);
      assert.strictEqual(capture(() => mock.timers.tick(s * 1000)).o, "");
    } finally { mock.timers.reset(); }
  });
}
test("timer --seconds 86401 in process -> 2 and no timer is set", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const c = capture(() => T.timer(["--msg-id", MSG, "--seconds", "86401"]));
    assert.deepStrictEqual([c.ret, c.o], [2, "REASON=usage\n"]);
    assert.strictEqual(capture(() => mock.timers.tick(86402 * 1000)).o, "");
  } finally { mock.timers.reset(); }
});
caseEnd();
