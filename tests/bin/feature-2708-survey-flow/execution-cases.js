"use strict";
// approved, claim, step, settle, resolve and reverify of pipeline.js: what the record says after a run
// of close-batch.sh that finished, failed or stopped halfway (#2708). No case writes to GitHub.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./fixture");
const S = require("./survey-cases");
const { metaParent, ageApproval } = require("./late-and-mode-cases");
const { result } = F;

const claim = (w, n, over) => F.ok(w, "claim", [n, "--out-dir", path.join(w.dir, "claim")], over);
const verdict = (r) => [r.kv("CLAIM"), r.kv("REASON")];
const stateOf = (w, n) => F.candidate(w, n)?.state ?? null;
const edit = (w, n) => { w.data.issues[n].body += " Edited."; w.save(); };

// Everything on the screen is approved: #60 is tier-1 with an ordinary parent #65, #61 and #62 are
// category 7 (#62 cites a file), #63 is a duplicate of #64.
const ready = F.scenario(async () => {
  const issues = { ...metaParent(60, 160), 61: S.dummy(61), 62: S.dummy(62), 63: F.issue(63), 64: F.issue(64), 65: F.issue(65, { children: [60] }) };
  issues[60].parent = 65;
  const w = F.world({ issues });
  const d = F.dispatched(await F.begin(w, { tier1: [60] }));
  const cited = { ...result.dummy(62).evidence, files: [{ path: "bin/alpha.js", line: 1 }] };
  F.writeResult(d, [result.dummy(60), result.dummy(61), result.dummy(62, { evidence: cited }), result.duplicate(63, 64), result.valid(64), result.valid(65)]);
  const shown = await F.ok(w, "ingest", ["--survey", d.survey]);
  for (const category of ["4", "7", "tier-1"]) await F.ok(w, "decide", ["--token", shown.kv("TOKEN"), "--category", category, "--answer", "all"]);
  return { w, approved: await F.ok(w, "approved"), next: await F.begin(w, { flags: ["--dry-run"] }) };
});
async function runOrder() {
  const { w, approved, next } = await ready();
  assert.deepEqual([60, 61, 62, 63].map((n) => stateOf(w, n)), Array(4).fill("approved"));
  assert.deepEqual(approved.lines.map(Number), [63, 61, 62, 60], `a run goes by operation, then by number\n${approved.why}`);
  assert.deepEqual(next.all("DRY-RUN: would-survey").map((l) => Number(F.fields(l).issue)).sort(), [64, 65], `an approved issue is not surveyed again\n${next.why}`);
}

const claimed = F.scenario(async () => {
  const f = F.fork((await ready()).w);
  const before = F.candidate(f, 63);
  const r = await claim(f, 63);
  const stale = await F.pipeline(f, "step", [63, "--revision", "an-older-revision", "--name", "write-start"]);
  const step = await F.ok(f, "step", [63, "--revision", r.kv("REVISION"), "--name", "write-start"]);
  const late = await F.ok(f, "settle", [63, "--revision", r.kv("REVISION"), "--outcome", "done"]);
  return { f, before, r, stale, step, late, again: await claim(f, 63) };
});
async function claimHandsOver() {
  const { f, before, r } = await claimed();
  assert.deepEqual(["CLAIM", "CATEGORY", "OPERATION", "INTO", "PARENT", "PARENT_UPDATE", "TITLE_FILE", "BODY_FILE", "REMAINING"].map((k) => r.kv(k)),
    ["ok", "4", "migrated", "64", "-", "no", "-", "-", "0"], r.why);
  assert.equal(fs.readFileSync(r.kv("COMMENT_FILE"), "utf8"), F.load("approval-view.js").buildComment(before), "the comment is the approved one");
  assert.equal(stateOf(f, 63), "executing");
}
async function olderRevisionIsRefused() {
  const { f, r, stale, step, late, again } = await claimed();
  assert.equal(stale.status, 1, `an unrecorded step stops the run\n${stale.why}`);
  assert.deepEqual(stale.all("STEP-REFUSED:").map(F.fields), [{ issue: "63", reason: "revision-changed" }], stale.why);
  assert.ok(step.kv("REVISION") && step.kv("REVISION") !== r.kv("REVISION"), `a step moves the revision on\n${step.why}`);
  assert.deepEqual(late.all("SETTLE-REFUSED:").map(F.fields), [{ issue: "63", reason: "revision-changed" }], late.why);
  assert.deepEqual(verdict(again), ["refused", "not-approved"], `a candidate is claimed once\n${again.why}`);
  assert.equal(stateOf(f, 63), "executing", "the refusals leave the run as it is");
}

