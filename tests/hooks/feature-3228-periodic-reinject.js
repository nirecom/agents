"use strict";
// Tests: hooks/lib/periodic-reinject.js, hooks/conv-lang-reinject.js, hooks/post-compact.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3228, reinject, pm-session, post-tool-use, post-compact, sidecar, conv-lang
// #3228 S7/S8 (detail plan), as changed by #3056 branch B: the reinject hook carries two payloads, conv-lang
// and PM (duties + QCD-KPI block). The PM payload is once-only: 128 KB of growth no longer brings it back;
// PostCompact moves the baseline and arms it, so the next PostToolUse carries it exactly once; a session
// with no active payload never touches the sidecar.
// TL3 gap: a real Claude Code host firing PostToolUse / PostCompact in one session.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../bin/feature-3228-qcd-kpi/fixture");
const W8 = require("./feature-3019-pm-instructions/world");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "periodic-reinject-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts-top");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
const KB128 = 128 * 1024;
const SIDECAR = "conv-lang-reinject.json";
const CONV_HEAD = "Respond to the user in japanese.";

const S = W8.makeShared(TMP);
const w = W8.makeWorld(S, "reinject");
const STATE = path.join(TMP, "agents-state");
F.writeLines(F.ledgerPathIn(path.join(STATE, "logs")), [F.ledgerRow({ kpi_id: "Q6", unit: "h", value: 200, baseline: 24,
  measured_at: new Date().toISOString(), hard: { breached: true, terms: ["abs"], reference: false } })]);
const ENV = (lang) => ({ AGENTS_STATE_DIR: STATE, CONV_LANG: lang });
const tpath = (sid) => path.join(S.transcripts, `${sid}.jsonl`);
const grow = (sid, n) => fs.appendFileSync(tpath(sid), "x".repeat(n));
const size = (sid) => fs.statSync(tpath(sid)).size;
const sidecar = (sid) => path.join(w.state, `${sid}.control`, SIDECAR);
const baseline = (sid) => (fs.existsSync(sidecar(sid)) ? JSON.parse(fs.readFileSync(sidecar(sid), "utf8")).baselineBytes : undefined);
const post = (sid, lang) => w.hook("conv-lang-reinject.js", sid, "PostToolUse", ENV(lang), { tool_name: "Bash" });
let seq = 0;
function pmSession() {
  const sid = W8.P.uuid(0x32281000 + ++seq);
  w.pm(sid, W8.P.pm({ id: `pm-reinj${String(seq).padStart(5, "0")}`, name: `PM-r${seq}`, issues: [5200 + seq] }));
  grow(sid, 5000);
  return sid;
}

caseBegin("pm-payload-not-periodic", "hooks/lib/periodic-reinject.js");
test("3228 S8 (#3056 inverted): a PM session with a noop CONV_LANG gets nothing after 128 KB of growth", () => {
  const sid = pmSession();
  const first = post(sid, "english");
  assert.strictEqual(first.ctx, "", first.ctx);
  assert.strictEqual(baseline(sid), 5000, "the first PostToolUse must write the baseline");
  grow(sid, KB128 + 10);
  const r = post(sid, "english");
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.ctx, "", `the growth run must not carry the PM payload: ${r.ctx.slice(0, 300)}`);
});
test("3228 S8 (#3056 inverted): a PM session with CONV_LANG=japanese gets only the CONV_LANG directive", () => {
  const sid = pmSession();
  post(sid, "japanese");
  grow(sid, KB128 + 10);
  const r = post(sid, "japanese");
  assert.ok(r.ctx.includes(CONV_HEAD), r.ctx.slice(0, 300));
  assert.ok(!r.ctx.includes("[pm-instructions role=pm ") && !r.ctx.includes("[qcd-kpi"), r.ctx.slice(0, 300));
  assert.strictEqual(baseline(sid), size(sid));
});
test("3228 S8: below 128 KB of growth a PM session gets nothing", () => {
  const sid = pmSession();
  post(sid, "english");
  grow(sid, KB128 - 100);
  assert.strictEqual(post(sid, "english").ctx, "");
});
caseEnd();

caseBegin("post-compact-resets-baseline", "hooks/post-compact.js");
test("3228 S8: PostCompact moves the baseline to the transcript size", () => {
  const sid = pmSession();
  post(sid, "japanese");
  grow(sid, KB128 + 10);
  const r = w.hook("post-compact.js", sid, "PostCompact", ENV("japanese"));
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(baseline(sid), size(sid));
});
test("3228 S8 (#3056 branch B): the PostToolUse right after PostCompact carries the PM payload once", () => {
  const sid = pmSession();
  post(sid, "japanese");
  grow(sid, KB128 + 10);
  w.hook("post-compact.js", sid, "PostCompact", ENV("japanese"));
  const r = post(sid, "japanese");
  assert.strictEqual(r.ctx.split("[pm-instructions role=pm ").length - 1, 1, r.ctx.slice(0, 300));
  assert.ok(r.ctx.includes("[qcd-kpi") && /^Q6 HARD /m.test(r.ctx), r.ctx.slice(-400));
  assert.strictEqual(post(sid, "japanese").ctx, "", "the PM payload must not come twice");
});
caseEnd();

caseBegin("inactive-session-untouched", "hooks/conv-lang-reinject.js");
test("3228 S7: a non-PM session with a noop CONV_LANG writes no sidecar and emits nothing", () => {
  const sid = W8.P.uuid(0x32282001);
  w.plain(sid);
  grow(sid, KB128 * 2);
  const r = post(sid, "english");
  assert.deepStrictEqual([r.code, r.ctx, fs.existsSync(sidecar(sid))], [0, "", false]);
});
caseEnd();

caseBegin("reset-baseline-export", "hooks/lib/periodic-reinject.js");
test("3228 S7: periodic-reinject.js exports resetBaseline(sid, transcriptPath)", () => {
  const lib = require(path.join(W8.ROOT, "hooks", "lib", "periodic-reinject.js"));
  assert.strictEqual(typeof lib.resetBaseline, "function");
});
caseEnd();
