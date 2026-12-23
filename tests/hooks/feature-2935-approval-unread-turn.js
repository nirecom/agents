"use strict";
// Tests: hooks/stop-confirm-plan-guard/ending.js
// Tags: TL2, hooks, stop-hook, confirm-gate, plan-link, pr-link, approval, table-driven, scope:issue-specific
// #2935: an unreadable turn id is no reason to give up: the line shown is still asked for its sentinel, and the
// stored stage keeps the continues bounded.
// TL3 gap (what this test does NOT catch):
// - a real session whose prompt turn file is broken, and the approval dialog itself
// Closest-to-action mitigation: the registered hook runs as a process on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const assert = require("node:assert");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const NO_LINE = "The background task finished; nothing else changed.";

// An unreadable prompt turn id: the first Stop asks under a placeholder turn, a continued Stop reuses the stored one.
const unreadTurn = (s) => X.PS.writePromptTurnFile(s.sid, "{ broken");
caseBegin("T10-unreadable-turn-id-is-asked-for-the-sentinel", "hooks/stop-confirm-plan-guard/ending.js");
each("T10", ["intent", "pr"], "the turn id cannot be read, the line shown -> the sentinel, and the echo reaches the dialog", async (m) => {
  const s = X.scene(m);
  unreadTurn(s);
  await J.present(s, "T10 turn id", X.cliLine(s));
  J.dialog(await X.echo(s), "T10 turn id (echo)");
});
each("T10", ["intent", "pr"], "the turn id cannot be read, the line missing then shown -> the line, then the sentinel", async (m) => {
  const s = X.scene(m);
  unreadTurn(s);
  J.continuesWithLine(s, await X.stop(s, X.unshown(s, NO_LINE)), "T10 turn id, no line");
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "T10 turn id, the line on the continued Stop");
});
each("T10", ["intent", "pr"], "the turn id cannot be read, a continued Stop at the same stage -> a notice, no loop", async (m) => {
  const s = X.scene(m);
  unreadTurn(s);
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "T10 turn id first");
  J.spentNotice(s, await X.stop(s, X.line(s)), "T10 turn id second");
});
each("T10", ["intent", "pr"], "the turn id cannot be read, the dialog opened and was refused -> a continued Stop with the line asks for the sentinel again", async (m) => {
  const s = X.scene(m);
  unreadTurn(s);
  await J.reachDialog(s, "T10 turn id");
  X.refuse(s);
  J.continuesWithSentinel(s, await X.stop(s, X.line(s)), "T10 turn id after the dialog");
});
each("T10", ["intent", "pr"], "the turn id cannot be read on a continued Stop with no stored state -> a notice", async (m) => {
  const s = X.scene(m);
  unreadTurn(s);
  s.active = true;
  const r = await X.stop(s, X.line(s));
  J.notice(r, "T10 turn id, no state");
  assert.match(J.noteOf(r), /the turn id could not be read/, `T10: the notice does not name the unread turn id; ${J.show(r)}`);
});
caseEnd();
