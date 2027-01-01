"use strict";
// QCD-KPI cut and renderParts cases of tests/hooks/feature-3056-pm-level-output-budget.js (No case markers: the
// dispatcher wraps each exported function in caseBegin/caseEnd).
//   qcdCut       renderQcdKpiBlock({maxBytes}): SOFT rows drop before HARD ones, into the #3331 omitted line.
//   renderParts  #3056 p3 Step 1: face.renderParts(budget) -> {text, rest}; rest is the cut lines (string or array).
//   laterCut     #3331: rows only the PM block's own budget drops join the same omitted line.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../feature-3228-qcd-kpi/omitted-line");
const { restOf } = require("../feature-3228-qcd-kpi/expected-seed");

module.exports = function cases({ TMP, X, B, lib, big, PM_BODY, DELTA, HARD_IDS }) {
  const { W8, POINTER, H, bytes, ledgerRows } = B;

  function qcdCut() {
    test("T3 renderQcdKpiBlock(now, {maxBytes}): SOFT lines drop before HARD ones, each named in the omitted line", () => {
      const dir = path.join(TMP, "qcd-unit");
      fs.mkdirSync(path.join(dir, "logs"), { recursive: true });
      const spec = O.smallSpec(5, 10);
      fs.writeFileSync(path.join(dir, "logs", "qcd-kpi-ledger.jsonl"), ledgerRows(spec).map((x) => JSON.stringify(x)).join("\n") + "\n");
      // A fresh spike result with no spikes, so no #3328 S11 `spike(stale)` line joins the 16 counted lines.
      fs.writeFileSync(path.join(dir, "logs", "qcd-kpi-spike.json"), JSON.stringify({ computed_at: new Date().toISOString(), day: null, spikes: [], data_short: 0 }));
      const saved = process.env.AGENTS_STATE_DIR;
      process.env.AGENTS_STATE_DIR = dir;
      try {
        const q = lib("hooks/lib/qcd-kpi/inject.js");
        const block = (maxBytes) => big.w.within(() => q.renderQcdKpiBlock(new Date(), { maxBytes }));
        const full = block(1000000);
        assert.strictEqual(restOf(full).length, 16, `the uncut block has every row: ${String(full).slice(0, 200)}`);
        const cut = block(1500);
        assert.ok(bytes(cut) <= 1500, `${bytes(cut)} bytes > 1500`);
        for (let i = 0; i < 5; i++) assert.match(cut, new RegExp(`^kpi-hard-${i} HARD `, "m"), `HARD kpi-hard-${i} dropped`);
        const { omitted } = O.checkCover(cut, O.wantOf(spec), "cap 1500");
        assert.ok(omitted.length > 0 && omitted.every((x) => x.kind === "WARN"), JSON.stringify(omitted));
      } finally {
        if (saved === undefined) delete process.env.AGENTS_STATE_DIR; else process.env.AGENTS_STATE_DIR = saved;
      }
    });
  }

  // withFace(sc, md, fn) -> fn(the PM face of the scenario under that md, default the SSOT md), env pinned while fn runs.
  function withFace(sc, md, fn) {
    const saved = { md: process.env[W8.MD_ENV], st: process.env.AGENTS_STATE_DIR };
    process.env[W8.MD_ENV] = md || W8.SSOT_MD;
    process.env.AGENTS_STATE_DIR = sc.stateDir;
    try {
      sc.seedState();
      return sc.w.within(() => {
        const p = lib("hooks/lib/pm-instructions/inject.js").preparePmInjection(sc.sid, { timing: "session-start", cwd: X.S.repo });
        assert.strictEqual(typeof (p && p.renderParts), "function", "the PM face has no renderParts (not implemented yet)");
        return fn(p);
      });
    } finally {
      for (const [k, v] of [[W8.MD_ENV, saved.md], ["AGENTS_STATE_DIR", saved.st]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  }
  const restLines = (rest) => (Array.isArray(rest) ? rest.join("\n") : String(rest || "")).split("\n").filter((l) => l !== "");
  // partsCover(p, b, label) -> text within b, text body + rest = the whole render's lines in order, no line split. The
  // #3331 omitted line is outside the comparison: each budget has its own.
  function partsCover(p, b, label) {
    const kept = (l) => l !== "" && !l.startsWith("omitted:");
    const whole = p.renderWithin(1000000).split("\n").filter(kept);
    const { text, rest } = p.renderParts(b);
    assert.ok(bytes(text) <= b, `${label}: text ${bytes(text)} bytes > ${b}`);
    const r = restLines(rest).filter(kept);
    const t = text.split("\n").filter(kept);
    const body = r.length ? t.slice(0, -1) : t;
    for (const l of r) assert.ok(whole.includes(l), `${label}: a rest line is not a whole line of the render: ${l.slice(0, 80)}`);
    assert.deepStrictEqual(body.filter((l) => whole.includes(l)).concat(r), whole.filter((l) => body.includes(l) || r.includes(l)), `${label}: text + rest keep the render's order`);
    for (const l of whole) assert.ok(body.includes(l) || r.includes(l), `${label}: a line is in neither text nor rest: ${l.slice(0, 80)}`);
    return { text, t, r };
  }

  function renderParts() {
    test("p3 renderParts: an ample budget gives the whole render and an empty rest", () => withFace(big, null, (p) => {
      const { r, text } = partsCover(p, 1000000, "ample");
      assert.strictEqual(r.length, 0, "rest is empty");
      assert.ok(!text.split("\n").includes(POINTER), "no pointer when nothing is cut");
    }));
    test("p3 renderParts(minimalBytes): the minimal form stays in text, the cut lines go to rest, the last text line announces the rest", () => withFace(big, null, (p) => {
      const { text, t, r } = partsCover(p, p.minimalBytes, "minimal");
      assert.ok(r.length > 0, "the big fixture leaves a rest at the minimal budget");
      assert.strictEqual(t[0], H("pml2"), "the header leads the text");
      for (const l of DELTA) assert.ok(text.includes(l), `the minimal form keeps the whole PML2 delta: ${l.slice(0, 80)}`);
      for (const id of HARD_IDS) assert.ok(text.includes(id), `the minimal form keeps HARD row ${id}`);
      const last = t[t.length - 1];
      assert.notStrictEqual(last, POINTER, "the announce line is not the pointer (the pointer is for a failed enqueue)");
      assert.ok(bytes(last) <= bytes(POINTER), `the announce line is not longer than the pointer: ${last}`);
      assert.ok(!PM_BODY.includes(last), `the last text line is an announce line, not a body line: ${last}`);
    }));
    test("p3 renderParts over a budget sweep: every budget keeps line bounds and order", () => withFace(big, null, (p) => {
      const top = bytes(p.renderWithin(1000000));
      for (let b = p.minimalBytes; b <= top + 64; b += 97) partsCover(p, b, `budget ${b}`);
    }));
    test("p3 renderParts with 3-byte body lines: no line is split and text stays valid UTF-8", () => {
      const ssot = W8.contractText().split(/\r?\n/);
      const at = ssot.indexOf("### Session start") + 1;
      const ja = Array.from({ length: 12 }, (_, i) => `- JA-${i} ${String.fromCodePoint(0x3042).repeat(150)}`);
      const md = X.S.md("render-parts-ja", ssot.slice(0, at).concat(ja, ssot.slice(at)).join("\n"));
      withFace(big, md, (p) => {
        const top = bytes(p.renderWithin(1000000));
        for (let b = p.minimalBytes; b <= top + 64; b += 131) {
          const { t, r } = partsCover(p, b, `ja budget ${b}`);
          for (const l of ja) assert.ok(t.includes(l) || r.includes(l), `ja budget ${b}: ${l.slice(0, 12)} split or lost`);
        }
      });
    });
  }

  function laterCut() {
    // Small enough that the QCD-KPI block's own 2048-byte cap drops nothing: every drop below is the later stage's.
    const spec = O.smallSpec(2, 8);
    const want = O.wantOf(spec);
    const small = X.scenario({ level: "pml2", issues: 4, ledger: spec, ui: 0, inbox: 0, sessions: 1 });
    for (const [name, textOf] of [["renderParts", (p, b) => p.renderParts(b).text], ["renderWithin", (p, b) => p.renderWithin(b)]]) {
      test(`3331 ${name}: a WARN row only the PM block's budget drops is in the omitted line, whole, at every budget`, () => withFace(small, null, (p) => {
        assert.strictEqual(O.checkCover(p.renderWithin(1000000), want, "fixture").omitted.length, 0, "fixture: the first stage drops nothing");
        const counts = new Set();
        for (let b = p.minimalBytes; b <= p.minimalBytes + 900; b += 53) {
          const text = textOf(p, b);
          assert.ok(bytes(text) <= b, `budget ${b}: ${bytes(text)} bytes`);
          const { omitted } = O.checkCover(text, want, `budget ${b}`);
          assert.ok(omitted.every((x) => x.kind === "WARN"), `budget ${b}: a HARD row was dropped`);
          counts.add(omitted.length);
        }
        assert.ok([...counts].some((n) => n > 0 && n < 8), `no budget dropped only some WARN rows: ${[...counts]}`);
      }));
    }
  }

  return { qcdCut, renderParts, laterCut };
};