const REFUSED = [
  { name: "no candidate", n: 64, want: ["refused", "not-approved"], left: null },
  { name: "another session's approval", n: 61, over: { sid: F.nextSid() }, want: ["refused", "other-session"], left: "approved" },
  { name: "not the current main", n: 62, change: (f) => F.setHead(f, "f".repeat(40)), want: ["keep", "not-current-main"], left: "approved" },
  { name: "issue edited after the approval", n: 61, change: (f) => edit(f, 61), want: ["stale", "issue-changed"], left: null },
  { name: "may be shown only", n: 61, change: (f) => F.writeJson(F.storePath(f, "candidates", "61.json"), { ...F.candidate(f, 61), confidence: "medium" }), want: ["refused", "confidence-medium"], left: "pending" },
];
const refusals = REFUSED.map((c) => F.scenario(async () => {
  const f = F.fork((await ready()).w);
  if (c.change) c.change(f);
  return { f, r: await claim(f, c.n, c.over) };
}));
async function claimRefuses() {
  for (const [i, { name, n, want, left }] of REFUSED.entries()) {
    const { f, r } = await refusals[i]();
    assert.deepEqual(verdict(r), want, `${name}: ${r.why}`);
    assert.equal(stateOf(f, n), left, `${name}: the candidate afterwards`);
    assert.equal(r.kv("COMMENT_FILE"), undefined, `${name}: nothing to post is handed over`);
  }
}

// The approval of #61 is past its four hours: a listing that writes would take it back.
const aged = F.scenario(async () => {
  const f = F.fork((await ready()).w);
  ageApproval(f, 61);
  const before = F.files(f.storeDir);
  const dry = await F.ok(f, "approved", ["--dry-run"]);
  return { f, before, dry, after: F.files(f.storeDir), r: await claim(f, 61) };
});
async function expiredApprovalIsNotClaimed() {
  const { f, before, dry, after, r } = await aged();
  assert.deepEqual(dry.lines.map(Number).filter((n) => n !== 61), [63, 62, 60], `the dry run lists the approvals in the order of the run\n${dry.why}`);
  assert.deepEqual(after, before, `and changes not one byte of the store\n${dry.why}`);
  assert.deepEqual([verdict(r), r.kv("COMMENT_FILE")], [["refused", "not-approved"], undefined], r.why);
  assert.deepEqual([60, 61, 62, 63].map((n) => stateOf(f, n)), ["approved", "pending", "approved", "approved"], "only the expired approval is taken back");
}

// #60 is claimed; closing it would also tick its line in #65.
const executing = F.scenario(async () => {
  const f = F.fork((await ready()).w);
  return { f, r: await claim(f, 60) };
});
// The same with a meta parent, which closing #60 leaves alone.
const executingUnderMeta = F.scenario(async () => {
  const f = F.fork((await ready()).w);
  f.data.issues[65].labels = ["meta"];
  f.save();
  F.writeJson(F.storePath(f, "candidates", "60.json"), { ...F.candidate(f, 60), approved_parent: { number: 65, update: false } });
  return { f, r: await claim(f, 60) };
});
const after = (from, name) => F.scenario(async () => {
  const { f: held, r } = await from();
  const f = F.fork(held);
  return { f, r: await F.ok(f, "step", [60, "--revision", r.kv("REVISION"), "--name", name]) };
});
const started = after(executing, "write-start");
const startedUnderMeta = after(executingUnderMeta, "write-start");
const commented = after(started, "rationale comment");
const move = (w, parent) => { w.data.issues[60].parent = parent; w.save(); };
// A failed first write is asked again only when neither #60 nor the approved parent, the only one a
// run may write to, has changed since the claim; which parent #60 has by now does not matter.
const ENDS = [
  { name: "stopped before the first write", from: executing, outcome: "prewrite-failed", want: "pending" },
  { name: "aborted before the first write", from: executing, outcome: "aborted", want: "pending" },
  { name: "aborted after the start of a write", outcome: "aborted", want: "partial" },
  { name: "nothing changed", want: "pending" },
  { name: "issue changed", change: (f) => edit(f, 60), want: "partial" },
  { name: "parent changed", change: (f) => edit(f, 65), want: "partial" },
  { name: "GitHub unreadable", change: (f) => { f.data.fail = [{ match: "." }]; f.save(); }, want: "partial" },
  { name: "moved to another parent", change: (f) => move(f, 64), want: "pending" },
  { name: "moved out of the parent", change: (f) => move(f, null), want: "pending" },
  { name: "moved, approved parent changed", change: (f) => { move(f, 64); edit(f, 65); }, want: "partial" },
  { name: "moved, approved parent unreadable", change: (f) => { delete f.data.issues[65]; move(f, 64); }, want: "partial" },
  { name: "moved, issue changed", change: (f) => { move(f, 64); edit(f, 60); }, want: "partial" },
  { name: "moved from a meta parent", from: startedUnderMeta, change: (f) => move(f, 64), want: "pending" },
  { name: "a later write failed", from: commented, want: "partial", last: "rationale comment" },
];
const ends = ENDS.map(({ from = started, outcome = "write-failed", change }) => F.scenario(async () => {
  const { f: held, r } = await from();
  const f = F.fork(held);
  if (change) change(f);
  return { f, r: await F.ok(f, "settle", [60, "--revision", r.kv("REVISION"), "--outcome", outcome, "--reason", "told by the run"]) };
}));
async function settleRecordsTheEnd() {
  for (const [held, update] of [[executing, "yes"], [executingUnderMeta, "no"]]) {
    const { r } = await held();
    assert.deepEqual(["CLAIM", "PARENT", "PARENT_UPDATE"].map((k) => r.kv(k)), ["ok", "65", update], r.why);
  }
  for (const [i, { name, want, last = "" }] of ENDS.entries()) {
    const { f, r } = await ends[i]();
    assert.deepEqual(r.all("SETTLED:").map(F.fields), [{ issue: "60", state: want, last_step: last || "none", reason: "told by the run" }], `${name}: ${r.why}`);
    const c = F.candidate(f, 60);
    assert.deepEqual([c.state, c.owner, c.last_failure], [want, null, { reason: "told by the run", count: 1 }], `${name}: the record`);
    assert.equal(c.execution?.last_step ?? null, want === "partial" ? last : null, `${name}: only a half-done run keeps its steps`);
  }
}

