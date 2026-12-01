"use strict";
// resolve cases of tests/bin/feature-3198-consult.js: self judgment, exclusion, grouping,
// precedence, reply verification, placement and the R8 consumed mark.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./fixture");

const M = ["m1 save drops CRLF", "m2 save rewrites BOM", "m3 index slow", "m4 index stale", "m5 log noisy", "m6 log lossy"];
const BASE = M.map((t) => ({ t, s: "medium" })).concat([{ t: "h1 crash on load", s: "high" }]);

// fresh(pm) -> a prepared world; pm=true makes #12 owned by one PM.
function fresh(pm) {
  const w = F.world(BASE);
  F.setPm(pm ? { 12: { tag: F.PM_TAG, session_id: F.PM_SID } } : {});
  F.setPeer({});
  F.resetLogs();
  const p = F.prepare(w, pm ? "12" : "");
  assert.strictEqual(p.status, 0, `prepare: ${p.all}`);
  w.k = M.map((t) => w.keys[t]);
  w.h = w.keys["h1 crash on load"];
  return w;
}
function ok(res, what) {
  assert.strictEqual(res.status, 0, `${what}: resolve exit 0 (${res.all})`);
  return F.lastJson(res.stdout);
}
const optionOf = (r, key) => (r.options || []).find((o) => [].concat(o.keys || []).includes(key));
const isSingle = (r, key) => { const o = optionOf(r, key); return !!o && [].concat(o.keys).length === 1; };
const sameOption = (r, a, b) => !!optionOf(r, a) && optionOf(r, a) === optionOf(r, b);
const excludedKeys = (r) => (r.excluded || []).map((e) => e.key);

function selfRequired() {
  const w = fresh(false);
  const none = F.consult(w, "resolve", ["--session", w.sid]);
  assert.strictEqual(none.status, 2, `no --self-file: exit 2 (${none.all})`);
  assert.strictEqual(none.stdout.trim(), "", "no --self-file: nothing on stdout");
  const part = F.resolveWith(w, [`single ${w.k[0]}`, `single ${w.k[1]}`]);
  assert.strictEqual(part.status, 2, `missing keys: exit 2 (${part.all})`);
  assert.strictEqual(part.stdout.trim(), "", "missing keys: nothing on stdout");
  for (const k of w.k.slice(2)) assert.ok(part.stderr.includes(k), `stderr lists unhandled ${k}: ${part.stderr}`);
  assert.ok(!part.stderr.includes(w.k[0]), "a handled key is not listed");
}

function selfGroupBecomesBundle() {
  const w = fresh(false);
  const r = ok(F.resolveWith(w, [`group ${w.k[0]}+${w.k[1]} class=save-encoding`].concat(F.singles(w, M.slice(2)))), "absent + self group");
  assert.ok(sameOption(r, w.k[0], w.k[1]), `self group is one option: ${JSON.stringify(r.options)}`);
  const o = optionOf(r, w.k[0]);
  assert.ok(/save-encoding/.test(o.description) && o.description.includes(M[0]) && o.description.includes(M[1]), `description names the class and member titles: ${o.description}`);
  assert.strictEqual(o.severity, "medium", "bundle severity is the members' max");
  for (const k of [w.k[0], w.k[1]]) assert.ok(F.argStr(o).includes(`--finding-key ${k}`), `issueCreateArgs carries ${k}: ${F.argStr(o)}`);
  for (const k of w.k.slice(2)) assert.ok(isSingle(r, k), `${k} stays single`);
}

function exclusionRules() {
  const w = fresh(true);
  const reply = { lines: [
    `exclude ${w.k[0]} basis=bogus-code`, `exclude ${w.k[1]}`, `exclude ${w.k[2]} basis=low-cosmetic`,
    `exclude ${w.h} basis=low-cosmetic`, `exclude ${w.k[3]} basis=not-defect see /etc/passwd ${F.PM_TAG}`,
  ] };
  const r = ok(F.resolveWith(w, F.singles(w, M), reply), "PM excludes");
  assert.ok(isSingle(r, w.k[0]) && !excludedKeys(r).includes(w.k[0]), "unknown basis: ignored, item stays");
  assert.ok(isSingle(r, w.k[1]) && !excludedKeys(r).includes(w.k[1]), "missing basis: ignored, item stays");
  const e = (r.excluded || []).find((x) => x.key === w.k[2]);
  assert.ok(e, `valid exclude recorded: ${JSON.stringify(r.excluded)}`);
  assert.deepStrictEqual([e.by, e.basis, e.title], ["pm", "low-cosmetic", M[2]], "excluded carries by / basis / title");
  assert.ok(Number.isInteger(e.lineNumber), "excluded carries the line number");
  assert.ok(!optionOf(r, w.k[2]), "an excluded key is not an option");
  assert.ok(!excludedKeys(r).includes(w.h) && !optionOf(r, w.h), "the HIGH (never sent) exclude is ignored");
  assert.ok((r.ignored || []).length >= 3, `ignored lists the dropped statements: ${JSON.stringify(r.ignored)}`);
  const line = String(r.reasonLine || "");
  assert.ok(line.length > 0, "reasonLine present");
  for (const bad of ["/etc/passwd", F.PM_TAG, w.notes, "see "]) assert.ok(!line.includes(bad), `reasonLine has no ${bad}: ${line}`);
  const w2 = fresh(false);
  const r2 = ok(F.resolveWith(w2, [`exclude ${w2.k[0]} basis=not-defect`].concat(F.singles(w2, M.slice(1)))), "self exclude");
  const e2 = (r2.excluded || []).find((x) => x.key === w2.k[0]);
  assert.ok(e2 && e2.by === "session" && e2.basis === "not-defect", `self exclude is by:session: ${JSON.stringify(r2.excluded)}`);
}

