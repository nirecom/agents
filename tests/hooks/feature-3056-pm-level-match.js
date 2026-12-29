"use strict";
// tests/hooks/feature-3056-pm-level-match.js
// Tests: hooks/lib/session-name.js, bin/peer-msg.d/remarks.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level, session-name, peer-msg, issue-3056, issue-3326
// lang-check: ignore -- the Japanese reply bodies are the input under test.
// #3056 T8: every reader of the PM head accepts "[PML2] " as well as "[PM] ": parseHead (display only; it replaced
// PM_NAME_PREFIX_RE in S3 of p3, and also reads the retired and obsolete forms),
// the exported HEAD_DISPLAY_SOURCE that remarks.js builds its signature regex from (S3), and composeSessionName's level
// head, which stays through the cut. Assumed contract: HEAD_DISPLAY_SOURCE is a RegExp source string matching exactly
// one head — "[PM]", "[PML2]", "[PM-retired]", "[PML2-retired]", "[PM]-obsolete" or "[PML2]-obsolete";
// composeSessionName({..., level}) heads "[PML2]" for pml2 and "[PM]" for pml1 or any other value.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const X = require("../bin/feature-3171-peer-msg-ack/fixtures");

const restore = isolate();
const tmp = X.tmpRoot();
const H = X.make(tmp);
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const SN = () => X.load("hooks/lib/session-name.js");
const SID = X.uuid("3056abcd");
const SFX = ` sid-${SID.slice(0, 8)}`;

// S3 (#3056 p3): PM_NAME_PREFIX_RE is gone (PPC-2 presence reads `bin/pm-state role`, not a name); the display-only
// reader of a head is parseHead, which gives the level of an active head and null for anything that is no head.
caseBegin("pm-head-prefix-re", "hooks/lib/session-name.js");
const active = (level) => ({ level, state: "active" });
for (const [label, s, want] of [
  ["[PML2] + space", "[PML2] PM-infra: #1 T sid-1a2b3c4d", active("pml2")],
  ["[PM] + space (unchanged)", "[PM] PM-infra: #1 T sid-1a2b3c4d", active("pml1")],
  ["[PML3] is no level", "[PML3] PM-infra: #1 T", null],
  ["lower-case [pml2]", "[pml2] PM-infra: #1 T", null],
  ["no space after [PML2]", "[PML2]PM-infra: #1 T", null],
]) {
  test(`T8 parseHead ${label}`, () => {
    assert.strictEqual(typeof SN().parseHead, "function", "parseHead is not exported");
    const got = SN().parseHead(s);
    assert.deepStrictEqual(got === null ? null : Object.assign({}, got), want);
  });
}
test("T8 PM_NAME_PREFIX_RE is no longer exported (S3)", () => assert.strictEqual(SN().PM_NAME_PREFIX_RE, undefined));
for (const [label, s, want] of [
  ["[PM-retired]", "[PM-retired] PM-infra: #1 T sid-1a2b3c4d", { level: "pml1", state: "retired" }],
  ["[PML2-retired]", "[PML2-retired] PM-infra: #1 T sid-1a2b3c4d", { level: "pml2", state: "retired" }],
  ["[PM]-obsolete", "[PM]-obsolete PM-infra: #1 T", { level: "pml1", state: "obsolete" }],
  ["[PML2]-obsolete", "[PML2]-obsolete PM-infra: #1 T", { level: "pml2", state: "obsolete" }],
]) {
  test(`T8 parseHead ${label}`, () => {
    assert.strictEqual(typeof SN().parseHead, "function", "parseHead is not exported");
    const got = SN().parseHead(s);
    assert.deepStrictEqual(got === null ? null : Object.assign({}, got), want);
  });
}
// S3: HEAD_DISPLAY_SOURCE is the display source of every head form (active, retired, obsolete); whether PM_HEAD_SOURCE
// stays exported is not fixed by the detail plan, so nothing here assumes it is gone.
test("T8 HEAD_DISPLAY_SOURCE is exported and matches exactly the active, retired and obsolete heads", () => {
  const src = SN().HEAD_DISPLAY_SOURCE;
  assert.strictEqual(typeof src, "string", `HEAD_DISPLAY_SOURCE: ${src}`);
  const re = new RegExp(`^(?:${src})$`);
  for (const [s, want] of [
    ["[PM]", true], ["[PML2]", true], ["[PM-retired]", true], ["[PML2-retired]", true], ["[PM]-obsolete", true], ["[PML2]-obsolete", true],
    ["[PML1]", false], ["[pm]", false], ["PM", false], ["[PML3-retired]", false], ["[PM-obsolete]", false],
  ]) {
    assert.strictEqual(re.test(s), want, s);
  }
});
test("T8 a [PML2] session name parses as an active pml2 head and keeps the sid suffix", () => {
  const name = `[PML2] PM-alpha: #4101 Fixture title${SFX}`;
  assert.strictEqual(typeof SN().parseHead, "function", "parseHead is not exported");
  assert.deepStrictEqual(Object.assign({}, SN().parseHead(name)), active("pml2"), name);
  const m = name.match(SN().SESSION_NAME_SUFFIX_RE);
  assert.strictEqual(m ? m[1] : null, SID.slice(0, 8));
});
caseEnd();