// #61 was left half done; its deep date came with the survey that made it a candidate.
const halfDone = F.scenario(async () => {
  const f = F.fork((await ready()).w);
  const { kv } = await claim(f, 61);
  const step = await F.ok(f, "step", [61, "--revision", kv("REVISION"), "--name", "write-start"]);
  await F.ok(f, "settle", [61, "--revision", step.kv("REVISION"), "--outcome", "aborted"]);
  return f;
});
const WAYS_OUT = [
  { name: "resolve", args: ["resolve", [61]], n: 61, line: "RESOLVED: issue=61", state: null, dated: true, missed: 0 },
  { name: "resolve --reverify", args: ["resolve", [61, "--reverify"]], n: 61, line: "RESOLVED: issue=61", state: null, dated: false, missed: 0 },
  { name: "resolve of an approved one", args: ["resolve", [62]], n: 62, line: "RESOLVE-REFUSED: issue=62 reason=not-partial", state: "approved", dated: true, missed: 0 },
  { name: "reverify", args: ["reverify", [62]], n: 62, line: "REVERIFY: issue=62", state: null, dated: false, missed: 1 },
  { name: "reverify of a half-done one", args: ["reverify", [61]], n: 61, line: "REVERIFY-REFUSED: issue=61 reason=in-execution", state: "partial", dated: true, missed: 0 },
  { name: "reverify of another session's", args: ["reverify", [62], { sid: F.nextSid() }], n: 62, line: "REVERIFY-REFUSED: issue=62 reason=other-session", state: "approved", dated: true, missed: 0 },
  { name: "reverify without a candidate", args: ["reverify", [64]], n: 64, line: "REVERIFY-REFUSED: issue=64 reason=no-candidate", state: null, dated: true, missed: 0 },
];
const waysOut = WAYS_OUT.map((c) => F.scenario(async () => {
  const f = F.fork(await halfDone());
  return { f, r: await F.ok(f, ...c.args) };
}));
const shownAgain = F.scenario(async () => F.ok(F.fork(await halfDone()), "present"));
async function waysOutOfARun() {
  assert.equal(stateOf(await halfDone(), 61), "partial");
  const screen = await shownAgain();
  assert.ok(screen.stdout.includes("#61"), `the half-done one is on the next screen\n${screen.why}`);
  assert.deepEqual([screen.kv("ACTION"), F.questions(screen)], ["execute", []], `but cannot be approved; the approved #60, #62 and #63 go on to the run\n${screen.why}`);
  for (const [i, { name, n, line, state, dated, missed }] of WAYS_OUT.entries()) {
    const { f, r } = await waysOut[i]();
    assert.deepEqual(r.lines, [line], `${name}: ${r.why}`);
    assert.deepEqual([stateOf(f, n), S.lastDeep(f, n) !== null, S.missed(f, n)], [state, dated, missed], `${name}: candidate, deep date, missed count`);
  }
}

module.exports = { runOrder, claimHandsOver, olderRevisionIsRefused, claimRefuses, expiredApprovalIsNotClaimed, settleRecordsTheEnd, waysOutOfARun };
