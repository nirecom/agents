"use strict";
// Bodies of the cases about what the user wrote, of tests/bin/feature-3329-filing-gate.js.
// lang-check: ignore -- Japanese strings are test inputs standing for what a user writes.

const assert = require("node:assert");
const L = require("./lib");
const { W, scene, g0 } = L;

const LONG = "x".repeat(4100);
const YES = "[p=0.97] yes, file it";
const JEV = { jev: true };

function laterTextsForOthers() {
  const sid = W.newSid();
  W.prompt(sid, "go on");
  W.ask(sid, W.confirmGate("Finding A"), YES);
  for (const t of ["Finding B", "Finding C", "Finding D"]) W.ask(sid, W.confirmGate(t), `[p=0.02] not ${t}`);
  const b = g0(sid, scene("Finding B"), [], JEV);
  assert.deepStrictEqual([b.g0, b.unjudged], ["confirm", false], "B was refused, by a judgment");
  assert.strictEqual(g0(sid, scene("Finding A"), [], JEV).g0, "pass", "A stays approved after answers about B, C and D");
}

function listText() {
  const sid = W.newSid();
  const items = [W.item("List one"), W.item("List two")];
  W.ask(sid, W.finalList(items), "[p=0.97] file both of them");
  const queries = L.asked(() => {
    assert.strictEqual(g0(sid, scene("Never shown"), W.item("Never shown").keys, JEV).g0, "confirm", "a finding the list did not show");
  });
  assert.strictEqual(queries.length, 0, "Jev is not asked about a finding the list did not show");
  for (const it of items) assert.strictEqual(g0(sid, scene(it.title), it.keys, JEV).g0, "pass", `${it.title}: pass`);
  for (const it of items) assert.strictEqual(g0(sid, scene(it.title), it.keys, JEV).g0, "confirm", `${it.title}: once each`);
}

// Both orders: Jev's yes about the item to file must not carry over to the item left out.
function mixedListText() {
  const [one, two] = [W.item("List one"), W.item("List two")];
  const WANT = new Map([[one, ["pass", false, 1]], [two, ["confirm", false, 1]]]);
  for (const order of [[two, one], [one, two]]) {
    const sid = W.newSid();
    W.ask(sid, W.finalList([one, two]), "[yes=List one] file List one, leave List two out");
    const run = (it) => {
      let r;
      const queries = L.asked(() => { r = g0(sid, scene(it.title), it.keys, JEV); });
      return [r.g0, r.unjudged, queries.length];
    };
    const name = `${order[0].title} first`;
    for (const it of order) assert.deepStrictEqual(run(it), WANT.get(it), `${name}: ${it.title} is asked about once, on its own`);
    assert.deepStrictEqual(run(one), ["confirm", false, 0], `${name}: the item to file passes only once`);
    assert.strictEqual(L.usedIds(sid).length, 1, `${name}: one slot of the text is spent`);
  }
}

// A merged item answered in words is approved for its whole key set, once; the item left out is not.
function mergedListText() {
  const [K1, K2, K3] = ["a1a1b2b2", "c3c3d4d4", "e5e5f6f6"];
  const sid = W.newSid();
  const left = W.item("Left finding");
  W.ask(sid, W.finalList([W.item("Merged finding", undefined, [K1, K2]), left]), "[yes=Merged finding] file the merged one, leave the other out");
  const run = (title, keys) => {
    let r;
    const queries = L.asked(() => { r = g0(sid, scene(title), keys, JEV); });
    return [r.g0, r.unjudged, queries.length];
  };
  const before = W.raw(sid);
  // The claims carry another title, so that only the keys can match the merged item.
  assert.deepStrictEqual(run("Partial finding", [K1]), ["confirm", false, 0], "one key of the merged item: not asked, no pass");
  assert.deepStrictEqual(run("Partial finding", [K1, K2, K3]), ["defer", false, 0], "one key too many: not asked, no pass");
  assert.strictEqual(W.raw(sid), before, "neither spends anything");
  assert.deepStrictEqual(run("Left finding", left.keys), ["confirm", false, 1], "the item left out: judged and refused");
  assert.deepStrictEqual(run("Merged finding", [K2, K1]), ["pass", false, 1], "the exact set, in any order: pass");
  assert.deepStrictEqual(run("Merged finding", [K1, K2]), ["defer", false, 0], "only once");
  assert.deepStrictEqual(run("Left finding", left.keys), ["confirm", false, 1], "the item left out is still refused");
  assert.strictEqual(L.usedIds(sid).length, 1, "one slot of the text is spent");
}