function groupingRules() {
  const w = fresh(false);
  const k = w.k;
  const r = ok(F.resolveWith(w, [`group ${k[0]}+${k[1]} class=io`, `group ${k[2]}+${k[3]} class=io`, `group ${k[4]}+${k[5]}`]), "self groups");
  assert.ok(sameOption(r, k[0], k[3]) && F.optKeys(optionOf(r, k[0])).length === 4, `same class + placement merge: ${JSON.stringify(r.options)}`);
  assert.ok(isSingle(r, k[4]) && isSingle(r, k[5]), "a group without class is ignored");
  const w2 = fresh(false);
  const r2 = ok(F.resolveWith(w2, [`group ${w2.k[0]}+${w2.k[1]} class=io into=21`, `group ${w2.k[2]}+${w2.k[3]} class=io`, `group ${w2.k[4]}+${w2.k[5]} class=Bad_Class`]), "split placement");
  assert.ok(sameOption(r2, w2.k[0], w2.k[1]) && !sameOption(r2, w2.k[0], w2.k[2]), "different placement stays split");
  assert.ok(F.argStr(optionOf(r2, w2.k[0])).includes("--placement-into 21"), `kept placement reaches issueCreateArgs: ${F.argStr(optionOf(r2, w2.k[0]))}`);
  assert.ok(isSingle(r2, w2.k[4]) && isSingle(r2, w2.k[5]), "an invalid class slug is ignored");
  const w3 = fresh(false);
  const r3 = ok(F.resolveWith(w3, [`group ${w3.k.slice(0, 5).join("+")} class=io`, `single ${w3.k[5]}`]), "over cap");
  for (const x of w3.k) assert.ok(isSingle(r3, x), "a group over BUNDLE_MAX_KEYS is ignored");
  const w4 = fresh(false);
  const r4 = ok(F.resolveWith(w4, [`group ${w4.k.slice(0, 3).join("+")} class=io`, `group ${w4.k.slice(3).join("+")} class=io`]), "merge over cap");
  assert.ok(!sameOption(r4, w4.k[0], w4.k[3]) && sameOption(r4, w4.k[0], w4.k[2]), "a merge past the cap keeps the groups apart");
  // Step H: a group of fewer than two keys is ignored. Sent by the PM so the self file still handles
  // every key once; k0 then keeps the self single and the statement lands in `ignored`.
  const w5 = fresh(true);
  const r5 = ok(F.resolveWith(w5, F.singles(w5, M), { lines: [`group ${w5.k[0]} class=io`] }), "one-key group");
  assert.ok(isSingle(r5, w5.k[0]), `a one-key group is ignored and k0 stays single: ${JSON.stringify(r5.options)}`);
  assert.ok(JSON.stringify(r5.ignored || []).includes(w5.k[0]), `ignored lists the one-key group: ${JSON.stringify(r5.ignored)}`);
}

