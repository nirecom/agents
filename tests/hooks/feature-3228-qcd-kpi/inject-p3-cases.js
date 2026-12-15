"use strict";
// #3228 p3 render cases of tests/hooks/feature-3228-qcd-kpi-inject.js (No case markers: the dispatcher wraps each
// exported function in caseBegin/caseEnd). renderQcdKpiBlock(now, opts) per the detail plan, stage 2:
//   p3-5 an `empty` row is never shown (not unmeasured, not Jev); a stale one is `<id>(stale)`.
//   p3-6 one line per KPI, chosen non-reference HARD > SOFT > reference HARD; keepHard keeps only non-reference
//        HARD lines and the drop order is reference HARD -> SOFT -> non-reference HARD.
//   p3-7 a space between the value and its unit.
//   p3-9 opts.level "pml2": the KPI list line right after the header, outside fit, even with no ledger or an empty
//        block; with the list unreadable the old output (null included) comes back; other levels unchanged.
//   census/display/jev: the pml2 census header, rounded numbers and the ` jev=unmeasured` mark (#3228 detail).
const { test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../bin/feature-3228-qcd-kpi/fixture");
const P = require("../../lib/pm-state-fixture");

const PROBE = path.join(__dirname, "render-probe.js");
const STUB = path.join(__dirname, "sets-stub.js");
const V1 = JSON.parse(fs.readFileSync(path.join(F.ROOT, "bin", "lib", "qcd-kpi", "sets", "v1.json"), "utf8"));
const LIST = `KPIs (v1): ${V1.kpis.map((k) => k.id).join(" ")} — read with \`bin/qcd-kpi show\``;
const HEADER = "[qcd-kpi]";
// #3228: a pml2 block's header is the census header; block() points CLAUDE_CONFIG_DIR at a dir with no sessions/, so
// unless a case passes its own Claude config dir the census is unknown.
const PML2_HEADER = "[qcd-kpi qcd_max_fixer_sessions=unknown max=7]";
const NO_LEDGER = "no QCD-KPI ledger (nightly jobs not installed)";
const broke = (terms, reference = false) => ({ breached: true, terms, reference });
const NOT_JUDGED = { breached: false, terms: [], reference: false };
const fresh = "2026-12-05T02:00:00.000Z";
const linesOf = (out) => String(out).split("\n");
const row = (over) => F.ledgerRow(Object.assign({ owner_pm: "pm-ownerp3001", measured_at: fresh, baseline: 20 }, over));
const empty = (over) => row(Object.assign({ status: "empty", value: null, reason: "no PR merged in the window", soft: NOT_JUDGED, hard: NOT_JUDGED }, over));

// cases({TMP, CFG, NOW, stateWith}) -> one function per case; block(rows, opts, env) runs renderQcdKpiBlock(NOW, opts)
// in a child (opts undefined -> no opts argument); env QCD_TEST_SETS_MODE breaks the KPI set dir via sets-stub.js.
module.exports = function cases({ TMP, CFG, NOW, stateWith }) {
  function block(rows, opts, env = {}) {
    // HOME / USERPROFILE: the census reads <os.homedir()>/.agents/session-reservations; never the developer's real one.
    const e = Object.assign({}, process.env, { AGENTS_STATE_DIR: stateWith(rows), AGENTS_MAIN_ROOT: CFG, CONV_LANG: "english", CLAUDE_CONFIG_DIR: path.join(TMP, "p3-no-sessions", ".claude"), HOME: path.join(TMP, "p3-home"), USERPROFILE: path.join(TMP, "p3-home"), QCD_TEST_SETS_MODE: "", QCD_TEST_SETS_DIR: "" }, env);
    delete e.CLAUDE_CODE_SESSION_ID;
    if (!("MAX_SESSIONS_PER_HOST" in env)) delete e.MAX_SESSIONS_PER_HOST;
    const args = ["--require", STUB, PROBE, NOW, ...(opts === undefined ? [] : [JSON.stringify(opts)])];
    const r = cp.spawnSync(process.execPath, args, { cwd: TMP, env: e, encoding: "utf8", timeout: 30000 });
    if (r.status !== 0) throw new Error(`probe exit=${r.status}: ${String(r.stderr).split("\n").find((l) => /Error|Cannot find/.test(l)) || r.stderr}`);
    return JSON.parse(r.stdout).out;
  }
  const BROKEN = [row({ kpi_id: "Q6", unit: "h", value: 200, hard: broke(["abs"]) })];
  const QUIET = [row({ kpi_id: "C2" })];

  function emptyRows() {
    test("3228 p3-5: a fresh empty row alone -> null (nothing to say)", () => {
      assert.strictEqual(block([empty({ kpi_id: "Q6", cadence: "weekly" })]), null);
    });
    test("3228 p3-5: a fresh empty row is not on the `unmeasured:` line next to a real unmeasured row", () => {
      const out = block([empty({ kpi_id: "Q6", cadence: "weekly" }), row({ kpi_id: "Q3", status: "unmeasured", value: null, reason: "gh failed" })]);
      const line = linesOf(out).find((l) => l.startsWith("unmeasured:")) || "";
      assert.match(line, /\bQ3\(gh failed\)/, out);
      assert.ok(!/\bQ6\(/.test(line), out);
    });
    test("3228 p3-5: an empty row carrying jev_part unmeasured is not shown as unmeasured (Jev)", () => {
      const out = block([empty({ kpi_id: "Q6", cadence: "weekly", jev_part: "unmeasured" })]);
      assert.ok(out === null || !/\bQ6\(/.test(out), String(out));
    });
    test("3228 p3-5: a stale empty row -> `<id>(stale)`", () => {
      const out = block([empty({ kpi_id: "Q6", cadence: "daily", measured_at: "2026-12-01T03:00:00.000Z" })]);
      assert.match(String(out), /^unmeasured: .*\bQ6\(stale\)/m);
    });
    test("3228 p3-5: counterpart — a fresh unmeasured row is still `<id>(<reason>)`", () => {
      const out = block([row({ kpi_id: "Q6", cadence: "weekly", status: "unmeasured", value: null, reason: "gh failed" })]);
      assert.match(String(out), /^unmeasured: .*\bQ6\(gh failed\)/m);
    });
  }

  function oneLinePerKpi() {
    // The 12-08 Q4: its HARD line is a reference (#3229 pending) and its SOFT line is really broken.
    const Q4_1208 = row({ kpi_id: "Q4", unit: "count", value: 21, priority: 4, hard: broke(["abs"], true), soft: broke(["ratio"]) });
    test("3228 p3-6: the 12-08 Q4 (reference HARD + broken SOFT) shows one SOFT line, `value=21 count`", () => {
      const out = block([Q4_1208]);
      const q4 = linesOf(out).filter((l) => /^Q4 /.test(l));
      assert.strictEqual(q4.length, 1, out);
      assert.match(q4[0], /^Q4 SOFT value=21 count baseline=20 line=ratio owner=pm-ownerp3001 measured=2026-12-05$/);
    });
    test("3228 p3-6: counterpart — a non-reference HARD with a broken SOFT shows the HARD line only", () => {
      const out = block([row({ kpi_id: "Q6", unit: "h", value: 200, hard: broke(["abs"]), soft: broke(["ratio"]) })]);
      assert.deepStrictEqual(linesOf(out).filter((l) => /^Q6 /.test(l)).map((l) => l.split(" ")[1]), ["HARD"], out);
    });
    test("3228 p3-6: counterpart — a reference HARD with no broken SOFT still shows as `HARD reference`", () => {
      const out = block([row({ kpi_id: "Q4", value: 1, hard: broke(["abs"], true) })]);
      assert.match(String(out), /^Q4 HARD reference value=1 count /m);
    });
    test("3228 p3-6: maxBytes 0 + keepHard keeps the non-reference HARD line only, not the reference HARD", () => {
      const rows = [
        row({ kpi_id: "H1", priority: 3, hard: broke(["abs"]) }),
        row({ kpi_id: "S1", priority: 1, soft: broke(["ratio"]) }),
        row({ kpi_id: "R1", priority: 2, hard: broke(["abs"], true) }),
      ];
      const lines = linesOf(block(rows, { maxBytes: 0, keepHard: true }));
      assert.ok(lines.some((l) => /^H1 HARD /.test(l)), lines.join("\n"));
      assert.ok(!lines.some((l) => /^R1 /.test(l)), `the reference HARD stayed: ${lines.join("\n")}`);
      assert.ok(!lines.some((l) => /^S1 /.test(l)), lines.join("\n"));
      assert.strictEqual(lines[lines.length - 1], "(2 more broken lines dropped)");
    });
    test("3228 p3-6: over maxBytes the reference HARD drops before a SOFT, the SOFT before a non-reference HARD", () => {
      const rows = [
        row({ kpi_id: "S1", priority: 1, soft: broke(["ratio"]) }),
        row({ kpi_id: "R1", priority: 2, hard: broke(["abs"], true) }),
        row({ kpi_id: "H1", priority: 3, hard: broke(["abs"]) }),
      ];
      const full = linesOf(block(rows));
      const keep = full.filter((l) => !/^R1 /.test(l));
      assert.strictEqual(keep.length, 3, full.join("\n"));
      const max = Buffer.byteLength([...keep, "(1 more broken lines dropped)"].join("\n"), "utf8");
      const one = linesOf(block(rows, { maxBytes: max }));
      assert.deepStrictEqual(one, [...keep, "(1 more broken lines dropped)"]);
      const two = linesOf(block(rows, { maxBytes: max - 1 }));
      assert.ok(two.some((l) => /^H1 HARD /.test(l)) && !two.some((l) => /^(S1|R1) /.test(l)), two.join("\n"));
    });
  }

  function valueUnit() {
    test("3228 p3-7: a unit is set off by one space — `value=200 h`", () => {
      assert.match(String(block([row({ kpi_id: "Q6", unit: "h", value: 200, hard: broke(["abs"]) })])), /^Q6 HARD value=200 h baseline=20 /m);
    });
    test("3228 p3-7: a % unit too — `value=50 %`", () => {
      assert.match(String(block([row({ kpi_id: "Q5", unit: "%", value: 50, soft: broke(["ratio"]) })])), /^Q5 SOFT value=50 % baseline=20 /m);
    });
    test("3228 p3-7: no unit -> no trailing space — `value=3 baseline=`", () => {
      for (const unit of [null, ""]) assert.match(String(block([row({ kpi_id: "Z1", unit, value: 3, soft: broke(["ratio"]) })])), /^Z1 SOFT value=3 baseline=20 /m);
    });
    test("3228 p3-7: a null value with a unit -> `value=n/a <unit>`", () => {
      assert.match(String(block([row({ kpi_id: "Z2", unit: "h", value: null, soft: broke(["ratio"]) })])), /^Z2 SOFT value=n\/a h baseline=20 /m);
    });
  }

  function levelPml2() {
    test("3228 p3-9: pml2 with no ledger -> header, the list line, the no-ledger line", () => {
      assert.deepStrictEqual(linesOf(block(null, { level: "pml2" })), [PML2_HEADER, LIST, NO_LEDGER]);
    });
    test("3228 p3-9: pml2 with nothing broken -> header and the list line, not null", () => {
      assert.strictEqual(block(QUIET, { level: "pml2" }), `${PML2_HEADER}\n${LIST}`);
    });
    test("3228 p3-9: pml2 with only a fresh empty row -> header and the list line", () => {
      assert.strictEqual(block([empty({ kpi_id: "Q6", cadence: "weekly" })], { level: "pml2" }), `${PML2_HEADER}\n${LIST}`);
    });
    test("3228 p3-9: pml2 with a broken line -> the list line right after the header, then the broken line", () => {
      const lines = linesOf(block(BROKEN, { level: "pml2" }));
      assert.deepStrictEqual(lines.slice(0, 2), [PML2_HEADER, LIST]);
      assert.match(lines[2] || "", /^Q6 HARD value=200 h /);
    });
    test("3228 p3-9: pml2 keeps the census header and the list line under maxBytes 0 + keepHard (outside fit)", () => {
      const lines = linesOf(block(BROKEN, { level: "pml2", maxBytes: 0, keepHard: true }));
      assert.deepStrictEqual(lines.slice(0, 2), [PML2_HEADER, LIST]);
      assert.ok(lines.some((l) => /^Q6 HARD /.test(l)), lines.join("\n"));
    });
    test("3228 p3-9: pml2 with a SOFT line under maxBytes 0 keeps the list line and counts the dropped SOFT", () => {
      const lines = linesOf(block([row({ kpi_id: "S1", soft: broke(["ratio"]) })], { level: "pml2", maxBytes: 0, keepHard: true }));
      assert.deepStrictEqual(lines, [PML2_HEADER, LIST, "(1 more broken lines dropped)"]);
    });
    test("3228 p3-9: counterpart — no level, pml1 and pm give byte-identical output with no list line", () => {
      for (const rows of [null, QUIET, BROKEN]) {
        const plain = block(rows);
        for (const level of ["pml1", "pm"]) assert.strictEqual(block(rows, { level }), plain, `level=${level}`);
        assert.ok(plain === null || !plain.includes("KPIs ("), String(plain));
      }
      assert.strictEqual(block(QUIET, { level: "pml1" }), null);
    });
  }

  function levelPml2ListUnreadable() {
    test("3228 p3-9: pml2 with the KPI set unreadable and nothing broken -> null, as before", () => {
      assert.strictEqual(block(QUIET, { level: "pml2" }, { QCD_TEST_SETS_MODE: "throw" }), null);
    });
    test("3228 p3-9: pml2 with the KPI set unreadable and no ledger -> header + no-ledger line, as before", () => {
      assert.deepStrictEqual(linesOf(block(null, { level: "pml2" }, { QCD_TEST_SETS_MODE: "throw" })), [PML2_HEADER, NO_LEDGER]);
    });
    test("3228 p3-9: pml2 with no shipped set and a broken line -> the block without a list line", () => {
      const lines = linesOf(block(BROKEN, { level: "pml2" }, { QCD_TEST_SETS_MODE: "empty" }));
      assert.strictEqual(lines[0], PML2_HEADER);
      assert.match(lines[1] || "", /^Q6 HARD /);
      assert.ok(!lines.some((l) => l.startsWith("KPIs (")), lines.join("\n"));
    });
  }

  // configWith(entries) -> a CLAUDE_CONFIG_DIR whose sessions/ holds one <i>.json per {sessionId, pid} entry.
  let cfgN = 0;
  function configWith(entries) {
    const dir = path.join(TMP, `p3-sessions-${++cfgN}`, ".claude");
    fs.mkdirSync(path.join(dir, "sessions"), { recursive: true });
    entries.forEach((e, i) => fs.writeFileSync(path.join(dir, "sessions", `${i}.json`), JSON.stringify({ sessionId: e.sessionId, name: `s${i}`, updatedAt: 1, pid: e.pid })));
    return dir;
  }
  function censusHeader() {
    const live = P.uuid(0x32283001);
    const dead = P.uuid(0x32283002);
    P.seedState(live, { wfInit: "complete" });
    P.seedState(dead, { wfInit: "complete" });
    const deadPid = cp.spawnSync(process.execPath, ["-e", ""]).pid;
    const counted = () => ({ CLAUDE_CONFIG_DIR: configWith([{ sessionId: live, pid: process.pid }, { sessionId: dead, pid: deadPid }]) });
    test("3228 census: pml2 with one live workflow session (and one dead) -> the counted census header", () => {
      assert.strictEqual(linesOf(block(QUIET, { level: "pml2" }, counted()))[0], "[qcd-kpi qcd_max_fixer_sessions=6 max=7 workflow=1 pm=0]");
    });
    test("3228 census: pml2 with no sessions dir -> the unknown header carrying max from AGENTS_MAIN_ROOT/.env", () => {
      assert.strictEqual(linesOf(block(QUIET, { level: "pml2" }))[0], PML2_HEADER);
      const root9 = path.join(TMP, "p3-env-root-9");
      fs.mkdirSync(root9, { recursive: true });
      fs.writeFileSync(path.join(root9, ".env"), "MAX_SESSIONS_PER_HOST=9\n");
      assert.strictEqual(linesOf(block(QUIET, { level: "pml2" }, { AGENTS_MAIN_ROOT: root9 }))[0], "[qcd-kpi qcd_max_fixer_sessions=unknown max=9]");
    });
    test("3228 census: a MAX_SESSIONS_PER_HOST in the env is ignored; the AGENTS_MAIN_ROOT/.env value (7) is used", () => {
      assert.strictEqual(linesOf(block(QUIET, { level: "pml2" }, { MAX_SESSIONS_PER_HOST: "9" }))[0], PML2_HEADER);
    });
    test("3228 census: a set QCD_MAX_SESSIONS never reaches the pml2 header", () => {
      const out = String(block(BROKEN, { level: "pml2" }, Object.assign(counted(), { QCD_MAX_SESSIONS: "3" })));
      assert.ok(!out.includes("QCD_MAX_SESSIONS") && out.startsWith("[qcd-kpi qcd_max_fixer_sessions=6 max=7 "), out);
    });
    test("3228 census: counterpart — pml1, pm and no level keep the bare [qcd-kpi] header with sessions present", () => {
      for (const opts of [undefined, { level: "pml1" }, { level: "pm" }]) assert.strictEqual(linesOf(block(BROKEN, opts, counted()))[0], HEADER, JSON.stringify(opts));
    });
  }

  function rounding() {
    test("3228 display: a fractional value and baseline are rounded on the injected line", () => {
      const out = String(block([row({ kpi_id: "Q2", unit: "%", value: 12.380952380952381, baseline: 0.012345, soft: broke(["ratio"]) })]));
      assert.match(out, /^Q2 SOFT value=12\.4 % baseline=0\.012 line=ratio /m);
      assert.ok(!out.includes("12.38095"), out);
    });
    test("3228 display: counterpart — an integer value stays as it is (`value=21`)", () => {
      assert.match(String(block([row({ kpi_id: "Q4", unit: "count", value: 21, soft: broke(["ratio"]) })])), /^Q4 SOFT value=21 count baseline=20 /m);
    });
  }

  function jevMark() {
    test("3228 jev: a broken KPI with a value and jev_part unmeasured carries ` jev=unmeasured`, not an `unmeasured:` entry", () => {
      const out = String(block([row({ kpi_id: "Q3", unit: "h", value: 30, jev_part: "unmeasured", soft: broke(["ratio"]) })]));
      const q3 = linesOf(out).filter((l) => /^Q3 /.test(l));
      assert.strictEqual(q3.length, 1, out);
      assert.ok(q3[0].includes(" jev=unmeasured"), q3[0]);
      assert.ok(!/^unmeasured: .*\bQ3\(/m.test(out), out);
    });
    test("3228 jev: counterpart — with no value the KPI stays `<id>(jev)` on the `unmeasured:` line", () => {
      const out = String(block([row({ kpi_id: "Q3", value: null, jev_part: "unmeasured" })]));
      assert.match(out, /^unmeasured: .*\bQ3\(jev\)/m);
      assert.ok(!out.includes("jev=unmeasured"), out);
    });
    test("3228 jev: counterpart — a broken KPI measured by Jev too has no mark", () => {
      assert.ok(!String(block([row({ kpi_id: "Q3", value: 30, soft: broke(["ratio"]) })])).includes("jev="));
    });
  }

  return { emptyRows, oneLinePerKpi, valueUnit, levelPml2, levelPml2ListUnreadable, censusHeader, rounding, jevMark };
};
