#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/verbatim-display/match.js, hooks/lib/verbatim-display/registry.js, hooks/lib/verbatim-display/query.js, bin/verbatim-display
// Tags: TL2, hooks, verbatim-display, transcript, final-report, table-driven, scope:issue-specific, pwsh-not-required
// #3382: a registered body counts as shown only when the main conversation printed it as it is, after the
// registration; a registration that cannot be read never turns into "shown" or "unshown".
// TL3 gap (what this test does NOT catch):
// - how a live Claude Code splits one message into transcript entries
// Closest-to-action mitigation: the CLI runs as a child process on real registration and transcript files.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const { test, after } = require("node:test");
const V = require("../lib/verbatim-display-fixture");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const BODY = "## Final Report\n\n- alpha\n- beta\n\nLast line.";
const HALF = BODY.indexOf("- beta");
const [HEAD, TAIL] = [BODY.slice(0, HALF), BODY.slice(HALF)];
const text = (t) => ({ type: "text", text: t });
const bash = () => ({ type: "tool_use", id: `toolu_${crypto.randomUUID()}`, name: "Bash", input: { command: "ls" } });

function expectStatus(sid, kind, want, label) {
  const s = V.status(sid, kind);
  assert.strictEqual(s.status, want, `${label}: ${s.out} ${s.err}`);
  return s;
}
function matchTable(rows, want) {
  for (const [name, print] of rows) {
    const sid = V.newSession("match");
    V.placeEntry(sid, V.REPORT, BODY);
    print(sid);
    expectStatus(sid, V.REPORT, want, name);
    const { shown_at: at } = V.readRegistry(sid, V.REPORT).entries.at(-1);
    assert.strictEqual(Boolean(at), want === "shown", `${name}: shown_at is ${at}`);
  }
}

caseBegin("display-match-same", "hooks/lib/verbatim-display/match.js");
test("line endings, trailing spaces, surrounding text and adjacent text items of one message still match", () => {
  matchTable([
    ["exact", (sid) => V.say(sid, BODY)],
    ["CRLF", (sid) => V.say(sid, BODY.replace(/\n/g, "\r\n"))],
    ["trailing spaces", (sid) => V.say(sid, BODY.replace(/\n/g, "  \n"))],
    ["two items in one entry", (sid) => V.assistant(sid, [text(HEAD), text(TAIL)])],
    ["two entries of one message", (sid) => { V.assistant(sid, [text(HEAD)], { id: "m1" }); V.assistant(sid, [text(TAIL)], { id: "m1" }); }],
    ["a tool call after the body", (sid) => { V.say(sid, BODY); V.call(sid, "ls"); }],
  ], "shown");
});
caseEnd();

caseBegin("display-match-different", "hooks/lib/verbatim-display/match.js");
test("an insertion, a split by a tool call, and text from anywhere else do not match", () => {
  matchTable([
    ["a line inserted", (sid) => V.say(sid, `${HEAD}A comment.\n${TAIL}`)],
    ["a line left out", (sid) => V.say(sid, BODY.replace("- alpha\n", ""))],
    ["a tool call between the halves", (sid) => V.assistant(sid, [text(HEAD), bash(), text(TAIL)])],
    ["a tool call between two entries of one message", (sid) => {
      V.assistant(sid, [text(HEAD)], { id: "m2" });
      V.assistant(sid, [bash()], { id: "m2" });
      V.assistant(sid, [text(TAIL)], { id: "m2" });
    }],
    ["the halves in two messages", (sid) => { V.say(sid, HEAD); V.say(sid, TAIL); }],
    ["a subagent message", (sid) => V.say(sid, BODY, { isSidechain: true })],
    ["thinking", (sid) => V.assistant(sid, [{ type: "thinking", thinking: BODY }])],
    ["a user message", (sid) => V.user(sid, BODY)],
  ], "unshown");
});
test("the same text printed before the registration does not match", () => {
  const sid = V.newSession("before");
  V.say(sid, BODY);
  V.placeEntry(sid, V.REPORT, BODY);
  const s = expectStatus(sid, V.REPORT, "unshown", "before the registration");
  assert.strictEqual(s.rc, 3, "exit 3");
  assert.strictEqual(s.body, BODY, "the body follows ---");
});
caseEnd();

