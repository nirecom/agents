#!/usr/bin/env node
"use strict";
// Tests: hooks/stop-verbatim-display-guard.js, hooks/lib/verbatim-display/query.js, hooks/lib/verbatim-display/findings-state.js, hooks/lib/verbatim-display/owed.js, hooks/lib/supervisor-state-writer/lock.js
// Tags: TL2, hooks, stop-hook, verbatim-display, session-close, supervisor-findings, scope:issue-specific, pwsh-not-required, issue-2944, pm-dashboard
// #3382: once a body is shown, the display Stop hook asks once per registration to resume the close, and records
// the time the supervisor findings were shown.
// TL3 gap (what this test does NOT catch):
// - the model resuming /session-close after the live block
// Closest-to-action mitigation: the hook runs as a child process on a Stop payload and a transcript file.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const V = require("../lib/verbatim-display-fixture");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
after(() => restore());

const RESUME = /\[stop-block:display-resume:[^\]]+\]/;
const BODY = "## Final Report\n- shown";
const NOTE = "[EM Supervisor] 1 finding(s), highest severity: warning.\n- a";
function shown(tag, kind, body, opts) {
  const sid = V.newSession(tag, opts);
  V.addFindings(sid);
  V.placeEntry(sid, kind, body);
  V.say(sid, body);
  return sid;
}
const assertNoBlock = (r, label) => {
  assert.strictEqual(r.rc, 0, `${label}: rc 0: ${r.err}`);
  assert.strictEqual(r.block, false, `${label}: no block: ${r.reason}`);
};

caseBegin("resume-once-per-registration", "hooks/stop-verbatim-display-guard.js");
test("a body that became shown asks once to resume /session-close, and a new registration asks again", () => {
  for (const [kind, body] of [[V.REPORT, BODY], [V.FINDINGS, NOTE]]) {
    const sid = shown(`once-${kind}`, kind, body);
    const first = V.stop(sid, V.DISPLAY, { active: true });
    assert.strictEqual(first.block, true, `${kind}: resume block: ${first.out} ${first.err}`);
    assert.match(first.reason, /\/session-close/, `${kind}: names /session-close`);
    assert.match(first.reason, RESUME, `${kind}: carries the resume mark`);
    V.assertTwoExits(first.reason, `${kind}: resume block`);
    V.feedback(sid, first.reason);
    V.say(sid, "Resuming.");
    assertNoBlock(V.stop(sid, V.DISPLAY, { active: true }), `${kind}: same turn`);
    V.user(sid, "Go on.");
    V.say(sid, "Going on.");
    assertNoBlock(V.stop(sid, V.DISPLAY), `${kind}: a later turn`);
    const id = V.placeEntry(sid, kind, `${body}\n- again`);
    V.say(sid, `${body}\n- again`);
    const again = V.stop(sid, V.DISPLAY);
    assert.strictEqual(again.block, true, `${kind}: the new registration is resumed`);
    assert.ok(again.reason.includes(`[stop-block:display-resume:${id}]`), `${kind}: the mark names the new registration: ${again.reason}`);
  }
});
caseEnd();

caseBegin("resume-follows-the-two-marks", "hooks/stop-verbatim-display-guard.js");
test("no resume once both marks are set; with only pre_final_report_gate set it is still asked for", () => {
  assertNoBlock(V.stop(shown("closed", V.REPORT, BODY, { from: null }), V.DISPLAY), "both marks complete");
  const half = V.stop(shown("half", V.REPORT, BODY, { from: V.FINAL }), V.DISPLAY);
  assert.strictEqual(half.block, true, `only the gate is complete: ${half.out}`);
  assert.match(half.reason, RESUME);
});
caseEnd();

caseBegin("resume-only-for-listed-kinds", "hooks/stop-verbatim-display-guard.js");
test("a kind outside the resume table is shown and then left alone", () => {
  assertNoBlock(V.stop(shown("other", "test-notice", "A notice."), V.DISPLAY), "unlisted kind");
});
caseEnd();

caseBegin("findings-shown-after-the-marks", "hooks/stop-verbatim-display-guard.js");
test("findings shown after both marks are recorded as surfaced without a block", () => {
  const sid = shown("late", V.FINDINGS, NOTE, { from: null });
  assert.strictEqual(V.surfacedAt(sid), null, "fixture: not surfaced yet");
  assertNoBlock(V.stop(sid, V.DISPLAY), "both marks complete");
  assert.match(String(V.surfacedAt(sid)), /^\d{4}-\d\d-\d\dT/, "findings_surfaced_at is set");
});
caseEnd();

