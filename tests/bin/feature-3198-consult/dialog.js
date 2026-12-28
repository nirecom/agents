"use strict";
// dialog cases of tests/bin/feature-3198-consult.js: --add-single, the 16 cap after merging,
// the 4x4 layout, the no-file option, labels and the approvals of the issued record (#3329).
// Assumed output: one JSON line { questions: [{ header, question, multiSelect, options: [{ label,
// description }] }], overflow: [...] } (the AskUserQuestion shape).

const assert = require("node:assert");
const fs = require("node:fs");
const F = require("./fixture");

function layoutOk(d, what) {
  const qs = F.questions(d);
  assert.ok(qs.length >= 1 && qs.length <= 4, `${what}: 1..4 questions (${qs.length})`);
  for (const q of qs) {
    const n = (q.options || []).length;
    assert.ok(n >= 2 && n <= 4, `${what}: each question has 2..4 options (${n})`);
    assert.ok(typeof q.header === "string" && q.header.length >= 1 && q.header.length <= 12, `${what}: header <= 12 chars: ${q.header}`);
  }
  for (const o of F.allOptions(d)) {
    assert.ok(o.label.length <= 80, `${what}: label <= 80 chars: ${o.label}`);
    assert.ok(!/\[kb?:/.test(o.label), `${what}: no key tag in a label: ${o.label}`);
  }
}
function dialog(w, adds) {
  const args = ["--session", w.sid];
  for (const k of adds || []) args.push("--add-single", `key=${k}`);
  const res = F.consult(w, "dialog", args);
  assert.strictEqual(res.status, 0, `dialog exit 0: ${res.all}`);
  return F.lastJson(res.stdout);
}
function prepared(entries, selfOf) {
  const w = F.world(entries);
  F.setPm({});
  const p = F.prepare(w, "");
  assert.strictEqual(p.status, 0, `prepare: ${p.all}`);
  const r = F.resolveWith(w, selfOf(w));
  assert.strictEqual(r.status, 0, `resolve: ${r.all}`);
  return w;
}
const titles = (n, p) => Array.from({ length: n }, (_v, i) => `${p} item ${String(i + 1).padStart(2, "0")}`);
const sorted = (keys) => keys.slice().sort();

function addSingleGoesLast() {
  const T = titles(3, "add");
  const w = prepared(T.map((t) => ({ t, s: "medium" })).concat([{ t: "deferred high", s: "high" }]), (x) => F.singles(x, T));
  const hk = w.keys["deferred high"];
  const d = dialog(w, [hk]);
  layoutOk(d, "add-single");
  const opts = F.approvals(w, d);
  assert.strictEqual(opts.length, 4, "three candidates + one added HIGH");
  const { approve, keys } = opts[opts.length - 1];
  assert.deepStrictEqual({ approve, keys }, { approve: true, keys: [hk] }, "the added HIGH is the last option and approves its own key");
}

function capCountsAfterMerge() {
  const T = titles(18, "cap");
  const pairs = (x) => [0, 2, 4, 6].map((i) => `group ${x.keys[T[i]]}+${x.keys[T[i + 1]]} class=c${i}`).concat(F.singles(x, T.slice(8)));
  const w = prepared(T.map((t) => ({ t, s: "medium" })), pairs);
  const d = dialog(w, []);
  layoutOk(d, "merged");
  const opts = F.approvals(w, d);
  assert.strictEqual(opts.length, 14, "18 candidates in 4 bundles + 10 singles = 14 options");
  assert.strictEqual((d.overflow || []).length, 0, "nothing overflows after merging");
  assert.deepStrictEqual(sorted(opts.flatMap((o) => o.keys)), sorted(T.map((t) => w.keys[t])), "every candidate is approved by exactly one option");
  const bundles = opts.filter((o) => o.keys.length > 1).map((o) => sorted(o.keys).join("+"));
  assert.deepStrictEqual(sorted(bundles), sorted([0, 2, 4, 6].map((i) => sorted([w.keys[T[i]], w.keys[T[i + 1]]]).join("+"))), "a bundle option approves its whole key set");
  const issued = F.issuedOf(w);
  assert.deepStrictEqual(sorted(issued.shown_keys), sorted(T.map((t) => w.keys[t])), "every shown item is in shown_keys");
  assert.deepStrictEqual([issued.dialog_id, issued.records_approval], ["notes-promotion.final-list", true], "the record names the final list");
  const w2 = prepared(T.map((t) => ({ t, s: "medium" })), (x) => F.singles(x, T));
  const d2 = dialog(w2, []);
  layoutOk(d2, "unmerged");
  assert.strictEqual(F.allOptions(d2).length, 16, "18 singles: 16 options");
  assert.strictEqual((d2.overflow || []).length, 2, "18 singles: 2 overflow");
  assert.strictEqual(F.issuedOf(w2).shown_keys.length, 16, "an overflowed item was not shown");
}

function lonelyOptionGetsNoFile() {
  const w = prepared([{ t: "only one", s: "medium" }], (x) => F.singles(x, ["only one"]));
  const d = dialog(w, []);
  layoutOk(d, "one option");
  const opts = F.approvals(w, d);
  assert.strictEqual(opts.length, 2, "one candidate + a no-file option");
  assert.deepStrictEqual(opts.map(({ approve, keys }) => ({ approve, keys })), [{ approve: true, keys: [w.keys["only one"]] }, { approve: false, keys: null }], "the no-file option approves nothing");
}

function alwaysShown() {
  const T = ["gone one", "gone two"];
  const w = prepared(T.map((t) => ({ t, s: "medium" })).concat([{ t: "kept high", s: "high" }]), (x) => T.map((t) => `exclude ${x.keys[t]} basis=not-defect`));
  const d = dialog(w, [w.keys["kept high"]]);
  layoutOk(d, "all excluded");
  assert.deepStrictEqual(F.approvals(w, d).filter((o) => o.approve).map((o) => o.keys), [[w.keys["kept high"]]], "all excluded: the added HIGH is still shown");
  const w2 = F.world([{ t: "no reply a", s: "medium" }, { t: "no reply b", s: "medium" }]);
  F.setPm({ 12: F.OWNER });
  const p2 = F.prepare(w2, "12");
  assert.strictEqual(p2.status, 0, `prepare (PM present): ${p2.all}`);
  assert.strictEqual(F.resolveWith(w2, F.singles(w2, ["no reply a", "no reply b"])).status, 0, "resolve without a reply");
  assert.strictEqual(F.allOptions(dialog(w2, [])).length, 2, "no PM reply: the dialog is still shown");
}

function longLabel() {
  const long = `long ${"x".repeat(150)}`;
  const twin = `${long} but another tail`;
  const w = prepared([long, twin, "short"].map((t) => ({ t, s: "medium" })), (x) => F.singles(x, [long, twin, "short"]));
  const d = dialog(w, []);
  layoutOk(d, "long titles");
  const opts = F.approvals(w, d);
  assert.strictEqual(new Set(opts.map((o) => o.label)).size, opts.length, `titles cut to the same text get different labels: ${JSON.stringify(opts.map((o) => o.label))}`);
  for (const t of [long, twin]) {
    const own = opts.filter((o) => o.keys && o.keys.includes(w.keys[t]));
    assert.ok(own.length === 1 && own[0].label.startsWith("long x"), `the cut label still opens with its title: ${JSON.stringify(own)}`);
  }
}

function unwritableIssuedRecord() {
  const w = prepared([{ t: "first", s: "medium" }, { t: "second", s: "medium" }], (x) => F.singles(x, ["first", "second"]));
  fs.mkdirSync(F.issuedPath(w), { recursive: true });
  const res = F.consult(w, "dialog", ["--session", w.sid]);
  assert.notStrictEqual(res.status, 0, "the issued record cannot be written: non-zero exit");
  assert.ok(!res.stdout.includes('"questions"'), `and no dialog to show: ${res.stdout}`);
}

// The caller of the dialog gets the chosen label only, so the label alone must lead to the arguments.
function selectionsMapLabels() {
  const long = `long ${"x".repeat(150)}`;
  const T = [long, `${long} but another tail`, "pair one", "pair two", "plain"];
  const w = prepared(T.map((t) => ({ t, s: "medium" })).concat([{ t: "added high", s: "high" }]), (x) => [
    ...F.singles(x, [T[0], T[1], T[4]]), `group ${x.keys[T[2]]}+${x.keys[T[3]]} class=pair into=21`,
  ]);
  const lone = prepared([{ t: "only one", s: "medium" }], (x) => F.singles(x, ["only one"]));
  const many = titles(18, "sel");
  const over = prepared(many.map((t) => ({ t, s: "medium" })), (x) => F.singles(x, many));
  for (const [name, world, adds, count] of [["mixed", w, [w.keys["added high"]], 5], ["lone item", lone, [], 1], ["overflow", over, [], 16]]) {
    const d = dialog(world, adds);
    const items = F.approvals(world, d).filter((o) => o.approve);
    assert.strictEqual(items.length, count, `${name}: premise: the shown items`);
    assert.ok(Array.isArray(d.selections), `${name}: selections is an array`);
    assert.deepStrictEqual(d.selections.map((s) => Object.keys(s).sort()), items.map(() => ["issueCreateArgs", "label"]), `${name}: one entry per shown item`);
    assert.strictEqual(new Set(d.selections.map((s) => s.label)).size, count, `${name}: a label names one entry`);
    for (const { label, keys } of items) {
      const { issueCreateArgs: args } = d.selections.find((s) => s.label === label) || {};
      assert.ok(Array.isArray(args), `${name}: ${label} has its arguments`);
      const passed = args.filter((_a, i) => args[i - 1] === "--finding-key");
      assert.deepStrictEqual(sorted(passed), sorted(keys), `${name}: ${label} passes its own keys`);
    }
  }
}

module.exports = { selectionsMapLabels, addSingleGoesLast, capCountsAfterMerge, lonelyOptionGetsNoFile, alwaysShown, longLabel, unwritableIssuedRecord };
