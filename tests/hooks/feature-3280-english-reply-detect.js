"use strict";
// Tests: hooks/lib/english-reply-detect.js, hooks/lib/directive-ledger.js, hooks/conv-lang-reinject.js
// Tags: TL1, TL2, scope:issue-specific, issue-3280, conv-lang, english-detect, transcript, reinject, hooks
// #3280 change 6: under CONV_LANG=japanese, the latest main-session text block written in English earns one
// correction record ([conv-lang correction] line + the directive) on the next PostToolUse. Precision first:
// technical Japanese, short English lines, mixed blocks and English inside fenced code are not flagged.
// Every fixture is hand-written; no real transcript text is copied in.
// lang-check: ignore (the Japanese fixture strings are test input for the detector)
// TL3 gap (what this test does NOT catch):
// - whether the real model's English replies look like these fixtures, and whether it obeys the correction
// Closest-to-action mitigation: the hook cases spawn the real conv-lang-reinject.js on a JSONL transcript.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const T = require("./feature-3280-english-reply-detect/transcript");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3280-detect-"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts-empty");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const ROOT = path.resolve(__dirname, "..", "..");
const D = () => require(path.join(ROOT, "hooks", "lib", "english-reply-detect.js"));
const CORRECTION = "[conv-lang correction] Your last text to the user was in English.";
const EN = "I updated the ledger so that the count resets after each emit. The tests now pass on the second run.";
const write = (name, recs) => T.writeJsonl(path.join(TMP, name), recs);

caseBegin("english-reply-classifier", "hooks/lib/english-reply-detect.js");
// Each stripped element (inline code, sentinel, blockquote, table, quoted string) carries an English
// sentence that would be flagged if the strip failed; the remainder alone is not an English sentence.
const CASES = [
  { name: "two English sentences", input: EN, want: true },
  { name: "English with inline code and a path around it", input: "I ran `npm test` in tests/hooks and the suite is green now. The ledger was updated.", want: true },
  { name: "English around a 「」 quote (the quote is stripped, so no CJK remains)", input: "Run the command 「npm test」 and then check that the log is clean.", want: true },
  { name: "technical Japanese with identifiers, a path and a command", want: false,
    input: "`hooks/lib/directive-ledger.js` の `claimPrefix` を `settleReinject` より先に呼ぶと、PostToolUse の additionalContext は 1 回だけ出ます。`node --test tests/hooks` で確認しました。" },
  { name: "a short English line", input: "It's a bash script.", want: false },
  { name: "a mixed Japanese / English block", input: "count は 0 に戻ります。The next call will be counted from one again, and that is expected.", want: false },
  { name: "English only inside fenced code", input: "```\nThis is the output of the command that we ran in the shell.\nIt shows that the file was written.\n```", want: false },
  { name: "English only inside inline code", input: "Done: `this is the file that we wrote in the repo for you`", want: false },
  { name: "English only inside a sentinel", input: "<<WORKFLOW_NEXT_STEP_PAUSE: this is the reason that we stop for now>>", want: false },
  { name: "English only in a blockquote", input: "> This is the line that we keep from the log for you.", want: false },
  { name: "English only in a table", input: "| the name of the field | is the value that we use |\n| --- | --- |", want: false },
  { name: "English only inside a double-quoted string", input: "Output: \"This is the message that the hook prints to the user\"", want: false },
  { name: "Japanese full stop (U+3002) counts as Japanese", input: "I updated the ledger so that the count resets after each emit。", want: false },
  { name: "Japanese comma (U+3001) counts as Japanese", input: "I updated the ledger、 so that the count resets after each emit.", want: false },
  { name: "a fullwidth form (U+FF01) counts as Japanese", input: "I updated the ledger so that the count resets after each emit！", want: false },
  { name: "a bare URL", input: "https://example.com/this/is/a/long/path/for/the/test", want: false },
  { name: "an empty string", input: "", want: false },
  { name: "null", input: null, want: false },
  { name: "undefined", input: undefined, want: false },
];
test("isEnglishReply: table-driven classification", () => {
  const d = D();
  for (const { name, input, want } of CASES) assert.strictEqual(d.isEnglishReply(input), want, name);
});
test("appliesTo: only japanese; the boundary is named JAPANESE_ONLY; CORRECTION_LINE is the tagged line", () => {
  const d = D();
  assert.strictEqual(d.appliesTo("japanese"), true);
  for (const v of ["english", "any", null, undefined, "", "french"]) assert.strictEqual(d.appliesTo(v), false, String(v));
  assert.ok("JAPANESE_ONLY" in d, "JAPANESE_ONLY is exported");
  assert.strictEqual(d.CORRECTION_LINE, CORRECTION);
});
caseEnd();

