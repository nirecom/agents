"use strict";
// Fragment of tests/hooks/feature-3228-session-wait.js: the /session-wait typed command (detail S6) through the
// UserPromptSubmit entry title.respond. No case markers: the dispatcher wraps each call. ctx: the dispatcher's fixtures.
// Assumed contract: a hit returns the one-sentence notice in respond().notice ("session wait state set: <sid8> waits on
// #N"); a refusal or an undecidable prompt returns respond().block; none leaves both untouched. Refs normalize against
// the typing session's cwd origin (W.home: github.com/o/r).

const { test } = require("node:test");
const assert = require("node:assert");

module.exports = function typedCases(ctx) {
  const { P, W, nextSid, waitOf } = ctx;
  const T = () => P.load("hooks/user-prompt-submit-issue-title/title.js");
  const respond = (sid, prompt) => T().respond({ session_id: sid, hook_event_name: "UserPromptSubmit", prompt, cwd: W.home }, { fetchTitle: () => "Fixture title", now: () => Date.now() });
  const typed = (sid, args) => respond(sid, P.wrapped("session-wait", args));
  const wf = () => { const sid = nextSid(); P.seedState(sid, { wfInit: "complete" }); return sid; };
  const R = (number) => ({ repo: "o/r", number });
  const brief = (r) => JSON.stringify(r && { block: r.block, notice: r.notice });
  const events = (sid) => P.raw(sid).events.length;

  return {
    hit() {
      test("hit: /session-wait #N with no --session sets the typing session's own wait (by user) and notices it", () => {
        const sid = wf();
        const r = typed(sid, "#7600");
        assert.ok(!r.block, brief(r));
        assert.match(String(r.notice), new RegExp(`session wait state set: ${sid.slice(0, 8)} waits on #7600`), brief(r));
        const w = waitOf(sid);
        assert.deepStrictEqual(w && w.refs, [R(7600)]);
        assert.strictEqual(w && w.by, "user");
      });
      test("hit: --session <sid> sets another session's wait; several refs are kept in order", () => {
        const me = wf();
        const target = wf();
        const r = typed(me, `--session ${target} #7600 #7601`);
        assert.ok(!r.block, brief(r));
        assert.deepStrictEqual((waitOf(target) || {}).refs, [R(7600), R(7601)]);
        assert.strictEqual(waitOf(me), undefined, "the typing session got a wait");
      });
      test("hit: the bare form on the first line works as the wrapped form does", () => {
        const sid = wf();
        const r = respond(sid, "/session-wait #7602");
        assert.ok(!r.block, brief(r));
        assert.deepStrictEqual((waitOf(sid) || {}).refs, [R(7602)]);
      });
      test("hit: /session-wait clear removes the wait", () => {
        const sid = wf();
        typed(sid, "#7600");
        const r = typed(sid, "clear");
        assert.ok(!r.block, brief(r));
        assert.ok(typeof r.notice === "string" && r.notice.length > 0, brief(r));
        assert.strictEqual(waitOf(sid), undefined, JSON.stringify(waitOf(sid)));
      });
      test("hit refused: a target that is not a workflow session is blocked and nothing is written", () => {
        const me = wf();
        const pending = nextSid();
        P.seedState(pending, {});
        const before = events(pending);
        const r = typed(me, `--session ${pending} #7600`);
        assert.ok(typeof r.block === "string" && r.block.length > 0, brief(r));
        assert.strictEqual(events(pending), before);
      });
      test("hit refused: no ref at all is blocked and nothing is written", () => {
        const sid = wf();
        const before = events(sid);
        const r = typed(sid, "");
        assert.ok(typeof r.block === "string" && r.block.length > 0, brief(r));
        assert.strictEqual(events(sid), before);
      });
    },

    other() {
      test("undecidable: an unknown leading tag with /session-wait at a line head is blocked; nothing is written", () => {
        const sid = wf();
        const before = events(sid);
        const r = respond(sid, "<mystery-wrapper>pasted</mystery-wrapper>\n/session-wait #7600");
        assert.ok(typeof r.block === "string" && r.block.length > 0, brief(r));
        assert.strictEqual(events(sid), before);
      });
      test("none: /session-wait mentioned in prose is no command; no block, no wait", () => {
        const sid = wf();
        const r = respond(sid, "Later I may run /session-wait #7600 on this session.");
        assert.ok(!r.block, brief(r));
        assert.strictEqual(waitOf(sid), undefined, JSON.stringify(waitOf(sid)));
      });
    },
  };
};
