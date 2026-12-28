"use strict";
// Bodies of the consumption, finding-key and HIGH cases of tests/bin/feature-3329-filing-gate.js.

const assert = require("node:assert");
const fs = require("node:fs");
const L = require("./lib");
const { W, HOUR, scene, g0 } = L;

const typed = (over) => ({ type: "typed-command", ...over });
const chosen = (keys, over) => ({ type: "askuser-answer", dialog_id: W.FINAL, keys, ...over });
const [K1, K2, K3] = ["a1a1b2b2", "c3c3d4d4", "e5e5f6f6"];

// The record approved for this very finding goes first, then the unscoped command, then a text.
// The rows are written oldest first in that same order, so "spend the newest" fails here.
function consumptionOrder() {
  for (const [name, unscoped] of [["/issue-create", typed()], ["blocking-file answer", chosen(null, { dialog_id: W.BLOCKING })]]) {
    const sid = W.newSid();
    const files = scene("Order finding");
    const [answer, open, text] = L.put(sid, [
      chosen([[W.titleKey("Order finding")]], { dialog_id: W.CONFIRM, ageMs: 120000 }),
      { ...unscoped, ageMs: 60000 },
      L.said("Order finding", "[p=0.97] file it"),
    ]);
    const queries = L.asked(() => {
      assert.strictEqual(g0(sid, files, [], { jev: true }).g0, "pass", `${name}, first run: pass`);
      assert.deepStrictEqual(L.usedIds(sid), [answer], `${name}: the finding's own answer goes first`);
      assert.strictEqual(g0(sid, files, [], { jev: true }).g0, "pass", `${name}, second run: pass`);
    });
    assert.deepStrictEqual(L.usedIds(sid), [answer, open], `${name}: then the unscoped approval`);
    assert.strictEqual(queries.length, 0, `${name}: Jev is not asked while a recorded approval is left`);
    assert.strictEqual(g0(sid, files, [], { jev: true }).g0, "pass", `${name}, third run: the text`);
    assert.deepStrictEqual(L.usedIds(sid), [answer, open, text], `${name}: the text is spent last`);
    assert.strictEqual(g0(sid, files, [], { jev: true }).g0, "confirm", `${name}: everything is spent`);
  }
}

function ownApprovalLeavesUnscoped() {
  const sid = W.newSid();
  W.prompt(sid, "go on");
  W.ask(sid, W.confirmGate("Own finding"), "File it");
  W.ask(sid, W.blockingFile("Blocking finding"), "File an issue");
  const [own, unscoped] = W.rows(sid, "answer").map((r) => r.records[0].id);
  assert.strictEqual(g0(sid, scene("Own finding")).g0, "pass", "the finding with its own approval passes");
  assert.deepStrictEqual(L.usedIds(sid), [own], "on its own approval, although the unscoped one is newer");
  assert.strictEqual(g0(sid, scene("Another finding")).g0, "pass", "the unscoped approval is left for another finding");
  assert.deepStrictEqual(L.usedIds(sid), [own, unscoped], "which spends it");
}

function expiry() {
  for (const [name, record, keys] of [
    ["typed-command", typed(), []],
    ["list answer", chosen([[K1, K2]]), [K1, K2]],
  ]) {
    const files = scene("Expiry finding");
    const fresh = W.newSid();
    L.put(fresh, [{ ...record, ageMs: 2 * HOUR - 5 * 60000 }]);
    assert.strictEqual(g0(fresh, files, keys).g0, "pass", `${name}, 5 minutes before the limit: pass`);
    const old = W.newSid();
    L.put(old, [{ ...record, ageMs: 2 * HOUR + 5 * 60000 }]);
    const before = W.raw(old);
    assert.notStrictEqual(g0(old, files, keys).g0, "pass", `${name}, 5 minutes after the limit: no pass`);
    assert.strictEqual(W.raw(old), before, `${name}: an expired approval is not spent`);
  }
}