function precedenceAndVerify() {
  const w = fresh(true);
  const k = w.k;
  const self = [`group ${k[2]}+${k[3]} class=idx`].concat(F.singles(w, [M[0], M[1], M[4], M[5]]));
  const reply = { lines: [`group ${k[0]}+${k[1]} class=save`, `single ${k[2]}`, `group ${k[4]}+${w.h} class=x`, `single ${k[5]}`, `exclude ${k[5]} basis=not-defect`] };
  const r = ok(F.resolveWith(w, self, reply), "PM + self");
  assert.ok(sameOption(r, k[0], k[1]), "the PM group wins over self singles");
  assert.ok(isSingle(r, k[2]) && isSingle(r, k[3]), "a self group left with one key becomes single");
  assert.ok(isSingle(r, k[4]) && !optionOf(r, w.h), "a group naming an unsent key is ignored");
  assert.ok(isSingle(r, k[5]) && !excludedKeys(r).includes(k[5]), "a duplicate key: only the first statement counts");
  const v = F.readLog("peer-calls.jsonl").find((a) => a[0] === "verify");
  assert.ok(v && v.includes("--expect-session") && v.includes(F.PM_SID) && v.includes("--msg-id"), `peer-msg verify gets the PM sid and msg id: ${JSON.stringify(v)}`);
  for (const [name, peer] of [["verify fails", { exit: 3 }], ["msg-id mismatch", { expectMsgId: "99999999-2222-4333-8444-555555555555" }]]) {
    const w2 = fresh(true);
    F.setPeer(peer);
    const r2 = ok(F.resolveWith(w2, F.singles(w2, M), { lines: [`group ${w2.k[0]}+${w2.k[1]} class=save`] }), name);
    assert.ok(isSingle(r2, w2.k[0]) && isSingle(r2, w2.k[1]), `${name}: treated as no reply`);
  }
  // Step H: a --reply-file that does not exist is no reply (fail-open); only the self judgment is used.
  const w3 = fresh(true);
  const selfFile = F.writeAck(w3, "self.txt", [`group ${w3.k[0]}+${w3.k[1]} class=save`].concat(F.singles(w3, M.slice(2))));
  const gone = F.fwd(path.join(w3.dir, "no-such-reply.txt"));
  const r3 = ok(F.consult(w3, "resolve", ["--session", w3.sid, "--self-file", selfFile, "--reply-file", gone, "--msg-id", "11111111-2222-4333-8444-555555555555"]), "missing reply file");
  assert.ok(sameOption(r3, w3.k[0], w3.k[1]), `missing reply file: the self group is used: ${JSON.stringify(r3.options)}`);
  for (const x of w3.k.slice(2)) assert.ok(isSingle(r3, x), `missing reply file: ${x} keeps the self single`);
  // Step H (CPR-ORTH with the PM side above): on the self side, too, only the first statement per key counts.
  const w4 = fresh(false);
  const r4 = ok(F.resolveWith(w4, [`single ${w4.k[0]}`, `exclude ${w4.k[0]} basis=not-defect`].concat(F.singles(w4, M.slice(1)))), "self duplicate key");
  assert.ok(isSingle(r4, w4.k[0]) && !excludedKeys(r4).includes(w4.k[0]), `self duplicate key: the later exclude is ignored: ${JSON.stringify(r4.excluded)}`);
}

function placementDropped() {
  for (const [name, st] of [["closed into", "into=22"], ["other repo", "into=23"], ["missing", "into=404"], ["non-meta parent", "parent=24"]]) {
    const w = fresh(false);
    const r = ok(F.resolveWith(w, [`group ${w.k[0]}+${w.k[1]} class=io ${st}`].concat(F.singles(w, M.slice(2)))), name);
    const o = optionOf(r, w.k[0]);
    assert.ok(sameOption(r, w.k[0], w.k[1]), `${name}: the group survives`);
    assert.ok(!o.placement && !/--placement-/.test(F.argStr(o)), `${name}: only the placement is dropped: ${JSON.stringify(o)}`);
  }
  const w = fresh(false);
  const r = ok(F.resolveWith(w, [`group ${w.k[0]}+${w.k[1]} class=io parent=25`].concat(F.singles(w, M.slice(2)))), "meta parent");
  assert.ok(F.argStr(optionOf(r, w.k[0])).includes("--placement-parent 25"), "an eligible parent is kept");
}

function consumedMark() {
  const w = fresh(false);
  const first = ok(F.resolveWith(w, F.singles(w, M)), "first resolve");
  const before = fs.readFileSync(F.recordPath(w));
  assert.strictEqual(JSON.parse(before.toString("utf8")).consumed, true, "R8: the first resolve marks the record consumed");
  const again = F.resolveWith(w, [`group ${w.k[0]}+${w.k[1]} class=io`].concat(F.singles(w, M.slice(2))));
  assert.strictEqual(again.status, 0, `second resolve is a no-op, not an error: ${again.all}`);
  assert.ok(before.equals(fs.readFileSync(F.recordPath(w))), "R8: the consumed record is not rewritten");
  assert.deepStrictEqual(F.lastJson(again.stdout), first, "R8: the second resolve reprints the first result, not its own grouping");
}

module.exports = { M, BASE, fresh, selfRequired, selfGroupBecomesBundle, exclusionRules, groupingRules, precedenceAndVerify, placementDropped, consumedMark };
