"use strict";
// neutralize cases of tests/bin/feature-3198-consult.js (#3198 security fix): notes text that carries
// its own `[k:]` / `[kb:]` tag reaches the user-visible title and the dialog labels neutralized, so an
// answer of that label approves only the option's own keys; the entry's finding key is unchanged.

const assert = require("node:assert");
const path = require("node:path");
const F = require("./fixture");

const FA = require(path.join(F.ROOT, "hooks", "lib", "finding-approval.js"));
const { collectCandidates, displayTitle } = require(path.join(F.ROOT, "bin", "worktree-notes-triage", "consult", "candidates.js"));
const DIALOG = "notes-promotion.final-list";
const SMUGGLED = ["deadbeef", "aaaa1111", "bbbb2222"];
const SINGLE = "smuggle [k:deadbeef], bar";
const BUNDLE = "smuggle [kb:aaaa1111+bbbb2222], bar";
const HIGH = "late high [k:deadbeef], tail";

const noTagOpener = (s, what) => assert.ok(!/\[kb?:/.test(s), `${what}: no [k:/[kb: opener left: ${s}`);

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
  assert.strictEqual(F.prepare(w, "").status, 0, "prepare");
  const r = F.resolveWith(w, selfOf(w));
  assert.strictEqual(r.status, 0, `resolve: ${r.all}`);
  return w;
}

// collectCandidates / displayTitle: the title is neutralized; the key is still the raw body's key.
function candidateTitles() {
  for (const body of [SINGLE, BUNDLE]) {
    assert.strictEqual(displayTitle(body), FA.neutralizeTags(body), `displayTitle(${body})`);
    noTagOpener(displayTitle(body), "displayTitle");
  }
  const text = `# Worktree Notes\n\n## BugsFound\n- ${SINGLE} <!-- severity: medium --> <!-- pr-scope: other -->\n- ${BUNDLE} <!-- severity: medium --> <!-- pr-scope: other -->\n`;
  const cs = collectCandidates(text, []);
  assert.strictEqual(cs.length, 2, `two candidates: ${JSON.stringify(cs)}`);
  for (const [c, body] of [[cs[0], SINGLE], [cs[1], BUNDLE]]) {
    noTagOpener(c.title, "candidate title");
    assert.strictEqual(c.key, FA.findingKey("BugsFound", body), `${body}: the key is the raw body's key`);
    assert.notStrictEqual(c.key, FA.findingKey("BugsFound", FA.neutralizeTags(body)), `${body}: neutralizing does not re-key the entry`);
  }
}

// dialog / dialog --add-single: every label yields exactly its own keys, alone or joined as one answer.
function dialogLabels() {
  const T = [SINGLE, BUNDLE, "plain one", "plain two"];
  const w = prepared(T.map((t) => ({ t, s: "medium" })).concat([{ t: HIGH, s: "high" }]),
    (x) => [`group ${x.keys[BUNDLE]}+${x.keys["plain one"]} class=c0`].concat(F.singles(x, [SINGLE, "plain two"])));
  const hk = w.keys[HIGH];
  const opts = F.allOptions(dialog(w, [hk])).filter((o) => /\[kb?:[0-9a-f]/.test(o.label));
  const want = [[w.keys[SINGLE]], [w.keys[BUNDLE], w.keys["plain one"]], [w.keys["plain two"]], [hk]];
  assert.strictEqual(opts.length, want.length, `four tagged options: ${JSON.stringify(opts)}`);
  const got = opts.map((o) => FA.labelKeys(o.label, DIALOG).sort());
  assert.deepStrictEqual(got.slice().sort(), want.map((k) => k.slice().sort()).sort(), "each label yields only its own keys");
  for (const o of opts) assert.ok(!o.label.includes("[k:deadbeef]") && !o.label.includes("[kb:aaaa1111"), `body tag neutralized: ${o.label}`);
  const answer = FA.labelKeys(opts.map((o) => o.label).join(", "), DIALOG);
  for (const k of SMUGGLED) assert.ok(!answer.includes(k), `a joined answer never yields the body's key ${k}`);
  assert.deepStrictEqual(answer.sort(), [].concat(...want).sort(), "a joined answer yields exactly the options' keys");
}

module.exports = { candidateTitles, dialogLabels };
