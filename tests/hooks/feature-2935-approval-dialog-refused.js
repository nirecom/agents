"use strict";
// Tests: hooks/lib/presentation-state.js
// Tags: TL2, hooks, pre-tool-use, confirm-gate, user-verified, approval, table-driven, scope:issue-specific
// #2935: a dialog the user refused is settled by presenting again in the next turn.
// The interrupted dialog: feature-2935-approval-dialog-interrupted.js.
// TL3 gap (what this test does NOT catch):
// - the real permissions.ask dialog being refused in the terminal and in VS Code
// - a real claude turn re-issuing the echo after a refusal; a real forge answering gh pr view
// Closest-to-action mitigation: both PreToolUse hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

caseBegin("T12-refused-or-interrupted-dialog-can-be-presented-again", "hooks/lib/presentation-state.js");
each("T12", X.ALL, "the dialog was refused, the line in the next turn -> the sentinel, and the dialog opens again", (m) => J.reopensNextTurn(X.scene(m), "refused", "T12"));
caseEnd();