function choiceWithRefusal() {
  const sid = W.newSid();
  const entry = W.confirmGate("Doubted finding");
  W.prompt(sid, "go on");
  W.ask(sid, entry, "File it", { notes: { [W.questionOf(entry)]: "[p=0.02] やはり起票しないで" } });
  let r;
  const queries = L.asked(() => { r = g0(sid, scene("Doubted finding"), [], JEV); });
  assert.deepStrictEqual([r.g0, r.unjudged], ["confirm", false], "the note overrules the chosen option");
  assert.strictEqual(queries.length, 1, "Jev reads the choice and the note as one text");
  assert.ok(queries[0].body.includes("やはり起票しないで") && queries[0].body.includes("File it"), "both are in the query");
}

// Two texts about one finding, neither voided, cannot come out of the hooks; the rows are hand-written.
function unjudgedNewer() {
  for (const [name, newer, order, opts] of [
    ["not confident", L.said("Kept finding", "[p=0.6] perhaps"), ["p=0.6", "p=0.97"], JEV],
    ["timeout", L.said("Kept finding", "[slow] hm"), ["slow", "p=0.97"], L.TIMES_OUT],
    ["too long", L.said("Kept finding", undefined, { too_long: true }), ["p=0.97"], JEV],
  ]) {
    const sid = W.newSid();
    const [older] = L.put(sid, [L.said("Kept finding", YES, { ageMs: 60000 }), newer]);
    let r;
    const queries = L.asked(() => { r = g0(sid, scene("Kept finding"), [], opts); });
    const asked = queries.map((q) => q.marker).filter((m, i, all) => m !== all[i - 1]);
    assert.deepStrictEqual(asked, order, `${name}: the newer text is asked about first, one text per query`);
    assert.strictEqual(r.g0, "pass", `${name}: the older approval passes`);
    assert.strictEqual(r.unjudged, false, `${name}: no text: unjudged on a pass`);
    assert.deepStrictEqual(L.usedIds(sid), [older], `${name}: the older text is the one spent`);
  }
}

// A text to the confirm gate is limited to B, so it is never asked about for A. A text to the
// blocking-file dialog is limited to no finding, so it may be asked about, but must not stop A.
function otherTextsDoNotBlock() {
  const many = Array.from({ length: 5 }, (_, i) => `B-TEXT ${i} ${"y".repeat(3500)}`);
  for (const [name, entry, onlyB] of [["confirm-gate", () => W.confirmGate("Finding B"), true], ["blocking-file", () => W.blockingFile("Finding B"), false]]) {
    for (const [size, texts] of [["over 4,000 characters", [`B-TEXT ${LONG}`]], ["over 16,000 in total", many]]) {
      const sid = W.newSid();
      W.prompt(sid, "go on");
      W.ask(sid, W.confirmGate("Finding A"), YES);
      const approvalOfA = W.recordsOf(sid).pop().id;
      for (const t of texts) W.ask(sid, entry(), t);
      let r;
      const queries = L.asked(() => { r = g0(sid, scene("Finding A"), [], JEV); });
      assert.strictEqual(r.g0, "pass", `${name}, ${size}: A passes`);
      assert.deepStrictEqual(L.usedIds(sid), [approvalOfA], `${name}, ${size}: A's approval text is the one spent`);
      if (!onlyB) continue;
      assert.strictEqual(queries.length, 1, `${name}, ${size}: one query, about A's text`);
      assert.ok(!queries[0].body.includes("B-TEXT"), `${name}, ${size}: B's text is not sent`);
    }
  }
}

