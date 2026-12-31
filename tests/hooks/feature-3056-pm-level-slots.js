"use strict";
// Tests: hooks/pm-duties-slot.js, hooks/pm-duties-slot/gate.js, hooks/pm-duties-slot/emit.js, hooks/lib/pm-instructions/parts.js, hooks/lib/peer-address/probe.js, hooks/lib/pm-instructions/delivery.js, hooks/lib/pm-instructions/delivered-marks.js, hooks/conv-lang-reinject.js, hooks/session-start.js, settings.json
// Tags: TL2, scope:issue-specific, issue-3056, pm-level, pm-duties-delivery, pm-duties-slot, continuation-sidecar, fail-open, peer-probe, issue-3331, omitted-line
// #3056 p3 S1/S2: the duties reach the context in one event as part 0 (the body hook) plus parts 1..n (slot k prints part
// k). Assumed contract (detail plan S1; open names fixed here): delivery.partsOf({timing, now}) -> {set, parts:[{k, n, text,
// digest}]}, set = sha256(digests joined).slice(0, 12); the part head and the part 0 notice match PART_HEAD_RE / PARTS_NOTICE_RE
// (world.js); slot k marks <sid>.control/pm-duties-delivered-<k>.json with the part's digest.
// Split, in feature-3056-pm-level-slots/: world.js (loading it isolates the process); gate-cases.js (gate and drain cases).
// TL3 gap (what this test does NOT catch):
// - whether Claude Code puts several additionalContext outputs of one event into the same turn (detail S10).
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const { caseBegin, caseEnd } = require("../lib/harness");
const V = require("./feature-3056-pm-level-slots/world");
const G = require("./feature-3056-pm-level-slots/gate-cases");
const O = require("./feature-3228-qcd-kpi/omitted-line");
const { test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { B, DL, partsNow, setOf, bytes, PART_HEAD_RE, PARTS_NOTICE_RE, LIMIT } = V;
const body = (p) => String(p.text).split("\n").slice(1);
const PM_LINES = () => B.sectionLines("PM session", "Session start");
// inOrder(hay, lines) -> the first line of `lines` not found in hay after the previous one, or null.
function inOrder(hay, lines) {
  let at = 0;
  for (const l of lines) { const i = hay.indexOf(l, at); if (i < 0) return l; at = i + l.length; }
  return null;
}

caseBegin("slots-parts-pure", "hooks/lib/pm-instructions/delivery.js");
test("partsOf gives the same parts for the same input, numbered 1..n, each under SLOT_PART_MAX_BYTES with its head line", () => {
  const a = partsNow("session-start");
  const b = partsNow("session-start");
  assert.deepStrictEqual(a, b, "partsOf is not a pure function of {md, ledger, timing}");
  assert.strictEqual(DL().SLOT_PART_MAX_BYTES, DL().CHUNK_MAX_BYTES, "SLOT_PART_MAX_BYTES = CHUNK_MAX_BYTES (S1-1)");
  assert.ok(Array.isArray(a.parts) && a.parts.length >= 1, JSON.stringify(a).slice(0, 300));
  assert.match(a.set, /^[0-9a-f]{12}$/);
  assert.strictEqual(a.set, setOf(a.parts), "set = the first 12 hex of sha256 over the digests joined");
  const n = a.parts.length;
  a.parts.forEach((p, i) => {
    assert.deepStrictEqual([p.k, p.n], [i + 1, n], `part ${i + 1} numbering`);
    assert.ok(typeof p.digest === "string" && p.digest !== "", `part ${p.k} digest`);
    assert.ok(bytes(p.text) <= DL().SLOT_PART_MAX_BYTES, `part ${p.k}: ${bytes(p.text)} bytes`);
    const h = String(p.text).split("\n")[0];
    const m = h.match(PART_HEAD_RE);
    assert.ok(m, `part ${p.k} head line: ${h}`);
    assert.deepStrictEqual([Number(m[1]), Number(m[2]), m[3]], [p.k, n, a.set]);
    assert.ok(h.includes("part 0"), `the head says the part is valid only with its part 0: ${h}`);
  });
  assert.strictEqual(new Set(a.parts.map((p) => p.digest)).size, n, "digests are per part");
});
test("parts hold every PM session line in order and the QCD-KPI lines outside the minimal form (SOFT in, HARD out)", () => {
  for (const timing of ["session-start", "compaction"]) {
    const all = partsNow(timing).parts.map((p) => body(p).join("\n")).join("\n");
    assert.strictEqual(inOrder(all, PM_LINES()), null, `${timing}: a PM session line is missing or out of order`);
    assert.ok(all.includes("kpi-soft-00"), `${timing}: the first SOFT row belongs to the parts`);
    // The omitted line (#3331) may name a HARD row; only its detail line is barred from the parts.
    assert.ok(!all.split("\n").some((l) => l.startsWith("kpi-hard-00 ")), `${timing}: a HARD row belongs to part 0 (the minimal form), not to the parts`);
  }
});
caseEnd();

caseBegin("slots-settings-registration", "settings.json");
test("settings.json registers pm-duties-slot.js 1..N once each under SessionStart (timeout 5) and UserPromptSubmit (timeout 10), n <= N", () => {
  const ss = V.slotCount("SessionStart");
  const up = V.slotCount("UserPromptSubmit");
  const n = V.N();
  const want = Array.from({ length: n }, (_, i) => String(i + 1));
  assert.deepStrictEqual(ss.ks, want, "SessionStart slots");
  assert.deepStrictEqual(up.ks, want, "UserPromptSubmit slots (the same N)");
  assert.ok(ss.timeouts.every((t) => t === 5), `SessionStart timeouts: ${ss.timeouts}`);
  assert.ok(up.timeouts.every((t) => t === 10), `UserPromptSubmit timeouts: ${up.timeouts}`);
  for (const timing of ["session-start", "compaction"]) {
    const m = partsNow(timing).parts.length;
    assert.ok(m <= n, `${timing}: ${m} parts > ${n} slots (ARP-SLEFT: raise N and the registration in one PR)`);
  }
});
caseEnd();

caseBegin("slots-session-start-emit", "hooks/pm-duties-slot.js");
for (const [source, timing] of [["startup", "session-start"], ["resume", "session-start"], ["compact", "compaction"]]) {
  test(`SessionStart(${source}) of an active PM: slot k prints part k of partsOf(${timing}), slot k > n prints nothing`, () => {
    const sid = V.pmSid();
    const want = partsNow(timing);
    const n = want.parts.length;
    const rs = V.allSlots(V.ev(sid, "SessionStart", { source }));
    rs.forEach((r, i) => {
      const k = i + 1;
      assert.strictEqual(r.code, 0, V.brief(r));
      if (k > n) { assert.strictEqual(r.out.trim(), "", `slot ${k} > n=${n} prints nothing: ${V.brief(r)}`); assert.ok(!fs.existsSync(V.markPath(sid, k)), `slot ${k} wrote a mark`); return; }
      assert.ok(bytes(r.out) <= LIMIT, V.brief(r));
      assert.strictEqual(r.ctx, want.parts[i].text, `slot ${k} prints exactly part ${k}`);
      const mark = fs.existsSync(V.markPath(sid, k)) ? fs.readFileSync(V.markPath(sid, k), "utf8") : "";
      assert.ok(mark.includes(want.parts[i].digest), `slot ${k} marks its digest: ${mark}`);
    });
  });
}
test("SessionStart: part 0 of session-start.js and slots 1..N join into the minimal form plus every PM session line, one set", () => {
  const sid = V.pmSid({ level: "pml2" });
  const input = V.ev(sid, "SessionStart", { source: "startup" });
  const body0 = V.run("session-start.js", [], input);
  assert.strictEqual(body0.code, 0, V.brief(body0));
  const m = body0.ctx.match(PARTS_NOTICE_RE);
  assert.ok(m, `part 0 carries the parts notice: ${V.brief(body0)}`);
  const parts = V.allSlots(input).filter((r) => r.ctx);
  assert.strictEqual(parts.length, Number(m[1]), "the slots print the n part 0 announces");
  for (const r of parts) { const h = V.headOf(r.ctx); assert.ok(h && h[3] === m[2], `set of part 0 ${m[2]} vs ${r.ctx.split("\n")[0]}`); }
  assert.ok(body0.out.length <= LIMIT && parts.every((r) => bytes(r.out) <= LIMIT), "every output within 8192 bytes");
  assert.strictEqual(inOrder([body0.ctx].concat(parts.map((r) => r.ctx)).join("\n"), PM_LINES()), null, "a PM session line did not reach this event");
});
caseEnd();

caseBegin("slots-omitted-line-and-details", "hooks/session-start.js");
test("3331: with the queue free, part 0 names every WARN row in the omitted line and the parts hold their detail lines", () => {
  const spec = O.smallSpec(1, 4);
  const state = path.join(V.TMP, "agents-state-omitted");
  fs.mkdirSync(path.join(state, "logs"), { recursive: true });
  fs.writeFileSync(path.join(state, "logs", "qcd-kpi-ledger.jsonl"), B.ledgerRows(spec).map((r) => JSON.stringify(r)).join("\n") + "\n");
  const env = { AGENTS_STATE_DIR: state };
  const input = V.ev(V.pmSid({ level: "pml2" }), "SessionStart", { source: "startup" });
  const part0 = V.run("session-start.js", [], input, env);
  assert.strictEqual(part0.code, 0, V.brief(part0));
  const m = part0.ctx.match(PARTS_NOTICE_RE);
  assert.ok(m, `part 0 carries the parts notice: ${V.brief(part0)}`);
  const parts = Array.from({ length: Number(m[1]) }, (_, i) => V.slot(i + 1, input, env).ctx).join("\n");
  const warn = O.wantOf(spec).filter((x) => x.kind === "WARN");
  assert.deepStrictEqual(O.detailsOf(parts).sort(O.byId), warn, "the parts hold each WARN detail line once");
  assert.deepStrictEqual(O.checkCover(part0.ctx, O.wantOf(spec), "part 0").omitted.sort(O.byId), warn);
});
caseEnd();

caseBegin("slots-gate", "hooks/pm-duties-slot.js");
G.gates();
caseEnd();

caseBegin("slots-mark-drain-probe", "hooks/conv-lang-reinject.js");
G.drain();
caseEnd();

caseBegin("slots-require-allow-list", "hooks/pm-duties-slot.js");
// The slot decides from facts that one event's writes do not change (detail table): it must not load the readers of the
// assignment log or of the PML2 record (writer-common, scan, pml2, the level cache), nor any module that reads
// `.assignment_log`.
test("the slot process loads no assignment_log reader and no PML2 record reader", () => {
  if (!fs.existsSync(V.SLOT)) throw new Error("hooks/pm-duties-slot.js does not exist (not implemented yet)");
  const sid = V.pmSid({ level: "pml2" });
  const log = path.join(V.TMP, "slot-requires.txt");
  const env = V.w.env(Object.assign({}, V.ENV, { SLOT_REQUIRE_LOG: log }));
  const r = cp.spawnSync(process.execPath, ["-r", path.join(__dirname, "feature-3056-pm-level-slots", "capture-requires.js"), V.SLOT, "1"], { cwd: V.S.repo, env, input: JSON.stringify(V.ev(sid, "SessionStart")), encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, String(r.stderr));
  assert.ok(String(r.stdout).includes("PM duties part 1/"), `the slot printed part 1 (the gate passed): ${String(r.stdout).slice(0, 200)}`);
  const files = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((f) => path.relative(V.ROOT, f).replace(/\\/g, "/"));
  const DENY = ["hooks/pm-session/writer-common.js", "hooks/pm-session/scan.js", "hooks/pm-session/pml2.js", "hooks/user-prompt-submit-issue-title/level.js"];
  const bad = files.filter((f) => DENY.includes(f) || (f.startsWith("hooks/") && /\.assignment_log\b/.test(fs.readFileSync(path.join(V.ROOT, f), "utf8"))));
  assert.deepStrictEqual(bad, [], `the slot loaded a reader it must not use: ${bad}`);
});
caseEnd();
