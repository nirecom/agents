"use strict";
// tests/hooks/feature-3198-bundle-approval.js
// Tests: hooks/lib/finding-approval.js, hooks/record-finding-approval-answer.js
// Tags: TL2, hooks, finding-approval, approval-key, bundle-approval, notes-promotion, table-driven, fail-closed, idempotency, security, scope:issue-specific, pwsh-not-required
// #3198 Step A/B: one final-list option may approve a bundle of 2..BUNDLE_MAX_KEYS findings through a
// `[kb:<8hex>+<8hex>...]` tag. The tag counts only on the final-list dialog; consumeApprovals takes
// every key at once or none (the approval file stays byte-identical when one key is missing).
// TL3 gap: the real AskUserQuestion answer shape for a `[kb:]` label is not observed here; the
// PostToolUse payload is the hand-built shape tests/hooks/feature-2019-finding-approval-answer.js uses.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3198a-"));
fs.mkdirSync(path.join(SCRATCH, "transcripts"));
after(() => { restore(); fs.rmSync(SCRATCH, { recursive: true, force: true }); });

const ROOT = path.resolve(__dirname, "..", "..");
const LIB = path.join(ROOT, "hooks", "lib", "finding-approval.js");
const PRE = path.join(ROOT, "hooks", "pre-tool-use-askuser-jev.js");
const POST = path.join(ROOT, "hooks", "record-finding-approval-answer.js");
const WF = process.env.WORKFLOW_STATE_DIR;
const SID = "5e1d2c3b-3198-4c01-8a9b-0c1d2e3f3198";
const FILE = path.join(WF, `${SID}.finding-filing-approval`);
const Q = "Which follow-ups should be filed?";
const FINAL = "notes-promotion.final-list";
const OTHER_DIALOGS = ["issue-create.confirm-gate", "mid-workflow-findings.blocking-file", "write-code.edit-plan-approve", undefined];
const [A, B, C, D, E] = ["11112222", "33334444", "55556666", "77778888", "9999aaaa"];
const NOW = Date.parse("2026-11-30T12:00:00Z");

const fa = () => require(LIB);
const iso = (ms) => new Date(ms).toISOString();
function writeState(records, pending) {
  fs.writeFileSync(FILE, JSON.stringify({ version: 1, session_id: SID, pending: pending || [], records }));
}
const rawFile = () => (fs.existsSync(FILE) ? fs.readFileSync(FILE) : null);
const read = () => (fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : null);
const recordedKeys = () => ((read() || {}).records || []).filter((r) => r.type === "askuser-answer").flatMap((r) => r.keys || []).sort();
function requireFn(name) {
  const fn = fa()[name];
  assert.strictEqual(typeof fn, "function", `finding-approval.js must export ${name} (#3198 Step A)`);
  return fn;
}

caseBegin("bundle-constants-exported", "hooks/lib/finding-approval.js");
test("bundle-constants-exported: BUNDLE_DIALOG_IDS / BUNDLE_MAX_KEYS / APPROVAL_LABEL_MAX_CHARS", () => {
  const m = fa();
  assert.deepStrictEqual(m.BUNDLE_DIALOG_IDS && Array.from(m.BUNDLE_DIALOG_IDS), [FINAL], "only the final list honors a bundle tag");
  assert.strictEqual(m.BUNDLE_MAX_KEYS, 4, "BUNDLE_MAX_KEYS is 4");
  assert.strictEqual(m.APPROVAL_LABEL_MAX_CHARS, 80, "APPROVAL_LABEL_MAX_CHARS is 80");
});
caseEnd();

caseBegin("bundle-tag-shape-and-throws", "hooks/lib/finding-approval.js");
test("bundle-tag-shape-and-throws: 2..4 distinct 8hex keys, anything else throws", () => {
  const bundleTag = requireFn("bundleTag");
  assert.strictEqual(bundleTag([A, B]), `[kb:${A}+${B}]`, "2 keys");
  assert.strictEqual(bundleTag([A, B, C, D]), `[kb:${A}+${B}+${C}+${D}]`, "4 keys, order kept");
  const BAD = [
    ["one key", [A]],
    ["empty", []],
    ["five keys", [A, B, C, D, E]],
    ["duplicate", [A, A]],
    ["uppercase hex", ["1111AAAA", B]],
    ["seven hex", ["1111222", B]],
    ["nine hex", ["111122223", B]],
    ["metacharacter", ["1111222]", B]],
    ["plus inside a key", [`${A}+${B}`, C]],
    ["non-string", [11112222, B]],
    ["not an array", `${A}+${B}`],
    ["undefined", undefined],
  ];
  for (const [name, input] of BAD) assert.throws(() => bundleTag(input), `${name}: bundleTag must throw`);
});
caseEnd();