caseBegin("findings-recorded-from-the-present-state", "hooks/lib/verbatim-display/query.js");
test("the record does not depend on which reader wrote shown_at first", () => {
  const sid = V.newSession("other-reader", { from: null });
  V.addFindings(sid);
  V.placeShown(sid, V.FINDINGS, NOTE);
  V.say(sid, "The close is done.");
  assertNoBlock(V.stop(sid, V.DISPLAY), "shown_at already written");
  assert.match(String(V.surfacedAt(sid)), /^\d{4}-/, "findings_surfaced_at is set");

  const viaStatus = shown("via-status", V.FINDINGS, NOTE, { from: null });
  assert.strictEqual(V.status(viaStatus, V.FINDINGS).status, "shown", "the CLI wrote shown_at");
  V.stop(viaStatus, V.DISPLAY);
  assert.match(String(V.surfacedAt(viaStatus)), /^\d{4}-/, "findings_surfaced_at is set after the CLI query");
});
caseEnd();

caseBegin("findings-record-write-fails", "hooks/stop-verbatim-display-guard.js");
test("a record that cannot be written blocks nothing and is made at the next Stop", () => {
  const sid = shown("late-fail", V.FINDINGS, NOTE, { from: null });
  assertNoBlock(V.stop(sid, V.DISPLAY, { env: V.denyWrites("supervisor-state.json") }), "write fails");
  assert.strictEqual(V.surfacedAt(sid), null, "fixture: nothing recorded");
  assertNoBlock(V.stop(sid, V.DISPLAY), "next Stop");
  assert.match(String(V.surfacedAt(sid)), /^\d{4}-/, "recorded at the next Stop");
});
caseEnd();

caseBegin("findings-not-recorded-too-early", "hooks/stop-verbatim-display-guard.js");
test("unshown findings, and a supervisor state that cannot be read, record nothing", () => {
  const sid = V.newSession("unshown");
  V.addFindings(sid);
  V.placeEntry(sid, V.FINDINGS, NOTE);
  V.say(sid, "The close is done.");
  assert.strictEqual(V.stop(sid, V.DISPLAY).block, true, "unshown findings are asked for");
  assert.strictEqual(V.surfacedAt(sid), null, "not surfaced while unshown");

  const broken = shown("broken", V.FINDINGS, NOTE, { from: null });
  V.breakSupervisor(broken);
  assertNoBlock(V.stop(broken, V.DISPLAY), "broken supervisor state");
  assert.throws(() => V.supervisor(broken), SyntaxError, "the broken state is left as it was");
});
caseEnd();

// --- #2944: why a registration was not judged -------------------------------------------------------
const BOARD = "pm-dashboard";
const TABLE = "wave 1\n| issue | state |\n|---|---|\n| #5 | none |";
const READER = path.join(V.F.ROOT, "hooks/lib/transcript-reader.js");
const lineOf = (kind, reason) => `[verbatim-display] ${kind}: not checked (${reason})`;
const reasonLines = (err) => err.split(/\r?\n/).filter((l) => l.startsWith("[verbatim-display]"));
const query = (sid, input) => require(path.join(V.F.ROOT, "hooks/lib/verbatim-display/query.js")).queryDisplay(sid, BOARD, input ? { input } : undefined);
const inputOf = (sid, over) => ({ session_id: sid, transcript_path: V.transcriptPath(sid), last_assistant_message: "Here it is.", ...over });

// owing(tag) -> a session that registered the table and then said something else.
function owing(tag) {
  const sid = V.newSession(tag);
  V.placeEntry(sid, BOARD, TABLE);
  V.say(sid, "Here it is.");
  return sid;
}
// cutShort(read) -> read, whose tail says that it stopped before it reached back to the registration.
const cutShort = (read) => (o) => Object.assign(read(o), { undecidable: true, complete: false });
function cutShortEnv() {
  const file = path.join(V.base().cwd, "cut-short.js");
  fs.writeFileSync(file, `const TR = require(${JSON.stringify(V.F.fwd(READER))});\nconst read = TR.readTurnTail;\nTR.readTurnTail = ${cutShort.toString().replace("(read) => ", "")};\n`);
  return { NODE_OPTIONS: `--require "${V.F.fwd(file)}"` };
}
const NOT_JUDGED = {
  "transcript-unreadable": (sid) => { fs.rmSync(V.transcriptPath(sid)); return {}; },
  "transcript-not-flushed": () => ({ input: { last_assistant_message: "A later text the transcript does not hold." } }),
  "transcript-incomplete": () => ({ env: cutShortEnv() }),
  "registry-unreadable": (sid) => { V.writeRegistry(sid, BOARD, "{ not json"); return {}; },
};

