"use strict";
// The D-OIS line in the QCD-KPI block and in the PM block, for tests/hooks/feature-3383-d-ois-line.js (#3383).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./fixture");
const N = require("../feature-3019-pm-instructions/world");

const { K, dOis, failed, LINE, T } = F;
const LEVELS = ["pml1", "pml2"];
const NO_LEDGER = /no QCD-KPI ledger/;
// second(h, opts) — the block, after checking that the line right after its header is the D-OIS line.
function withLine(h, opts) {
  const text = F.block(h, opts);
  assert.strictEqual(typeof text, "string", `a block, got ${JSON.stringify(text)}`);
  const lines = text.split("\n");
  assert.match(lines[0], /^\[qcd-kpi/);
  assert.strictEqual(lines[1], F.line(h), "the line right after the header is the D-OIS line");
  return text;
}

function blockCases() {
  for (const level of LEVELS) {
    for (const kpi of ["on", "off"]) {
      for (const audit of ["on", "off"]) {
        test(`${level}, RUN_QCD_KPI=${kpi}, RUN_AUDIT_TEST_DEBT=${audit}: the block starts with the D-OIS line`, () => {
          const h = F.host({ rows: [dOis({ warn: LINE })], keys: { RUN_QCD_KPI: kpi, RUN_AUDIT_TEST_DEBT: audit } });
          assert.ok(withLine(h, { level }).includes("3.7"));
        });
      }
    }
    test(`${level}: the smallest block (maxBytes 0) still carries the D-OIS line`, () => {
      const rows = [dOis(), ...Array.from({ length: 5 }, (_, i) => K.ledgerRow({ kpi_id: `X${i}`, warn: LINE, measured_at: T(9) }))];
      withLine(F.host({ rows }), { level, maxBytes: 0, keepHard: true });
    });
    test(`${level}: the D-OIS line counts in the byte limit`, () => {
      const rows = [dOis(), ...Array.from({ length: 60 }, (_, i) => K.ledgerRow({ kpi_id: `WIDE-KPI-${i}`, warn: LINE, measured_at: T(9) }))];
      const text = withLine(F.host({ rows }), { level });
      assert.match(text, /omitted: /, "premise: the rows overflow the block");
      assert.ok(Buffer.byteLength(text, "utf8") <= 2048, `${Buffer.byteLength(text, "utf8")} bytes`);
    });
    test(`${level}: with nothing broken the block is the header and the D-OIS line, never null`, () => {
      withLine(F.host({ rows: [dOis()] }), { level });
    });
    test(`${level}: an unreadable ledger still gives the header and the D-OIS line`, () => {
      const h = F.host({ rows: [dOis()] });
      F.unreadable(h);
      withLine(h, { level });
    });
  }
}

function idlePcCases() {
  const old = (h) => new Date(Date.parse(F.NOW) - h * 86400000).toISOString();
  const rows = [
    dOis({ measured_at: old(10), hard: LINE }),
    K.ledgerRow({ kpi_id: "X-OLD", measured_at: old(10), hard: LINE }),
    K.ledgerRow({ kpi_id: "X-FAILED", status: "unmeasured", value: null, reason: "fixture-old-failure", measured_at: old(10) }),
  ];
  test("the PC in charge lists old and failed KPIs as unmeasured", () => {
    assert.match(F.block(F.host({ rows }), { level: "pml1" }), /unmeasured: .*X-OLD/);
  });
  const IDLE = [["another PC in charge", { lastRead: "other" }], ["the uninstall mark", { uninstalled: true }], ["RUN_QCD_KPI off", { keys: { RUN_QCD_KPI: "off" } }]];
  for (const [name, o] of IDLE) {
    test(`${name}: old values and old failures are not reported, the last D-OIS value is`, () => {
      const text = withLine(F.host({ rows, ...o }), { level: "pml1" });
      assert.ok(text.split("\n")[1].includes("3.7"));
      assert.ok(!/unmeasured|stale\)|X-OLD|X-FAILED|over HARD/.test(text), text);
    });
    test(`${name}: a missing ledger says nothing about the timer`, () => {
      const text = withLine(F.host({ rows: null, ...o }), { level: "pml1" });
      assert.ok(!NO_LEDGER.test(text), text);
    });
  }
  test("the PC in charge without a ledger keeps the timer state line", () => {
    assert.match(withLine(F.host({ rows: null }), { level: "pml1" }), NO_LEDGER);
  });
}