caseBegin("label-keys-bundle-table", "hooks/lib/finding-approval.js");
test("label-keys-bundle-table: [kb:] counts only on the final list and only when well-formed", () => {
  const { labelKeys } = fa();
  // [name, value, keys on the final list, keys on every other dialog]
  const ROWS = [
    ["bundle of 2", `Fix X [kb:${A}+${B}]`, [A, B], []],
    ["bundle of 4", `Fix X [kb:${A}+${B}+${C}+${D}]`, [A, B, C, D], []],
    ["bundle of 1", `Fix X [kb:${A}]`, [], []],
    ["bundle of 5 (max + 1)", `Fix X [kb:${A}+${B}+${C}+${D}+${E}]`, [], []],
    ["bundle with a duplicate", `Fix X [kb:${A}+${A}]`, [], []],
    ["bundle with uppercase hex", "Fix X [kb:1111AAAA+33334444]", [], []],
    ["[k:] and [kb:] on one label", `Fix X [k:${A}] [kb:${B}+${C}]`, [], []],
    ["two [kb:] on one label", `Fix X [kb:${A}+${B}] [kb:${C}+${D}]`, [], []],
    ["single [k:] unchanged", `Fix X [k:${A}]`, [A], [A]],
    ["multiSelect array mixes kb and k", [`X [kb:${A}+${B}]`, `Y [k:${C}]`], [A, B, C], [C]],
    ["comma-joined: kb first", `X [kb:${A}+${B}], Y [k:${C}]`, [A, B, C], [C]],
    ["comma-joined: k first", `Y [k:${C}], X [kb:${A}+${B}]`, [C, A, B], [C]],
    ["comma-joined: two bundles", `X [kb:${A}+${B}], Y [kb:${C}+${D}]`, [A, B, C, D], []],
    ["key repeated across labels is kept once", [`X [kb:${A}+${B}]`, `Y [k:${A}]`], [A, B], [A]],
    ["free text", "please file both", [], []],
  ];
  for (const [name, value, onFinal, elsewhere] of ROWS) {
    assert.deepStrictEqual(labelKeys(value, FINAL), onFinal, `${name}: final list`);
    for (const d of OTHER_DIALOGS) assert.deepStrictEqual(labelKeys(value, d), elsewhere, `${name}: dialog ${d}`);
  }
});
caseEnd();

caseBegin("consume-approvals-all-or-nothing", "hooks/lib/finding-approval.js");
test("consume-approvals-all-or-nothing: one missing key consumes nothing; the file is byte-identical", () => {
  const consumeApprovals = requireFn("consumeApprovals");
  writeState([{ type: "askuser-answer", dialog_id: FINAL, keys: [A, B], at: iso(NOW - 1000) }]);
  const before = rawFile();
  const r = consumeApprovals(SID, [A, B, C], NOW);
  assert.strictEqual(r.ok, false, "a bundle with an unapproved key is refused");
  assert.deepStrictEqual(r.missing, [C], "the missing key is named");
  assert.ok(before.equals(rawFile()), "the approval file is byte-identical after a refused bundle");
  // An expired record does not count, and nothing is consumed either.
  writeState([{ type: "askuser-answer", dialog_id: FINAL, keys: [A], at: iso(NOW - 1000) },
    { type: "askuser-answer", dialog_id: FINAL, keys: [B], at: iso(NOW - 3 * 60 * 60 * 1000) }]);
  const before2 = rawFile();
  const r2 = consumeApprovals(SID, [A, B], NOW);
  assert.strictEqual(r2.ok, false, "an expired record does not approve");
  assert.deepStrictEqual(r2.missing, [B], "the expired key is the missing one");
  assert.ok(before2.equals(rawFile()), "nothing consumed when a key is expired");
  fs.rmSync(FILE, { force: true });
  const r3 = consumeApprovals(SID, [A, B], NOW);
  assert.strictEqual(r3.ok, false, "no approval file: refused");
  assert.ok(!fs.existsSync(FILE), "no approval file is created by a refused consume");
});
caseEnd();

caseBegin("consume-approvals-once-then-refused", "hooks/lib/finding-approval.js");
test("consume-approvals-once-then-refused: every key consumed in one go; a second consume fails", () => {
  const consumeApprovals = requireFn("consumeApprovals");
  writeState([{ type: "askuser-answer", dialog_id: FINAL, keys: [A, B, D], at: iso(NOW - 1000) }]);
  const r = consumeApprovals(SID, [A, B], NOW);
  assert.strictEqual(r.ok, true, "both keys approved");
  assert.deepStrictEqual(recordedKeys(), [D], "only the unrelated key is left");
  const again = consumeApprovals(SID, [A, B], NOW);
  assert.strictEqual(again.ok, false, "a second consume of the same bundle is refused");
  assert.deepStrictEqual(recordedKeys(), [D], "the refused second consume changes nothing");
  // Keys approved by two separate answers still satisfy one bundle.
  writeState([{ type: "askuser-answer", dialog_id: FINAL, keys: [A], at: iso(NOW - 1000) },
    { type: "askuser-answer", dialog_id: FINAL, keys: [B], at: iso(NOW - 500) }]);
  assert.strictEqual(consumeApprovals(SID, [A, B], NOW).ok, true, "keys spread over two records approve");
  assert.deepStrictEqual(recordedKeys(), [], "both records consumed");
});
caseEnd();