// Ported from the deleted feature-3198-bundle-approval.js.
function keySets() {
  const files = scene("Set finding");
  const ROWS = [
    ["the exact set", [chosen([[K1, K2]])], "pass"],
    ["the exact set in another order", [chosen([[K2, K1]])], "pass"],
    ["one key short", [chosen([[K1]])], "defer"],
    ["one key too many", [chosen([[K1, K2, K3]])], "defer"],
    ["the keys split over two records", [chosen([[K1]]), chosen([[K2]])], "defer"],
    ["the keys split over two slots", [chosen([[K1], [K2]])], "defer"],
  ];
  for (const [name, records, want] of ROWS) {
    const sid = W.newSid();
    L.put(sid, records);
    const before = W.raw(sid);
    const r = g0(sid, files, [K1, K2]);
    assert.strictEqual(r.g0, want, name);
    if (want === "pass") {
      assert.strictEqual(L.usedIds(sid).length, 1, `${name}: spent once`);
      assert.strictEqual(g0(sid, files, [K1, K2]).g0, "defer", `${name}: a rerun defers`);
    } else {
      assert.strictEqual(W.raw(sid), before, `${name}: nothing is spent`);
      for (const k of [K1, K2]) assert.ok(r.reason.includes(k), `${name}: the reason names ${k}`);
    }
  }
}

function listAnswerSlots() {
  const sid = W.newSid();
  const items = [W.item("Merged finding", undefined, [K1, K2]), W.item("Single finding", undefined, [K3]), W.item("Left finding")];
  W.prompt(sid, "show me the list");
  W.ask(sid, W.finalList(items), [items[0].label, items[1].label]);
  assert.strictEqual(g0(sid, scene("Left finding"), items[2].keys).g0, "confirm", "the item left out: confirm");
  assert.strictEqual(g0(sid, scene("Merged finding"), [K1, K2]).g0, "pass", "the merged item: pass");
  assert.strictEqual(g0(sid, scene("Single finding"), [K3]).g0, "pass", "spending one leaves the other");
  assert.strictEqual(g0(sid, scene("Merged finding"), [K1, K2]).g0, "defer", "the merged item is spent");
}

function noRecordFileIsMade() {
  const sid = W.newSid();
  assert.strictEqual(g0(sid, scene("Fileless finding"), [K1, K2]).g0, "defer", "no approval: defer");
  assert.ok(!fs.existsSync(W.fileOf(sid, W.APPROVAL)), "a run without approval creates no record file");
}

async function twoGates() {
  const sid = W.newSid();
  const files = scene("Race finding");
  W.prompt(sid, "/issue-create");
  const held = [await L.heldBeforeAppend(sid, files), await L.heldBeforeAppend(sid, files)];
  const results = await Promise.all(held.map((h) => h.resume()));
  assert.deepStrictEqual(results.map((r) => r.g0).sort(), ["confirm", "pass"], "one command passes one gate");
  assert.strictEqual(g0(sid, files).g0, "confirm", "nothing is left for a third");
}

