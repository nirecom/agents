"use strict";
// Accepted-run re-arm cases called from ../feature-3170-four-site-key.js, which owns the case markers.
// #2859 / #3170 S2: a TR5 run the user accepted (WORKFLOW_SUPERVISOR_VERDICT_ACCEPTED) is not re-armed
// by the USER_VERIFIED gate or by the Stop edge while the content is unchanged — an outline-skipped
// session (the skip value replaces the null key) and a CRLF-only rewrite included. A difference off
// the normalization list re-arms, an unreadable artifact holds, and Stage 1 BLOCK / Stage 2 null stay
// fail-closed. TR4 and TR5 edges behave alike; the TR6 level trigger is unchanged.
// TL3 gap: the Stop edge here is armFromCandidates on hand-built candidates; the real Stop hook's
// candidate collection from a live workflow projection is covered by the feature-2698 suites.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const C = require("./scene");
const SKIPPED = { workflow_init: "complete", clarify_intent: "complete", research: "complete", outline: "skipped", detail: "complete" };
const skippedScene = (tag) => C.setup(tag, { steps: SKIPPED, names: ["intent", "detail"] });

function fixtureAccepted() {
  const c = C.setup("fx");
  assert.match(c.accepted, /recorded/, c.accepted);
  assert.ok((C.auditOf(c.s).block_overrides || []).some((o) => o && o.run_id === "run-0001"));
}

function skippedGateApproves() {
  const c = skippedScene("skipg");
  assert.ok(c.k.f.freshness_key, "freshness key of the skipped session is null");
  assert.strictEqual(C.tr5At(c.s, c.cwd), "APPROVE");
}

function skippedStopConsumed() {
  const c = skippedScene("skips");
  assert.strictEqual(C.stop(c.s, c.cwd, ["TR5"]).action, "consume");
}

// #3170 C3: the outline-skipped session's accepted WARN run also passes the pre-merge backstop.
function skippedBackstopPasses() {
  const c = skippedScene("skipb");
  assert.match(c.accepted, /recorded/, c.accepted);
  assert.ok(c.k.f.freshness_key, "freshness key of the skipped session is null");
  assert.strictEqual(C.preMerge(c.s, c.cwd), "PASS");
}

function unchangedStopConsumed() {
  const c = C.setup("same");
  const r = C.stop(c.s, c.cwd, ["TR5"]);
  assert.strictEqual(r.action, "consume", JSON.stringify(r));
  assert.strictEqual(C.auditOf(c.s).ledger.length, 1);
}

function crlfGateApproves() {
  const c = C.setup("crlfg");
  C.crlf(c.s, "detail");
  assert.strictEqual(C.tr5At(c.s, c.cwd), "APPROVE");
}

function crlfStopConsumed() {
  const c = C.setup("crlfs");
  C.crlf(c.s, "intent");
  assert.strictEqual(C.stop(c.s, c.cwd, ["TR5"]).action, "consume");
}

function unchangedBackstopPasses() {
  const c = C.setup("sameb");
  assert.strictEqual(C.preMerge(c.s, c.cwd), "PASS");
}

function crlfBackstopPasses() {
  const c = C.setup("crlfb");
  C.crlf(c.s, "outline");
  assert.strictEqual(C.preMerge(c.s, c.cwd), "PASS");
}

function crlfTr4Consumed() {
  const c = C.setup("crlf4", { tr: "TR4" });
  C.crlf(c.s, "detail");
  assert.strictEqual(C.stop(c.s, c.cwd, ["TR4"]).action, "consume");
}

function offListGateRearms() {
  const c = C.setup("offg");
  C.edit(c.s, "detail");
  assert.ok(C.isArm(C.tr5At(c.s, c.cwd)));
}

function offListStopRearms() {
  for (const tr of ["TR5", "TR4"]) {
    const c = C.setup(`offs${tr}`, { tr });
    fs.writeFileSync(path.join(c.cwd, "work.txt"), "change, then more\n");
    assert.strictEqual(C.stop(c.s, c.cwd, [tr]).action, "arm", tr);
  }
}

function unreadableHolds() {
  const c = C.setup("unread");
  const p = path.join(c.s.dir, `${c.s.sid}-outline.md`);
  fs.rmSync(p);
  fs.mkdirSync(p);
  const r = C.tr5At(c.s, c.cwd);
  assert.ok(C.isHold(r), r);
  assert.strictEqual(C.auditOf(c.s).ledger.length, 1);
}

function unacceptedBlockHolds() {
  const c = C.setup("blk", { verdict: "BLOCK", accept: false });
  const r = C.tr5At(c.s, c.cwd);
  assert.ok(C.isHold(r), r);
}

function nullCodeNeverApproves() {
  const c = C.setup("nullk", { accept: false });
  const bare = path.join(C.ROOT, `bare-${process.pid}`);
  fs.mkdirSync(bare, { recursive: true });
  assert.notStrictEqual(C.tr5At(c.s, bare.replace(/\\/g, "/")), "APPROVE");
}

function tr6SettledConsumed() {
  const c = C.setup("tr6c");
  assert.strictEqual(C.stop(c.s, c.cwd, ["TR6"]).action, "consume");
}

function tr6MovedArms() {
  const c = C.setup("tr6a");
  fs.writeFileSync(path.join(c.cwd, "work.txt"), "moved\n");
  assert.strictEqual(C.stop(c.s, c.cwd, ["TR6"]).action, "arm");
}

module.exports = {
  fixtureAccepted, skippedGateApproves, skippedStopConsumed, skippedBackstopPasses, unchangedStopConsumed,
  crlfGateApproves, crlfStopConsumed, unchangedBackstopPasses, crlfBackstopPasses, crlfTr4Consumed,
  offListGateRearms, offListStopRearms, unreadableHolds, unacceptedBlockHolds, nullCodeNeverApproves,
  tr6SettledConsumed, tr6MovedArms,
};