caseBegin("consume-approvals-typed-command-covers-bundle", "hooks/lib/finding-approval.js");
test("consume-approvals-typed-command-covers-bundle: one live typed-command record satisfies every key once", () => {
  const consumeApprovals = requireFn("consumeApprovals");
  writeState([{ type: "typed-command", at: iso(NOW - 1000) }]);
  assert.strictEqual(consumeApprovals(SID, [A, B, C], NOW).ok, true, "typed-command approves the whole bundle");
  const left = ((read() || {}).records || []).filter((r) => r.type === "typed-command");
  assert.strictEqual(left.length, 0, "the typed-command record is consumed once");
  assert.strictEqual(consumeApprovals(SID, [A, B, C], NOW).ok, false, "the next bundle needs a new approval");
});
caseEnd();

caseBegin("consume-approval-single-key-compatible", "hooks/lib/finding-approval.js");
test("consume-approval-single-key-compatible: the single-key wrapper keeps its result shape", () => {
  const { consumeApproval } = fa();
  fs.rmSync(FILE, { force: true });
  assert.deepStrictEqual(consumeApproval(SID, A, NOW), { approved: false, reason: "no approval record" });
  writeState([{ type: "askuser-answer", dialog_id: FINAL, keys: [B], at: iso(NOW - 1000) }]);
  assert.deepStrictEqual(consumeApproval(SID, A, NOW), { approved: false, reason: "no matching approval" });
  writeState([{ type: "askuser-answer", dialog_id: FINAL, keys: [A, B], at: iso(NOW - 1000) }]);
  assert.deepStrictEqual(consumeApproval(SID, A, NOW), { approved: true, reason: "askuser-answer" });
  assert.deepStrictEqual(recordedKeys(), [B], "only the consumed key leaves the record");
  writeState([{ type: "typed-command", at: iso(NOW - 1000) }]);
  assert.deepStrictEqual(consumeApproval(SID, A, NOW), { approved: true, reason: "typed-command" });
});
caseEnd();

caseBegin("answer-keys-takes-dialog-id", "hooks/record-finding-approval-answer.js");
test("answer-keys-takes-dialog-id: the hook passes the dialog to labelKeys", () => {
  const { answerKeys } = require(POST);
  const answers = { [Q]: [`X [kb:${A}+${B}]`, `Y [k:${C}]`] };
  assert.deepStrictEqual(answerKeys(answers, FINAL), [A, B, C], "final list: bundle and single keys");
  assert.deepStrictEqual(answerKeys(answers, "issue-create.confirm-gate"), [C], "confirm gate: the bundle tag is not honored");
  assert.deepStrictEqual(answerKeys(null, FINAL), [], "no answers: no keys");
});
caseEnd();

function hook(file, payload) {
  const env = Object.assign({}, process.env, { JEV: "off", CLAUDE_TRANSCRIPT_BASE_DIR: path.join(SCRATCH, "transcripts") });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [file], { input: JSON.stringify(payload), env, cwd: SCRATCH, encoding: "utf8", timeout: 30000 });
  return { status: r.status, stderr: String(r.stderr || "") };
}
const BUNDLE_LABEL = `Fix save flow [kb:${A}+${B}]`;
const toolInput = (dialogId) => ({
  questions: [{ question: Q, header: "Follow-ups", multiSelect: true, options: [{ label: BUNDLE_LABEL, description: "class: save-flow" }, { label: `Rename [k:${C}]`, description: "c" }] }],
  metadata: { source: dialogId },
});
const base = (id, dialogId) => ({ tool_name: "AskUserQuestion", session_id: SID, tool_use_id: id, cwd: SCRATCH, tool_input: toolInput(dialogId) });

caseBegin("hook-end-to-end-bundle-answer", "hooks/record-finding-approval-answer.js");
test("hook-end-to-end-bundle-answer: a [kb:] answer on the final list leaves every key; elsewhere none", () => {
  fs.rmSync(FILE, { force: true });
  hook(PRE, Object.assign({ hook_event_name: "PreToolUse" }, base("toolu_kb", FINAL)));
  const r = hook(POST, Object.assign({ hook_event_name: "PostToolUse", tool_response: { questions: toolInput(FINAL).questions, answers: { [Q]: BUNDLE_LABEL } } }, base("toolu_kb", FINAL)));
  assert.strictEqual(r.status, 0, "exit 0");
  assert.deepStrictEqual(recordedKeys(), [A, B].sort(), "both bundle keys are recorded from one chosen label");
  const rec = read().records.find((x) => x.type === "askuser-answer");
  assert.strictEqual(rec.dialog_id, FINAL, "record keeps its dialog id");

  for (const dialogId of ["issue-create.confirm-gate", "mid-workflow-findings.blocking-file"]) {
    fs.rmSync(FILE, { force: true });
    hook(PRE, Object.assign({ hook_event_name: "PreToolUse" }, base("toolu_kb2", dialogId)));
    hook(POST, Object.assign({ hook_event_name: "PostToolUse", tool_response: { questions: toolInput(dialogId).questions, answers: { [Q]: BUNDLE_LABEL } } }, base("toolu_kb2", dialogId)));
    assert.deepStrictEqual(recordedKeys(), [], `${dialogId}: a bundle tag records nothing`);
  }
});
caseEnd();