// duringJevWait(act) — runs act(sid) while Jev is asked about an approval in words, then lets Jev say yes.
async function duringJevWait(act) {
  const sid = W.newSid();
  W.prompt(sid, "go on");
  W.ask(sid, W.confirmGate("Waiting finding"), "[hold] file it");
  const server = L.jev();
  fs.rmSync(`${server.log}.go`, { force: true });
  const before = L.requests().length;
  const seen = (marker) => L.requests().slice(before).some((r) => r.marker === marker);
  const inputId = W.promptId(sid);
  const words = W.rows(sid, "answer")[0].records[0].id;
  const files = scene("Waiting finding");
  const usable = () => W.usable(sid, W.claimTitle("Waiting finding")).map((r) => r.id);
  assert.deepStrictEqual(usable(), [words], "premise: the approval in words is usable before the wait");
  const running = L.startG0(sid, files, [], { jev: true });
  await L.waitUntil(() => seen("hold"), running, "the Jev query");
  act(sid);
  fs.writeFileSync(`${server.log}.go`, "");
  const r = await running.done;
  const judged = running.judgments().map((j) => [j.point, j.jev && j.jev.status, JSON.stringify(j.final).includes('"approved"'), j.fallback_reason || null]);
  assert.deepStrictEqual(judged, [["filing-instruction", "ok", true, null]], "this gate received Jev's yes, not a timeout");
  assert.strictEqual(r.unjudged, false, "and does not call the text unjudged");
  // A failed consumption may leave a used row, so only what a later gate can do with the words counts.
  assert.ok(!usable().includes(words), "the approval in words is no longer usable");
  let again;
  const queries = L.asked(() => { again = g0(sid, files, [], { jev: true }); });
  assert.strictEqual(again.g0, "confirm", "a later gate does not pass on it either");
  assert.ok(!queries.some((q) => q.marker === "hold"), "and does not ask Jev about the voided words");
  return { g0: r.g0, sameInput: W.promptId(sid) === inputId };
}
async function promptDuringJevWait() {
  const r = await duringJevWait((sid) => W.prompt(sid, "please stop"));
  assert.deepStrictEqual(r, { g0: "confirm", sameInput: false }, "a new user input during the wait voids the approval");
}
async function refusalDuringJevWait() {
  const r = await duringJevWait((sid) => W.ask(sid, W.confirmGate("Waiting finding"), "Do not file it"));
  assert.deepStrictEqual(r, { g0: "confirm", sameInput: true }, "a dialog refused during the wait voids the older words, with the input unchanged");
}

async function lateUsedAppend() {
  const sid = W.newSid();
  const files = scene("Late finding");
  W.prompt(sid, "/issue-create");
  const held = await L.heldBeforeAppend(sid, files);
  W.prompt(sid, "/issue-create");
  assert.strictEqual((await held.resume()).g0, "confirm", "the held gate spent an approval of the old input");
  assert.strictEqual(g0(sid, files).g0, "pass", "the approval of the new input is still there");
}

function usedAppendFailure() {
  const sid = W.newSid();
  const files = scene("Unwritable finding");
  W.prompt(sid, "/issue-create");
  assert.strictEqual(g0(sid, files, [], { gates: L.failingAppend() }).g0, "confirm", "consumption cannot be recorded: no pass");
  assert.strictEqual(g0(sid, files).g0, "pass", "once it can be recorded, the approval passes");
}

// --- the keys of a finding ---------------------------------------------------------------------
function wrongFindingKey() {
  const sid = W.newSid();
  W.prompt(sid, "go on");
  W.ask(sid, W.confirmGate("Finding A", { findingKeys: [K2] }), "File it");
  assert.strictEqual(g0(sid, scene("Finding B"), [K2]).g0, "confirm", "B: its key was attached to A's dialog, never shown");
  assert.strictEqual(g0(sid, scene("Finding A")).g0, "pass", "A: the title the user saw");
}

function shownTitleWithKeys() {
  for (const keys of [[K1], [K1, K2]]) {
    const sid = W.newSid();
    W.prompt(sid, "go on");
    W.ask(sid, W.confirmGate("Shown finding", { findingKeys: keys }), "File it");
    assert.strictEqual(g0(sid, scene("Shown finding"), keys).g0, "pass", `${keys.length} finding key(s): pass`);
    assert.notStrictEqual(g0(sid, scene("Shown finding"), keys).g0, "pass", `${keys.length} finding key(s): only once`);
  }
}

function missingClaim() {
  const files = { review: scene("Claimless finding").review };
  const answered = W.newSid();
  W.prompt(answered, "go on");
  W.ask(answered, W.confirmGate("Claimless finding"), "File it");
  assert.strictEqual(g0(answered, files).g0, "confirm", "no --claim: a title approval cannot be matched");
  assert.deepStrictEqual(L.usedIds(answered), [], "and is not spent");
  const command = W.newSid();
  W.prompt(command, "/issue-create");
  assert.strictEqual(g0(command, files).g0, "pass", "no --claim: /issue-create passes");
}