caseBegin("latest-main-text-block", "hooks/lib/english-reply-detect.js");
const later = () => Date.now() + 5000;
test("returns the latest text block of the turn, keyed by uuid", () => {
  const p = write("two.jsonl", [T.prompt("do it"), T.text("first block", "u1"), T.tool("u2"), T.result(),
    T.text("second block", "u3"), T.tool("u4"), T.result()]);
  assert.deepStrictEqual(D().latestMainTextBlock(p, later()), { key: "u3", text: "second block" });
});
test("skips sidechain and synthetic records", () => {
  const p = write("side.jsonl", [T.prompt("do it"), T.text("main block", "m1"), T.tool("m2"), T.result(),
    T.text("side block", "s1", { isSidechain: true }), T.text("synthetic block", "s2", { model: "<synthetic>" })]);
  assert.deepStrictEqual(D().latestMainTextBlock(p, later()), { key: "m1", text: "main block" });
});
test("stops at the real user prompt: a turn with no text yet is null", () => {
  const p = write("noturn.jsonl", [T.prompt("old"), T.text("old block", "o1"), T.prompt("new prompt"),
    T.tool("o2"), T.result()]);
  assert.strictEqual(D().latestMainTextBlock(p, later()), null);
});
test("a tool_result user record is not a prompt boundary", () => {
  const p = write("result.jsonl", [T.prompt("go"), T.text("before tools", "r1"), T.tool("r2"), T.result(), T.tool("r3"), T.result()]);
  assert.deepStrictEqual(D().latestMainTextBlock(p, later()), { key: "r1", text: "before tools" });
});
test("falls back to message.id; a record with neither key is never returned with an undefined key", () => {
  const p = write("msgid.jsonl", [T.prompt("go"), T.text("by message id", undefined, { messageId: "msg_7" })]);
  assert.deepStrictEqual(D().latestMainTextBlock(p, later()), { key: "msg_7", text: "by message id" });
  const q = write("nokey.jsonl", [T.prompt("go"), T.text("no key at all", undefined)]);
  const r = D().latestMainTextBlock(q, later());
  assert.ok(r === null || r === undefined || (r && typeof r.key === "string" && r.key), JSON.stringify(r));
});
test("malformed lines are skipped; a missing or empty file is not a block", () => {
  const p = path.join(TMP, "malformed.jsonl");
  fs.writeFileSync(p, [JSON.stringify(T.prompt("go")), "{broken", JSON.stringify(T.text("kept block", "k1")), "not json", ""].join("\n"));
  assert.deepStrictEqual(D().latestMainTextBlock(p, later()), { key: "k1", text: "kept block" });
  for (const f of [path.join(TMP, "absent.jsonl"), write("empty.jsonl", [])]) {
    const r = D().latestMainTextBlock(f, later());
    assert.ok(r === null || r === undefined, JSON.stringify(r));
  }
});
test("a boundary beyond the first 256 KB window: undefined after the deadline, found before it", () => {
  const p = write("big.jsonl", [T.prompt("go"), T.text("far block", "f1"), T.tool("f2", "x".repeat(300 * 1024)), T.result()]);
  assert.strictEqual(D().latestMainTextBlock(p, Date.now() - 1), undefined);
  assert.deepStrictEqual(D().latestMainTextBlock(p, later()), { key: "f1", text: "far block" });
});
test("a record with several text items is judged on its last item only", () => {
  const rec = T.text("日本語の前置きです。", "mi1");
  rec.message.content.push({ type: "text", text: EN });
  const p = write("multi.jsonl", [T.prompt("go"), rec]);
  assert.deepStrictEqual(D().latestMainTextBlock(p, later()), { key: "mi1", text: EN });
});
caseEnd();

const H = T.hookRunner(ROOT, TMP);

