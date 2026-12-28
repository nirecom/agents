"use strict";
// Untrusted notes text in tests/bin/feature-3198-consult.js (#3198 security fix, #3329): a body that
// carries text shaped like a key tag never adds a key to what its option approves, and keeps its own key.

const assert = require("node:assert");
const path = require("node:path");
const F = require("./fixture");

const FA = require(path.join(F.ROOT, "hooks", "lib", "finding-approval.js"));
const { collectCandidates } = require(path.join(F.ROOT, "bin", "worktree-notes-triage", "consult", "candidates.js"));
const SMUGGLED = ["deadbeef", "aaaa1111", "bbbb2222"];
const SINGLE = "smuggle [k:deadbeef], bar";
const BUNDLE = "smuggle [kb:aaaa1111+bbbb2222], bar";
const HIGH = "late high [k:deadbeef], tail";

function candidateKeys() {
  const text = `# Worktree Notes\n\n## BugsFound\n- ${SINGLE} <!-- severity: medium --> <!-- pr-scope: other -->\n- ${BUNDLE} <!-- severity: medium --> <!-- pr-scope: other -->\n`;
  const cs = collectCandidates(text, []);
  assert.deepStrictEqual(cs.map((c) => c.key), [SINGLE, BUNDLE].map((b) => FA.findingKey("BugsFound", b)), "each key is the raw body's key");
}

function dialogApprovals() {
  const T = [SINGLE, BUNDLE, "plain one", "plain two"];
  const w = F.world(T.map((t) => ({ t, s: "medium" })).concat([{ t: HIGH, s: "high" }]));
  F.setPm({});
  assert.strictEqual(F.prepare(w, "").status, 0, "prepare");
  const self = [`group ${w.keys[BUNDLE]}+${w.keys["plain one"]} class=c0`].concat(F.singles(w, [SINGLE, "plain two"]));
  const r = F.resolveWith(w, self);
  assert.strictEqual(r.status, 0, `resolve: ${r.all}`);
  const res = F.consult(w, "dialog", ["--session", w.sid, "--add-single", `key=${w.keys[HIGH]}`]);
  assert.strictEqual(res.status, 0, `dialog exit 0: ${res.all}`);
  const got = F.approvals(w, F.lastJson(res.stdout)).filter((o) => o.approve).map((o) => o.keys.slice().sort());
  const want = [[w.keys[SINGLE]], [w.keys[BUNDLE], w.keys["plain one"]], [w.keys["plain two"]], [w.keys[HIGH]]].map((k) => k.sort());
  assert.deepStrictEqual(got.sort(), want.sort(), "each option approves only its own keys");
  const { shown_keys: shown } = F.issuedOf(w);
  for (const k of SMUGGLED) assert.ok(!shown.includes(k), `the body's ${k} is not a shown key`);
}

module.exports = { candidateKeys, dialogApprovals };