function processCases() {
  for (const [name, o] of [["this PC in charge", {}], ["an empty record", { lastRead: "empty" }], ["another PC in charge", { lastRead: "other" }]]) {
    test(`showing the line and the block starts no process: ${name}`, () => {
      const h = F.host({ rows: [dOis(), failed()], ...o });
      F.seedPm(h);
      assert.deepStrictEqual(F.started(h, { call: "line", lang: "english" }), []);
      assert.deepStrictEqual(F.started(h, { call: "block", opts: { level: "pml1" } }), []);
    });
  }
}

const S = N.makeShared(path.join(F.TMP, "pm-world-shared"));
const recent = (h) => new Date(Date.now() - h * 3600000).toISOString();
// pmWorld(name, level) -> {w, sid, extra}: a PM session whose agents-state dir holds a fresh D-OIS value.
function pmWorld(name, level) {
  const w = N.makeWorld(S, name);
  const sid = F.P.uuid(0x33850000 + S.count++);
  const pm = F.P.pm({ id: "pm-oisworldaa", name: "PM-ois", issues: [101] });
  if (level === "pml2") pm.pml2 = { repos: [{ repo: "o/r", at: recent(48) }], all: null };
  if (level) w.pm(sid, pm); else { w.plain(sid); w.intent(sid, ["#101"]); }
  const state = path.join(w.dir, "agents-state");
  K.writeLines(K.ledgerPathIn(path.join(state, "logs")), [dOis({ measured_at: recent(3) })]);
  return { w, sid, extra: { AGENTS_STATE_DIR: state, CONV_LANG: "english", MAX_SESSIONS_PER_HOST: "7", NODE_OPTIONS: null } };
}
S.count = 0;
const shown = (text) => String(text).split("\n").filter((l) => l.includes("D-OIS") && l.includes("3.7"));

function pmBlockCases() {
  const short = S.md("short", N.fixtureMd());
  const long = S.md("long", N.fixtureMd({ body: { h2: "PM session", h3: "Session start", text: "- a long duty line\n".repeat(900) } }));
  for (const level of LEVELS) {
    test(`${level}: the duties carry the D-OIS line once`, () => {
      const { w, sid, extra } = pmWorld(`whole-${level}`, level);
      const { value } = w.probe({ sid, deadline: "hook" }, { ...extra, [N.MD_ENV]: short });
      assert.ok(value.includes(N.mark(N.byKey("pm", "session-start"))), "premise: the duties are there");
      assert.strictEqual(shown(value).length, 1, value.slice(-600));
    });
    test(`${level}: duties cut to the size limit are still followed by the D-OIS line`, () => {
      const { w, sid, extra } = pmWorld(`cut-${level}`, level);
      const { value } = w.probe({ sid, deadline: "hook" }, { ...extra, [N.MD_ENV]: long });
      assert.match(value, /truncated at /, "premise: the duties were cut");
      assert.strictEqual(shown(value).length, 1, value.slice(-600));
      assert.ok(value.indexOf(shown(value)[0]) > value.indexOf("truncated at "), "after the body");
    });
    test(`${level}: SessionStart shows the D-OIS line`, () => {
      const { w, sid, extra } = pmWorld(`start-${level}`, level);
      const r = w.hook("session-start.js", sid, "SessionStart", { ...extra, [N.MD_ENV]: long });
      assert.strictEqual(r.code, 0, r.err);
      assert.strictEqual(shown(r.ctx).length, 1, r.ctx.slice(0, 900));
    });
    test(`${level}: the smallest PM block keeps the D-OIS line`, () => {
      const h = F.host({ rows: [dOis({ measured_at: recent(3) })] });
      const sid = F.seedPm(h, { pml2: level === "pml2" });
      const face = F.probe(h, { call: "face", sid, cwd: h.root }, { [N.MD_ENV]: long });
      assert.ok(face, "premise: the session is a PM");
      assert.strictEqual(shown(face.smallest).length, 1, face.smallest);
      assert.strictEqual(shown(face.part0).length, 1, face.part0);
    });
  }
  test("a workflow session gets its duties without the QCD-KPI block", () => {
    const { w, sid, extra } = pmWorld("plain", null);
    const { value } = w.probe({ sid, deadline: "hook" }, { ...extra, [N.MD_ENV]: short });
    assert.ok(!/\[qcd-kpi/.test(String(value)));
    fs.accessSync(path.join(F.P.ROOT, "hooks", "lib", "qcd-kpi", "d-ois-line.js"));
  });
}

module.exports = { blockCases, idlePcCases, processCases, pmBlockCases };