caseBegin("correction-record-on-english-block", "hooks/conv-lang-reinject.js");
test("an English block earns one correction (tag line + directive); the count advances, not resets", () => {
  const sid = H.sid("en");
  H.seed(sid, { count: 3, epoch: 0, calls: [] });
  const tp = write(`${sid}.jsonl`, [T.prompt("go"), T.text(EN, "e1"), T.tool("e2"), T.result()]);
  const r = H.post(sid, "c1", tp, "japanese");
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.ctx, `${CORRECTION}\n${H.directive()}`);
  assert.deepStrictEqual([H.car(sid).count, H.car(sid).judged], [4, "e1"]);
  const again = H.post(sid, "c2", tp, "japanese");
  assert.strictEqual(again.ctx, "", "the same block is not flagged twice");
  assert.strictEqual(H.car(sid).count, 5);
});
test("a correction on the due call: one record with one directive, and the count returns to 0", () => {
  const sid = H.sid("due");
  H.seed(sid, { count: 9, epoch: 0, calls: [] });
  const tp = write(`${sid}.jsonl`, [T.prompt("go"), T.text(EN, "d1"), T.tool("d2"), T.result()]);
  const r = H.post(sid, "c10", tp, "japanese");
  assert.ok(r.ctx.startsWith(`${CORRECTION}\n`), r.ctx);
  assert.strictEqual(r.ctx.split(H.directive()).length - 1, 1, r.ctx);
  assert.strictEqual(H.car(sid).count, 0);
});
test("a correction whose reinject never emitted moves to the next call, and is emitted only once", () => {
  const sid = H.sid("lost");
  H.seed(sid, { count: 4, epoch: 0, judged: "r1",
    calls: [{ id: "c0", due: true, periodic: false, correction: true, prefixed: false, emitted: false }] });
  const tp = write(`${sid}.jsonl`, [T.prompt("go"), T.text(EN, "r1"), T.tool("r2"), T.result()]);
  assert.strictEqual(H.post(sid, "c1", tp, "japanese").ctx, `${CORRECTION}\n${H.directive()}`);
  assert.strictEqual(H.post(sid, "c0", tp, "japanese").ctx, "", "the slow earlier call no longer carries it");
});
test("an already judged block is not flagged again", () => {
  const sid = H.sid("judged");
  H.seed(sid, { count: 3, epoch: 0, calls: [], judged: "j1" });
  const tp = write(`${sid}.jsonl`, [T.prompt("go"), T.text(EN, "j1"), T.tool("j2"), T.result()]);
  assert.strictEqual(H.post(sid, "c1", tp, "japanese").ctx, "");
});
test("an expired read is not recorded as judged: the next call re-reads the block and corrects it", () => {
  const sid = H.sid("expired");
  H.seed(sid, { count: 3, epoch: 0, calls: [] });
  // The 300 KB tool record puts the block past the first tail window, so the reader checks its deadline.
  const tp = write(`${sid}.jsonl`, [T.prompt("go"), T.text(EN, "x1"), T.tool("x2", "x".repeat(300 * 1024)), T.result()]);
  const first = H.post(sid, "c1", tp, "japanese", {}, H.skewEnv());
  assert.strictEqual(first.code, 0, first.err);
  assert.ok(!first.ctx.includes("[conv-lang correction]"), `an undecidable read emits no correction: ${first.ctx}`);
  assert.deepStrictEqual([H.car(sid).count, H.car(sid).judged], [4, undefined], "counted, not judged");
  const second = H.post(sid, "c2", tp, "japanese");
  assert.strictEqual(second.ctx, `${CORRECTION}\n${H.directive()}`);
  assert.deepStrictEqual([H.car(sid).count, H.car(sid).judged], [5, "x1"]);
});
test("wrapper first, then reinject, on one tool_use_id: the wrapper leaves the ledger alone, the correction comes once", () => {
  const sid = H.sid("wrap-first");
  H.seed(sid, { count: 3, epoch: 0, calls: [] });
  const tp = write(`${sid}.jsonl`, [T.prompt("go"), T.text(EN, "w1"), T.tool("w2"), T.result()]);
  const w = H.wrap(sid, "c1", tp, "japanese", "LATER-HOOK");
  assert.strictEqual(w.code, 0, w.err);
  assert.strictEqual(w.text, "LATER-HOOK", "a main PostToolUse call: the wrapper returns the text unchanged");
  assert.deepStrictEqual([H.car(sid).count, H.car(sid).judged], [3, undefined], "the wrapper neither counts nor judges");
  const r = H.post(sid, "c1", tp, "japanese");
  assert.strictEqual(r.ctx, `${CORRECTION}\n${H.directive()}`);
  assert.deepStrictEqual([H.car(sid).count, H.car(sid).judged], [4, "w1"], "the reinject counts and judges the call");
  assert.strictEqual(H.post(sid, "c1", tp, "japanese").ctx, "", "a repeat of the call emits nothing");
  assert.strictEqual(H.wrap(sid, "c1", tp, "japanese", "LATER-HOOK").text, "LATER-HOOK");
  assert.strictEqual(H.car(sid).count, 4, "the same tool_use_id is not counted twice");
});
caseEnd();

caseBegin("no-correction-outside-scope", "hooks/conv-lang-reinject.js");
test("a Japanese block, a non-japanese CONV_LANG, or a subagent call gets no correction", () => {
  const ja = H.sid("ja");
  H.seed(ja, { count: 3, epoch: 0, calls: [] });
  const tja = write(`${ja}.jsonl`, [T.prompt("go"), T.text("ledger の count を 0 に戻しました。", "g1"), T.tool("g2"), T.result()]);
  assert.strictEqual(H.post(ja, "c1", tja, "japanese").ctx, "");
  for (const lang of ["french", "english", "any"]) {
    const sid = H.sid(`lang-${lang}`);
    H.seed(sid, { count: 3, epoch: 0, calls: [] });
    const tp = write(`${sid}.jsonl`, [T.prompt("go"), T.text(EN, "l1"), T.tool("l2"), T.result()]);
    const r = H.post(sid, "c1", tp, lang);
    assert.ok(!r.ctx.includes("[conv-lang correction]"), `${lang}: ${r.ctx}`);
    assert.ok(!(H.car(sid) || {}).judged, `${lang}: no judgement`);
  }
  const sub = H.sid("sub");
  H.seed(sub, { count: 3, epoch: 0, calls: [] });
  const tsub = write(`${sub}.jsonl`, [T.prompt("go"), T.text(EN, "b1"), T.tool("b2"), T.result()]);
  assert.strictEqual(H.post(sub, "c1", tsub, "japanese", { agent_id: "agent-9" }).ctx, "");
  assert.deepStrictEqual([H.car(sub).count, H.car(sub).judged], [3, undefined], "a subagent call is not counted or judged");
});
caseEnd();
