"use strict";
// Tests: bin/lib/pm-watch/hint.js, hooks/pm-session/writer-output.js, hooks/session-start/pm-inbox.js
// Tags: TL1, scope:issue-specific, pm-session, pm-watch, session-start, hook-output-budget, fail-open, issue-2944
// #2944: a PM session without a valid watch registration is told to start `bin/pm-watch run` in the background, at
// SessionStart and after a PM command, whatever its inbox does.
// TL3 gap (what this test does NOT catch):
// - a real SessionStart or PM command in Claude Code showing the hint, and the model starting the watch from it
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: ENV.
const { test, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../lib/harness");
const W = require("../lib/pm-watch-fixture");

const { MIN } = W;
const file = (...p) => path.join(W.P.ROOT, ...p);
const HINT = file("bin", "lib", "pm-watch", "hint.js");
const INBOX = file("bin", "lib", "pm-notify", "inbox.js");
const START = file("hooks", "session-start", "pm-inbox.js");
const WRITER = file("hooks", "pm-session", "writer-output.js");
const COMMAND = 'bin/pm-watch" run';
const LATER = "[pm-inbox] skipped at session start; it runs at the next PM command";
const LIMIT = 8192;
const bytes = (s) => Buffer.byteLength(s, "utf8");
const text = (lines) => [].concat(lines || []).join("\n");
const hint = (sid) => text(W.P.load("bin/lib/pm-watch/hint.js").watchLines(sid));
const shown = (s) => String(s).includes(COMMAND);
const boom = () => { throw new Error("fixture boom"); };
after(() => W.cleanup());
beforeEach(() => W.fresh());

// watched(o) -> a PM session whose record holds a registration, valid unless o.reg / o.next_at say otherwise.
function watched(o = {}) {
  const pm = W.pmSession();
  const reg = W.registration(pm.sid, Object.assign({ cli: { pid: W.OTHER_PID } }, o.reg));
  W.seedRecord(pm.id, { registration: Object.assign(reg, o.over), next_at: Date.now() + (o.next === undefined ? 10 * MIN : o.next) });
  return pm;
}
// stubbed({[file]: exports}, fn) -> fn() with those modules replaced and both hook sides loaded afresh.
function stubbed(stubs, fn) {
  const all = Object.keys(stubs).concat(START, WRITER);
  const old = all.map((f) => require.cache[f]);
  for (const f of all) delete require.cache[f];
  for (const [f, exports] of Object.entries(stubs)) require.cache[f] = { id: f, filename: f, loaded: true, exports };
  try { return fn({ start: require(START).pmInboxLines, writer: require(WRITER) }); } finally {
    all.forEach((f, i) => { if (old[i]) require.cache[f] = old[i]; else delete require.cache[f]; });
  }
}
const inbox = (runInbox) => ({ [INBOX]: { runInbox, DEFAULT_BUDGET_MS: 2000 } });
const RESULT = "[pm-session] recorded.";
const after1 = (m, sid, r = { context: RESULT }, name = "pm-add") => m.writer.withInbox(sid, r, name, { cwd: W.TMP }, { forgeKindOf: () => "other" });

caseBegin("hint-text", "bin/lib/pm-watch/hint.js");
test("without a registration the hint gives the start command and the background order within 300 bytes", () => {
  const h = hint(W.pmSession().sid);
  assert.ok(shown(h), h);
  assert.ok(h.includes("run_in_background"), h);
  assert.ok(bytes(h) <= 300, `${bytes(h)} bytes`);
});
test("a non-PM session, a session without a state, and an archived PM get none; the live PM beside them does", () => {
  const archived = W.pmSession({ archived_at: W.iso(W.BOOT) });
  for (const sid of [W.worker(), W.nextSid(), archived.sid]) assert.strictEqual(hint(sid), "");
  assert.ok(shown(hint(W.pmSession().sid)));
});
caseEnd();

caseBegin("hint-light-judgment", "bin/lib/pm-watch/hint.js");
test("a valid registration gives no hint, also when the judgment is up to 5 minutes overdue", () => {
  assert.strictEqual(hint(watched().sid), "");
  assert.strictEqual(hint(watched({ next: -4 * MIN }).sid), "");
});
test("the process start times are not judged", () => {
  assert.strictEqual(hint(watched({ reg: { cli: { pid: W.OTHER_PID, start_ms: 1 }, claude: { start_ms: 1 } } }).sid), "");
});
const invalid = {
  "belongs to another session": { over: { session: W.P.uuid(0x2944ffff) } },
  "names another Claude Code pid": { reg: { cli: { pid: W.OTHER_PID }, claude: { pid: W.OTHER_PID } } },
  "names an ended CLI": { reg: { cli: { pid: W.dead() } } },
  "is overdue by more than 5 minutes": { next: -6 * MIN },
};
for (const [name, o] of Object.entries(invalid)) {
  test(`a registration that ${name} gives the hint`, () => assert.ok(shown(hint(watched(o).sid))));
}
test("a registration whose Claude Code process has ended gives the hint", () => {
  const pm = watched({ reg: { cli: { pid: W.OTHER_PID }, claude: { pid: W.dead() } } });
  W.entry(pm.sid, { pid: W.dead() });
  assert.ok(shown(hint(pm.sid)));
});
caseEnd();

caseBegin("hint-at-session-start", "hooks/session-start/pm-inbox.js");
test("the hint is shown with an inbox text, an empty inbox, no budget, and an inbox that throws", () => {
  const pm = W.pmSession();
  for (const [run, budget, also] of [[() => "[pm-inbox] one", 1500, "[pm-inbox] one"], [() => "", 1500, ""], [() => "never", 0, LATER], [boom, 1500, LATER]]) {
    const out = text(stubbed(inbox(run), (m) => m.start(pm.sid, budget)));
    assert.ok(shown(out) && out.includes(also), out);
  }
});
test("a PM with a valid registration and a session that is not a PM get none", () => {
  for (const sid of [watched().sid, W.worker()]) assert.ok(!shown(text(stubbed(inbox(() => "[pm-inbox] one"), (m) => m.start(sid, 1500)))));
  assert.ok(shown(text(stubbed(inbox(() => ""), (m) => m.start(W.pmSession().sid, 1500)))));
});
test("a hint that throws leaves the inbox lines as they are", () => {
  const { sid } = W.pmSession();
  const at = (watchLines) => stubbed(Object.assign(inbox(() => "[pm-inbox] one"), { [HINT]: { watchLines } }), (m) => m.start(sid, 1500));
  assert.ok(text(at(() => ["HINT-MARK"])).includes("HINT-MARK"));
  assert.deepStrictEqual(at(boom), ["", "[pm-inbox] one"]);
});
caseEnd();

caseBegin("hint-after-a-pm-command", "hooks/pm-session/writer-output.js");
test("the hint joins the command's result with an inbox text, an empty inbox and an inbox that throws", () => {
  const { sid } = W.pmSession();
  for (const [run, also] of [[() => "[pm-inbox] one", "[pm-inbox] one"], [() => "", ""], [boom, ""]]) {
    const { context } = stubbed(inbox(run), (m) => after1(m, sid));
    assert.ok(context.startsWith(RESULT), context);
    assert.ok(shown(context) && context.includes(also), context);
  }
});
test("a PM with a valid registration, an archived PM and a blocked command get none", () => {
  const archived = W.pmSession({ archived_at: W.iso(W.BOOT) });
  const live = W.pmSession().sid;
  stubbed(inbox(() => ""), (m) => {
    for (const { sid } of [watched(), archived]) assert.strictEqual(after1(m, sid).context, RESULT);
    const blocked = { block: "refused" };
    assert.deepStrictEqual(after1(m, live, blocked), blocked);
    assert.ok(shown(after1(m, live).context));
  });
});
test("/pm-rename gets none, the same PM's next command does", () => {
  const { sid } = W.pmSession();
  stubbed(inbox(() => ""), (m) => {
    assert.strictEqual(after1(m, sid, undefined, "pm-rename").context, RESULT);
    assert.ok(shown(after1(m, sid).context));
  });
});
test("a hint that throws leaves the command's result and its inbox as they are", () => {
  const { sid } = W.pmSession();
  const at = (watchLines) => stubbed(Object.assign(inbox(() => "[pm-inbox] one"), { [HINT]: { watchLines } }), (m) => after1(m, sid).context);
  assert.ok(at(() => ["HINT-MARK"]).includes("HINT-MARK"));
  assert.strictEqual(at(boom), `${RESULT}\n[pm-inbox] one`);
});
test("an inbox past the output budget is cut, the hint is not", () => {
  const { sid } = W.pmSession();
  const flood = Array.from({ length: 120 }, (_, i) => `[pm-inbox] notice ${i}: ${"n".repeat(80)}`);
  const FACE = "[pm-instructions role=pm level=pml1 timing=session-start]";
  const D = require(file("hooks", "lib", "pm-instructions", "delivery.js"));
  const prepare = D.prepare;
  D.prepare = () => ({ kind: "pm", face: { minimalBytes: bytes(FACE), renderWithin: () => FACE, renderParts: () => ({ text: FACE, rest: [] }) } });
  try {
    const { context } = stubbed(inbox(() => flood.join("\n")), (m) => m.writer.withDuties(sid, after1(m, sid, { context: RESULT, delivery: { route: "init" } }, "pm-init"), { cwd: W.TMP }));
    assert.ok(context.includes(FACE) && !context.includes(flood[119]), "fixture: the output was cut");
    assert.ok(bytes(context) <= LIMIT, `${bytes(context)} bytes`);
    assert.ok(shown(context), context.slice(0, 400));
  } finally { D.prepare = prepare; }
});
caseEnd();
