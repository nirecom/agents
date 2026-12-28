"use strict";
// tests/hooks/feature-2019-finding-approval.js
// Tests: hooks/lib/finding-approval.js, hooks/lib/finding-approval/keys.js
// Tags: TL2, hooks, finding-approval, approval-record, consume, fail-closed, marker, append-only, table-driven, scope:issue-specific, pwsh-not-required
// #2019 / #3329: a row of the append-only record `<sid>.finding-filing-approval` counts only under the
// current input id, inside its age window, for the findings its `keys` cover, once per slot.
// Rows are fixed by fs here; the writers are exercised in feature-2019-finding-approval-*.js and feature-3329-*.js.
// TL3 gap: two gates consuming in one live session (tests/bin/feature-3329-filing-gate.js runs them as processes).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
const W = require("./feature-3329-filing/world");
after(() => { W.cleanup(); restore(); });

const M = require(path.join(W.ROOT, "hooks", "lib", "finding-approval.js"));
const NOW = Date.parse("2026-11-20T12:00:00.000Z");
const H2 = 2 * 60 * 60 * 1000;
const PID = "a1b2c3d4e5f60718";
const TITLE = "Fixture finding";

const iso = (ms) => new Date(ms).toISOString();
let n = 0;
const record = (type, keys, over) => ({ id: `rec-${++n}`, type, dialog_id: null, keys, slots: keys ? keys.length : 1, at: iso(NOW - 1000), ...over });
const answer = (keys, over) => record("askuser-answer", [keys], { dialog_id: W.FINAL, ...over });
const answerRow = (records, over) => ({ event: "answer", prompt_id: PID, at: iso(NOW - 1000), tool_use_id: `toolu_${++n}`, records, ...over });
const promptRow = (rec, over) => ({ event: "prompt", prompt_id: PID, at: iso(NOW - 1000), record: rec, ...over });
// put(...rows) — a session whose current input id is PID and whose record holds the rows.
function put(...rows) {
  const sid = W.newSid();
  fs.writeFileSync(W.fileOf(sid, W.PROMPT), JSON.stringify({ id: PID }));
  for (const row of rows) W.appendRow(sid, W.APPROVAL, row);
  return sid;
}
const claim = (...findingKeys) => ({ findingKeys, titleKey: M.titleKey(TITLE) });
const usable = (sid, c) => M.readUsable(sid, c, NOW).records.map((r) => r.id);
// consume(sid, c) — takes the newest usable record for the claim; false when there is none.
function consume(sid, c) {
  const found = M.readUsable(sid, c, NOW);
  if (found.records.length === 0) return false;
  return M.consumeRecord(sid, { promptId: found.prompt_id, record: found.records[0], claim: c }, NOW).ok;
}

caseBegin("contract-constants", "hooks/lib/finding-approval.js");
test("contract-constants: kind name, the three approval dialog IDs, and one definition behind the facade", () => {
  assert.strictEqual(M.FINDING_APPROVAL_MARKER_KIND, "finding-filing-approval", "kind name");
  assert.deepStrictEqual(Array.from(M.APPROVAL_DIALOG_IDS).sort(), [W.CONFIRM, W.BLOCKING, W.FINAL].sort(), "dialog IDs");
  for (const [file, names] of [["keys.js", ["findingKey", "titleKey", "KEY_RE"]], ["store.js", ["approvalPathFor", "readUsable", "consumeRecord"]], ["issued.js", ["appendIssued", "readIssued", "normalizeText"]]]) {
    for (const name of names) assert.ok(M[name] && M[name] === W.lib(file)[name], `${name} comes from ${file}`);
  }
});
caseEnd();