caseBegin("query-names-the-reason", "hooks/lib/verbatim-display/query.js");
test("the query keeps its status and entry and adds the reason it could not judge", () => {
  const TR = require(READER);
  const read = TR.readTurnTail;
  const saved = process.env.CLAUDE_TRANSCRIPT_BASE_DIR;
  process.env.CLAUDE_TRANSCRIPT_BASE_DIR = V.base().transcripts;
  try {
    for (const reason of ["no-input", "transcript-unreadable", "transcript-not-flushed", "transcript-incomplete"]) {
      const sid = owing(`query-${reason}`);
      if (reason === "no-input" || reason === "transcript-unreadable") fs.rmSync(V.transcriptPath(sid));
      if (reason === "transcript-incomplete") TR.readTurnTail = cutShort(read);
      const over = reason === "transcript-not-flushed" ? { last_assistant_message: "A later text." } : {};
      const q = query(sid, reason === "no-input" ? null : inputOf(sid, over));
      TR.readTurnTail = read;
      assert.strictEqual(q.status, "undecidable", reason);
      assert.strictEqual(q.body, TABLE, `${reason}: the body stays`);
      assert.strictEqual(q.entry.body, TABLE, `${reason}: the entry stays`);
      assert.strictEqual(q.reason, reason);
    }
  } finally {
    TR.readTurnTail = read;
    if (saved === undefined) delete process.env.CLAUDE_TRANSCRIPT_BASE_DIR; else process.env.CLAUDE_TRANSCRIPT_BASE_DIR = saved;
  }
  const broken = owing("query-registry");
  V.writeRegistry(broken, BOARD, "{ not json");
  const q = query(broken, inputOf(broken));
  assert.deepStrictEqual([q.status, q.entry, q.reason], ["unreadable", null, "registry-unreadable"]);
});
test("a registration that can be judged carries no reason", () => {
  const sid = owing("query-judged");
  const unshown = query(sid, inputOf(sid));
  assert.deepStrictEqual([unshown.status, unshown.reason], ["unshown", undefined]);
  V.say(sid, TABLE);
  const seen = query(sid, inputOf(sid, { last_assistant_message: TABLE }));
  assert.deepStrictEqual([seen.status, seen.reason], ["shown", undefined]);
});
caseEnd();

caseBegin("stop-names-kind-and-reason", "hooks/stop-verbatim-display-guard.js");
test("a Stop that cannot judge the table passes as before and says so on stderr, once, with kind and reason", () => {
  for (const [reason, arrange] of Object.entries(NOT_JUDGED)) {
    const sid = owing(`stop-${reason}`);
    const r = V.stop(sid, V.DISPLAY, arrange(sid));
    assertNoBlock(r, reason);
    assert.strictEqual(r.out, "", `${reason}: stdout stays empty`);
    assert.deepStrictEqual(reasonLines(r.err), [lineOf(BOARD, reason)], `${reason}: ${r.err}`);
  }
});
caseEnd();

caseBegin("stop-reasons-beside-a-block", "hooks/stop-verbatim-display-guard.js");
test("every kind that was not judged gets its own line, and another kind's block stands unchanged", () => {
  const sid = V.newSession("two-kinds");
  V.placeEntry(sid, "test-notice", "A notice.");
  V.writeRegistry(sid, BOARD, "{ not json");
  V.writeRegistry(sid, "test-other", "{ not json");
  V.say(sid, "Done.");
  const r = V.stop(sid, V.DISPLAY);
  assert.strictEqual(r.rc, 2, r.err);
  assert.strictEqual(r.block, true, r.out);
  assert.ok(r.reason.endsWith("\n\nA notice."), r.reason);
  assert.strictEqual(r.out.trim().split("\n").length, 1, "stdout is the block alone");
  assert.deepStrictEqual(reasonLines(r.err).sort(), [lineOf(BOARD, "registry-unreadable"), lineOf("test-other", "registry-unreadable")]);
});
caseEnd();

caseBegin("stop-silent-when-judged", "hooks/stop-verbatim-display-guard.js");
test("stderr stays empty when the table was judged, unshown or shown", () => {
  const sid = owing("judged");
  const asked = V.stop(sid, V.DISPLAY);
  assert.strictEqual(asked.block, true, "an unshown table is asked for");
  assert.strictEqual(asked.err, "");
  V.say(sid, TABLE);
  const passed = V.stop(sid, V.DISPLAY);
  assertNoBlock(passed, "a shown table");
  assert.strictEqual(passed.err, "");
  assert.ok(V.readRegistry(sid, BOARD).entries[0].shown_at, "the table was judged as shown");
});
caseEnd();