caseBegin("pm-head-compose", "hooks/lib/session-name.js");
const refs = (n) => Array.from({ length: n }, (_, i) => ({ number: 4000 + i }));
test("T8 composeSessionName level pml2 heads [PML2] and keeps it through the cut", () => {
  const name = SN().composeSessionName({ kind: "pm", level: "pml2", name: "PM-alpha", refs: refs(60), title: "x".repeat(300), sessionId: SID });
  assert.ok(name.startsWith("[PML2] PM-alpha:"), name);
  assert.ok(name.endsWith(SFX), name);
  assert.ok(name.length <= SN().NAME_MAX, String(name.length));
});
for (const [label, level] of [["pml1", "pml1"], ["no level", undefined], ["an unknown level", "pml9"]]) {
  test(`T8 composeSessionName ${label} heads [PM]`, () => {
    const name = SN().composeSessionName({ kind: "pm", level, name: "PM-alpha", refs: refs(1), title: "T", sessionId: SID });
    assert.ok(name.startsWith("[PM] PM-alpha:"), name);
  });
}
caseEnd();

caseBegin("pm-head-remarks-signature", "bin/peer-msg.d/remarks.js");
const ACK = `[peer-ack v1] ack-of=${X.IDS.MSG} session=${X.IDS.PM}`;
const body = (r) => r.out.replace(/\r/g, "").split("\n").filter((l) => l.trim() !== "");
test("T8 remarks strips a [PML2] signature like a [PM] one", () => {
  for (const head of ["[PM]", "[PML2]"]) {
    const sig = `待ってください。 — ${head} PM-alpha: ${X.REPO}#4101 sid-${X.IDS.PM.slice(0, 8)} [42d2bd]`;
    const r = H.remarks(H.ackFile(`${sig}\n${ACK}\n`));
    assert.strictEqual(r.code, 0, X.brief(r));
    assert.deepStrictEqual(body(r), ["待ってください。"], `${head}: ${X.brief(r)}`);
  }
});
test("T8 remarks drops a bare [PML2] tag like a bare [PM] tag", () => {
  const r = H.remarks(H.ackFile(`${ACK}\n[PML2] 条件: test を足す\n`));
  assert.strictEqual(r.code, 0, X.brief(r));
  assert.deepStrictEqual(body(r), ["条件: test を足す"], X.brief(r));
});
caseEnd();

caseBegin("session-name-one-line-fit", "hooks/lib/session-name.js");
// #3326: oneLine(raw) cleans without a cut; fitName(name) cuts only the body, a trailing sid of any session stays.
const fn = (name) => { const f = SN()[name]; assert.strictEqual(typeof f, "function", `${name} is not exported`); return f; };
for (const [label, raw, want] of [
  ["control characters become spaces", "a\u0000b\u0007c\u001bd\u007fe", "a b c d e"],
  ["runs of white space collapse", "a \r\n\t  b\n\nc", "a b c"],
  ["a clean name is unchanged", `#1 T${SFX}`, `#1 T${SFX}`],
  ["no cut above NAME_MAX", `${"x".repeat(500)}${SFX}`, `${"x".repeat(500)}${SFX}`],
]) test(`oneLine: ${label}`, () => assert.strictEqual(fn("oneLine")(raw), want));
for (const [label, sfx] of [["this session's sid", SFX], ["another session's sid", " sid-0badc0de"], ["no sid", ""]]) {
  test(`fitName: ${label} — cut to NAME_MAX, suffix kept, idempotent`, () => {
    const { NAME_MAX } = SN();
    const out = fn("fitName")(`[PM-retired] ${"m".repeat(400)}${sfx}`);
    assert.ok(out.length <= NAME_MAX && out.length > NAME_MAX - 10, `${out.length} characters`);
    assert.ok(out.startsWith("[PM-retired] mmm") && out.endsWith(sfx), out);
    assert.strictEqual(fn("fitName")(out), out);
  });
  test(`fitName: ${label} — a name of NAME_MAX or less is unchanged`, () => {
    const full = "m".repeat(SN().NAME_MAX - sfx.length) + sfx;
    for (const name of [`#1 T${sfx}`, full]) assert.strictEqual(fn("fitName")(name), name);
  });
}
caseEnd();