caseBegin("consume-once-and-boundaries", "hooks/lib/finding-approval.js");
test("consume-once-and-boundaries: age window table", () => {
  // [name, record at (ms), usable]
  const ROWS = [
    ["fresh record", NOW - 1000, true],
    ["exactly 2h old is accepted", NOW - H2, true],
    ["2h + 1ms old is rejected", NOW - H2 - 1, false],
    ["60s in the future is accepted", NOW + 60000, true],
    ["60s + 1ms in the future is rejected", NOW + 60001, false],
  ];
  for (const [name, at, want] of ROWS) {
    const sid = put(answerRow([answer(["aaaa1111"], { at: iso(at) })], { at: iso(at) }));
    assert.strictEqual(consume(sid, claim("aaaa1111")), want, name);
  }
});
caseEnd();

caseBegin("second-consume-rejected", "hooks/lib/finding-approval.js");
test("second-consume-rejected: a record is used exactly once and only for its own keys", () => {
  const sid = put(answerRow([answer(["bbbb2222"])]));
  assert.strictEqual(consume(sid, claim("cccc3333")), false, "a non-matching key is not approved");
  assert.strictEqual(consume(sid, claim("bbbb2222")), true, "first consume");
  assert.strictEqual(consume(sid, claim("bbbb2222")), false, "second consume");
  const stale = put(answerRow([answer(["bbbb2222"])]));
  const found = M.readUsable(stale, claim("bbbb2222"), NOW);
  const take = () => M.consumeRecord(stale, { promptId: found.prompt_id, record: found.records[0], claim: claim("bbbb2222") }, NOW).ok;
  assert.deepStrictEqual([take(), take()], [true, false], "a record read before the first use cannot be used again");
});
caseEnd();

caseBegin("multi-key-record-consumes-one-key", "hooks/lib/finding-approval.js");
test("multi-key-record-consumes-one-key: an utterance about a list has one slot per item", () => {
  const items = [["dddd0001"], ["dddd0002", "dddd0003"]];
  const sid = put(answerRow([record("utterance", items, { via: "dialog-text", dialog_id: W.FINAL, text: "all of them", context: "", items: [] })]));
  assert.strictEqual(consume(sid, claim("dddd0003", "dddd0002")), true, "the second item, keys in another order");
  assert.strictEqual(consume(sid, claim("dddd0002", "dddd0003")), false, "the second item again");
  assert.strictEqual(consume(sid, claim("dddd0002")), false, "one key of an item");
  assert.strictEqual(consume(sid, claim("dddd0001")), true, "the first item keeps its own slot");
});
caseEnd();

caseBegin("typed-command-matches-any-key-once", "hooks/lib/finding-approval.js");
test("typed-command-matches-any-key-once", () => {
  const sid = put(promptRow(record("typed-command", null)));
  assert.strictEqual(consume(sid, claim("eeee5555")), true, "the first filing");
  assert.strictEqual(consume(sid, claim("ffff6666")), false, "the second filing");
});
caseEnd();

caseBegin("no-approval-fail-closed", "hooks/lib/finding-approval.js");
test("no-approval-fail-closed: another input id, another session, unreadable or missing content", () => {
  const rec = () => answer(["abab1212"]);
  const c = claim("abab1212");
  assert.deepStrictEqual(usable(put(answerRow([rec()], { prompt_id: "ffffffffffffffff" })), c), [], "a row of another input");
  const other = put(answerRow([rec()]));
  assert.deepStrictEqual(usable(put(), c), [], "the other session's file is never read");
  assert.strictEqual(usable(other, c).length, 1, "and stays usable there");
  assert.deepStrictEqual(usable(put("{ not json"), c), [], "broken line");
  assert.deepStrictEqual(usable(put({ version: 1, session_id: "x", pending: [], records: [{ type: "typed-command", at: iso(NOW) }] }), c), [], "version 1 content");
  assert.deepStrictEqual(usable(W.newSid(), c), [], "no files");
});
caseEnd();

caseBegin("newest-record-first", "hooks/lib/finding-approval.js");
test("newest-record-first: usable records are listed from the last row back", () => {
  const typed = record("typed-command", null);
  const chosen = answer(["bcbc1234"]);
  assert.deepStrictEqual(usable(put(promptRow(typed), answerRow([chosen])), claim("bcbc1234")), [chosen.id, typed.id]);
});
caseEnd();