function unjudgedReasons() {
  const ROWS = [
    ["Jev off", "yes, file it", {}],
    ["Jev fails", "[http500] file it", JEV],
    ["Jev times out", "[slow] file it", L.TIMES_OUT],
    ["not confident", "[p=0.6] file it", JEV],
    ["too long", `[p=0.97] ${LONG}`, JEV],
  ];
  for (const [name, text, opts] of ROWS) {
    const sid = W.newSid();
    W.prompt(sid, "go on");
    W.ask(sid, W.confirmGate("Unread finding"), text);
    const r = g0(sid, scene("Unread finding"), [], opts);
    assert.strictEqual(r.g0, "confirm", `${name}: confirm`);
    assert.strictEqual(r.unjudged, true, `${name}: text: unjudged`);
    assert.deepStrictEqual(L.usedIds(sid), [], `${name}: nothing is spent`);
  }
}

function plainPrompt() {
  const files = scene("Prompt finding");
  const yes = W.newSid();
  W.prompt(yes, YES);
  assert.strictEqual(g0(yes, files, [], JEV).g0, "pass", "an approval written as a plain prompt passes");
  const untitled = W.newSid();
  W.prompt(untitled, YES);
  let r;
  const queries = L.asked(() => { r = g0(untitled, { review: files.review }, [], JEV); });
  assert.deepStrictEqual([r.g0, r.unjudged, queries.length], ["confirm", true, 0], "no title to ask about: not judged, not asked");
}

function refusalIsJudged() {
  const sid = W.newSid();
  W.prompt(sid, "go on");
  W.ask(sid, W.confirmGate("Refused finding"), "[p=0.02] do not file it");
  let r;
  const queries = L.asked(() => { r = g0(sid, scene("Refused finding"), [], JEV); });
  assert.deepStrictEqual([r.g0, r.unjudged, queries.length], ["confirm", false, 1], "a clear no is a judgment");
}

function onlyOtherTexts() {
  const sid = W.newSid();
  W.ask(sid, W.confirmGate("Finding B"), "yes, file it");
  const r = g0(sid, scene("Finding A"));
  assert.deepStrictEqual([r.g0, r.unjudged], ["confirm", false], "a text about B says nothing about A");
  assert.strictEqual(g0(sid, scene("Finding B")).unjudged, true, "for B itself it is an unjudged text");
}

function highDeferStays() {
  const files = L.highUnjudged("Deferred finding");
  const key = ["a1a1b2b2"];
  const plain = g0(W.newSid(), files, key);
  assert.deepStrictEqual([plain.g0, plain.unjudged], ["defer", false], "no text: defer");
  const sid = W.newSid();
  W.prompt(sid, "go on");
  W.ask(sid, W.confirmGate("Deferred finding"), "yes, file it");
  const r = g0(sid, files, key);
  assert.deepStrictEqual([r.g0, r.unjudged], ["defer", true], "an unjudged text keeps the defer");
}

// The stand-in's approving marker sits in the context, so any query it got would be answered "yes".
function emptyTextIsNotAsked() {
  const context = "[p=0.97] Shall I file it?";
  const typed = (text) => (sid) => W.prompt(sid, text, W.transcript([W.T.user("check"), W.T.say(context)]));
  const ROWS = [
    ["recorded by the hook", typed("<ide_selection>\nx </ide_selection>\ny\n</ide_selection>\nz"), false],
    ["whitespace only", (sid) => L.put(sid, [L.said("Empty finding", " \n\t ", { context })]), false],
    ["control: typed words", typed("yes"), true],
  ];
  for (const [name, record, approved] of ROWS) {
    const sid = W.newSid();
    record(sid);
    let r;
    const queries = L.asked(() => { r = g0(sid, scene("Empty finding"), [], JEV); });
    assert.deepStrictEqual([r.g0, queries.length, L.usedIds(sid).length], approved ? ["pass", 1, 1] : ["confirm", 0, 0], name);
  }
}

module.exports = {
  laterTextsForOthers, listText, mixedListText, mergedListText, choiceWithRefusal, unjudgedNewer, otherTextsDoNotBlock,
  unjudgedReasons, plainPrompt, refusalIsJudged, onlyOtherTexts, highDeferStays, emptyTextIsNotAsked,
};
