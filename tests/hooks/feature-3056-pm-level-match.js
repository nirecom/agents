"use strict";
// tests/hooks/feature-3056-pm-level-match.js
// Tests: hooks/lib/session-name.js, bin/peer-msg.d/remarks.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level, session-name, peer-msg, issue-3056
// lang-check: ignore -- the Japanese reply bodies are the input under test.
// #3056 T8: every reader of the PM head accepts "[PML2] " as well as "[PM] ": PM_NAME_PREFIX_RE (PPC-2 presence),
// the exported PM_HEAD_SOURCE that remarks.js builds its signature regex from, and composeSessionName's level head,
// which stays through the cut. Assumed contract: PM_HEAD_SOURCE is a RegExp source string matching exactly "[PM]"
// or "[PML2]"; composeSessionName({..., level}) heads "[PML2]" for pml2 and "[PM]" for pml1 or any other value.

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

caseBegin("pm-head-prefix-re", "hooks/lib/session-name.js");
for (const [label, s, want] of [
  ["[PML2] + space", "[PML2] PM-infra: #1 T sid-1a2b3c4d", true],
  ["[PM] + space (unchanged)", "[PM] PM-infra: #1 T sid-1a2b3c4d", true],
  ["[PML3] is no level", "[PML3] PM-infra: #1 T", false],
  ["lower-case [pml2]", "[pml2] PM-infra: #1 T", false],
  ["no space after [PML2]", "[PML2]PM-infra: #1 T", false],
]) {
  test(`T8 PM_NAME_PREFIX_RE ${label}`, () => assert.strictEqual(SN().PM_NAME_PREFIX_RE.test(s), want));
}
test("T8 PM_HEAD_SOURCE is exported and matches exactly [PM] and [PML2]", () => {
  const src = SN().PM_HEAD_SOURCE;
  assert.strictEqual(typeof src, "string", `PM_HEAD_SOURCE: ${src}`);
  const re = new RegExp(`^(?:${src})$`);
  for (const [s, want] of [["[PM]", true], ["[PML2]", true], ["[PML1]", false], ["[pm]", false], ["PM", false]]) {
    assert.strictEqual(re.test(s), want, s);
  }
});
test("T8 PPC-2: a [PML2] session name passes both the prefix and the sid suffix regexes", () => {
  const name = `[PML2] PM-alpha: #4101 Fixture title${SFX}`;
  assert.ok(SN().PM_NAME_PREFIX_RE.test(name), name);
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