caseBegin("display-register-again", "hooks/lib/verbatim-display/registry.js");
test("a later registration of a kind keeps the shown entry and replaces the unshown one", () => {
  const sid = V.newSession("again");
  V.nextCycle(sid);
  V.placeShown(sid, V.REPORT, "an old shown text");
  const reg = V.readRegistry(sid, V.REPORT);
  const old = "2026-01-01T00:00:00.000Z";
  reg.entries[0].registered_at = old;
  reg.entries.push({ id: "f".repeat(16), body: "an old unshown text", registered_at: old, shown_at: null });
  V.writeRegistry(sid, V.REPORT, reg);
  const body = V.register(sid);
  const { entries } = V.readRegistry(sid, V.REPORT);
  assert.deepStrictEqual(entries.map((e) => e.body.replace(/\n+$/, "")), ["an old shown text", body], "entries");
  assert.ok(entries[0].shown_at, "the shown entry keeps shown_at");
  assert.strictEqual(entries[1].shown_at, null, "the new entry is unshown");
  expectStatus(sid, V.REPORT, "unshown", "the newest entry decides");
});
caseEnd();

caseBegin("display-any-kind-any-session", "bin/verbatim-display");
test("another kind and a session without a workflow work the same", () => {
  const started = V.newSession("kind");
  const bare = crypto.randomUUID();
  V.user(bare, "Show me the notice.");
  for (const [name, sid] of [["workflow session", started], ["no workflow", bare]]) {
    const kind = "test-notice";
    assert.strictEqual(expectStatus(sid, kind, "none", `${name}: nothing registered`).rc, 3, `${name}: none exits 3`);
    V.placeEntry(sid, kind, "A notice.\n- one");
    expectStatus(sid, kind, "unshown", `${name}: registered`);
    V.say(sid, "A notice.\n- one");
    assert.strictEqual(expectStatus(sid, kind, "shown", `${name}: printed`).rc, 0, `${name}: shown exits 0`);
  }
});
caseEnd();

const BROKEN = {
  "broken JSON": (sid) => V.writeRegistry(sid, V.REPORT, "{ not json"),
  "entries is not a list": (sid) => V.writeRegistry(sid, V.REPORT, { draft: null, entries: "x" }),
  "an entry without a body": (sid) => V.writeRegistry(sid, V.REPORT, { draft: null, entries: [{ id: "a" }] }),
  "a JSON list": (sid) => V.writeRegistry(sid, V.REPORT, []),
  "a directory in its place": (sid) => fs.mkdirSync(V.registryPath(sid, V.REPORT)),
};

caseBegin("display-query-unreadable", "hooks/lib/verbatim-display/query.js");
test("a registration that cannot be read is unreadable, has no body, and leaves the other kind alone", () => {
  for (const [name, breakIt] of Object.entries(BROKEN)) {
    const sid = V.newSession("broken");
    V.placeEntry(sid, V.FINDINGS, "[EM Supervisor] one finding");
    breakIt(sid);
    const s = expectStatus(sid, V.REPORT, "unreadable", name);
    assert.strictEqual(s.rc, 0, `${name}: exit 0`);
    assert.strictEqual(s.body, null, `${name}: no body`);
    expectStatus(sid, V.FINDINGS, "unshown", `${name}: the other kind, before it is printed`);
    V.say(sid, "[EM Supervisor] one finding");
    expectStatus(sid, V.FINDINGS, "shown", `${name}: the other kind, after it is printed`);
  }
});
caseEnd();

caseBegin("display-query-undecidable", "hooks/lib/verbatim-display/query.js");
test("a readable registration without a readable transcript is undecidable and carries the body", () => {
  const sid = V.newSession("undecidable");
  V.placeEntry(sid, V.REPORT, BODY);
  fs.rmSync(V.transcriptPath(sid));
  const s = expectStatus(sid, V.REPORT, "undecidable", "no transcript");
  assert.strictEqual(s.rc, 0, "exit 0");
  assert.strictEqual(s.body, BODY, "the body follows ---");
  assert.strictEqual(V.readRegistry(sid, V.REPORT).entries[0].shown_at, null, "nothing recorded");
});
caseEnd();