// --- HIGH --------------------------------------------------------------------------------------
function highSpendsFirst() {
  const sid = W.newSid();
  const files = L.highAuto("High finding");
  W.prompt(sid, "/issue-create");
  assert.strictEqual(g0(sid, files).g0, "pass", "pass");
  assert.strictEqual(L.usedIds(sid).length, 1, "the approval is spent although the auto condition holds");
  assert.strictEqual(g0(sid, files).g0, "pass", "with no approval left the auto condition still passes");
}

// unjudgedText(files, want) — one text whose Jev query times out.
function unjudgedText(files) {
  const sid = W.newSid();
  W.prompt(sid, "go on");
  W.ask(sid, W.confirmGate("High finding"), "[slow] file it");
  let r;
  const queries = L.asked(() => { r = g0(sid, files, [], L.TIMES_OUT); });
  assert.deepStrictEqual(queries.map((q) => q.marker).slice(0, 1), ["slow"], "Jev was asked and did not reply");
  return r;
}
function highUnjudgedPasses() {
  const r = unjudgedText(L.highAuto("High finding"));
  assert.strictEqual(r.g0, "pass", "an unanswered Jev query does not stop the auto pass");
  assert.strictEqual(r.unjudged, false, "a pass prints no text: unjudged");
}

function failedAppend(files) {
  const sid = W.newSid();
  W.prompt(sid, "/issue-create");
  return g0(sid, files, [], { gates: L.failingAppend() });
}
async function lostRace(files) {
  const sid = W.newSid();
  W.prompt(sid, "/issue-create");
  const held = await L.heldBeforeAppend(sid, files);
  assert.strictEqual(g0(sid, files).g0, "pass", "the other gate takes the approval");
  return held.resume();
}
async function highConsumptionFails() {
  const files = L.highAuto("High finding");
  assert.strictEqual(failedAppend(files).g0, "pass", "used row not writable: pass");
  assert.strictEqual((await lostRace(files)).g0, "pass", "another gate was first: pass");
}
async function highNeedsApproval() {
  const files = L.highNoEvidence("High finding");
  assert.strictEqual(g0(W.newSid(), files).g0, "confirm", "no approval: confirm");
  const text = unjudgedText(files);
  assert.strictEqual(text.g0, "confirm", "unanswered Jev query: confirm");
  assert.strictEqual(text.unjudged, true, "and says the text was not judged");
  assert.strictEqual(failedAppend(files).g0, "confirm", "used row not writable: confirm");
  assert.strictEqual((await lostRace(files)).g0, "confirm", "another gate was first: confirm");
}

function unreadableClaim() {
  const { review } = L.highAuto("High finding");
  const broken = L.newPath("broken.json");
  fs.writeFileSync(broken, "{ not json");
  for (const [name, claim] of [["no such file", L.newPath("absent.json")], ["broken JSON", broken]]) {
    const sid = W.newSid();
    W.prompt(sid, "/issue-create");
    assert.strictEqual(g0(sid, { claim, review }).g0, "confirm", `${name}: confirm`);
    assert.deepStrictEqual(L.usedIds(sid), [], `${name}: the approval is not spent`);
    assert.strictEqual(g0(sid, scene("High finding")).g0, "pass", `${name}: it passes with a readable claim`);
  }
}

module.exports = {
  consumptionOrder, ownApprovalLeavesUnscoped, expiry, keySets, listAnswerSlots, noRecordFileIsMade, twoGates,
  promptDuringJevWait, refusalDuringJevWait, lateUsedAppend, usedAppendFailure,
  wrongFindingKey, shownTitleWithKeys, missingClaim, highSpendsFirst, highUnjudgedPasses, highConsumptionFails, highNeedsApproval, unreadableClaim,
};
