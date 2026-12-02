"use strict";
// dialog cases of tests/bin/feature-3198-consult.js: --add-single, the 16 cap after merging,
// the 4x4 layout, the no-file option, labels and the bundle tag.
// Assumed output: one JSON line { questions: [{ header, question, multiSelect, options: [{ label,
// description }] }], overflow: [...] } (the AskUserQuestion shape).

const assert = require("node:assert");
const path = require("node:path");
const F = require("./fixture");

const tagOf = (label) => (/\[(k|kb):[^\]]*\]/.exec(label) || [""])[0];

function layoutOk(d, what) {
  const qs = F.questions(d);
  assert.ok(qs.length >= 1 && qs.length <= 4, `${what}: 1..4 questions (${qs.length})`);
  for (const q of qs) {
    const n = (q.options || []).length;
    assert.ok(n >= 2 && n <= 4, `${what}: each question has 2..4 options (${n})`);
    assert.ok(typeof q.header === "string" && q.header.length >= 1 && q.header.length <= 12, `${what}: header <= 12 chars: ${q.header}`);
  }
  for (const o of F.allOptions(d)) assert.ok(o.label.length <= 80, `${what}: label <= 80 chars: ${o.label}`);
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

function addSingleGoesLast() {
  const T = titles(3, "add");
  const w = prepared(T.map((t) => ({ t, s: "medium" })).concat([{ t: "deferred high", s: "high" }]), (x) => F.singles(x, T));
  const hk = w.keys["deferred high"];
  const d = dialog(w, [hk]);
  layoutOk(d, "add-single");
  const opts = F.allOptions(d);
  assert.strictEqual(opts.length, 4, "three candidates + one added HIGH");
  assert.strictEqual(tagOf(opts[opts.length - 1].label), `[k:${hk}]`, `the added HIGH is the last option, single [k:]: ${opts[opts.length - 1].label}`);
}

function capCountsAfterMerge() {
  const T = titles(18, "cap");
  const pairs = (x) => [0, 2, 4, 6].map((i) => `group ${x.keys[T[i]]}+${x.keys[T[i + 1]]} class=c${i}`).concat(F.singles(x, T.slice(8)));
  const w = prepared(T.map((t) => ({ t, s: "medium" })), pairs);
  const d = dialog(w, []);
  layoutOk(d, "merged");
  assert.strictEqual(F.allOptions(d).length, 14, "18 candidates in 4 bundles + 10 singles = 14 options");
  assert.strictEqual((d.overflow || []).length, 0, "nothing overflows after merging");
  const covered = F.allOptions(d).map((o) => o.label).join(" ");
  for (const t of T) assert.ok(covered.includes(w.keys[t]), `${t} is reachable`);
  const { bundleTag } = require(path.join(F.ROOT, "hooks", "lib", "finding-approval.js"));
  const b = F.allOptions(d).find((o) => tagOf(o.label).startsWith("[kb:"));
  assert.ok(b, "a bundle option exists");
  const keys = tagOf(b.label).slice(4, -1).split("+");
  assert.strictEqual(tagOf(b.label), bundleTag(keys), "[kb:] equals bundleTag(keys)");
  const w2 = prepared(T.map((t) => ({ t, s: "medium" })), (x) => F.singles(x, T));
  const d2 = dialog(w2, []);
  layoutOk(d2, "unmerged");
  assert.strictEqual(F.allOptions(d2).length, 16, "18 singles: 16 options");
  assert.strictEqual((d2.overflow || []).length, 2, "18 singles: 2 overflow");
}

function lonelyOptionGetsNoFile() {
  const w = prepared([{ t: "only one", s: "medium" }], (x) => F.singles(x, ["only one"]));
  const d = dialog(w, []);
  layoutOk(d, "one option");
  const opts = F.allOptions(d);
  assert.strictEqual(opts.length, 2, "one candidate + a no-file option");
  assert.strictEqual(opts.filter((o) => tagOf(o.label) === "").length, 1, "exactly one option carries no key tag");
}

function alwaysShown() {
  const T = ["gone one", "gone two"];
  const w = prepared(T.map((t) => ({ t, s: "medium" })).concat([{ t: "kept high", s: "high" }]), (x) => T.map((t) => `exclude ${x.keys[t]} basis=not-defect`));
  const d = dialog(w, [w.keys["kept high"]]);
  layoutOk(d, "all excluded");
  assert.ok(F.allOptions(d).some((o) => tagOf(o.label) === `[k:${w.keys["kept high"]}]`), "all excluded: the added HIGH is still shown");
  const w2 = F.world([{ t: "no reply a", s: "medium" }, { t: "no reply b", s: "medium" }]);
  F.setPm({ 12: { tag: F.PM_TAG, session_id: F.PM_SID } });
  const p2 = F.prepare(w2, "12");
  assert.strictEqual(p2.status, 0, `prepare (PM present): ${p2.all}`);
  assert.strictEqual(F.resolveWith(w2, F.singles(w2, ["no reply a", "no reply b"])).status, 0, "resolve without a reply");
  assert.strictEqual(F.allOptions(dialog(w2, [])).length, 2, "no PM reply: the dialog is still shown");
}

function longLabel() {
  const long = `long ${"x".repeat(150)}`;
  const w = prepared([{ t: long, s: "medium" }, { t: "short", s: "medium" }], (x) => F.singles(x, [long, "short"]));
  const o = F.allOptions(dialog(w, [])).find((x) => x.label.includes(w.keys[long]));
  assert.ok(o && o.label.length <= 80 && o.label.endsWith(`[k:${w.keys[long]}]`), `a long title is cut before the tag: ${o && o.label}`);
}

module.exports = { addSingleGoesLast, capCountsAfterMerge, lonelyOptionGetsNoFile, alwaysShown, longLabel };
