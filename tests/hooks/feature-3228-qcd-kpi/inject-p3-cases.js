"use strict";
// #3228 p3 render cases of tests/hooks/feature-3228-qcd-kpi-inject.js (No case markers: the dispatcher wraps each
// exported function in caseBegin/caseEnd). renderQcdKpiBlock(now, opts) per the detail plan, stage 2:
//   p3-5 an `empty` row is never shown (not unmeasured, not Jev); a stale one is `<id>(stale)`.
//   p3-6 one line per KPI, chosen non-reference HARD > WARN > reference HARD; keepHard keeps only non-reference
//        HARD lines and the drop order is reference HARD -> WARN -> non-reference HARD.
//   p3-7 a space between the value and its unit.
//   p3-9 opts.level "pml2": the KPI list line right after the header and the D-OIS line (#3383), outside fit, even with
//        no ledger; with the list unreadable only the list line is missing; other levels never have it.
//   census/display/jev: the pml2 census header, rounded numbers and the ` jev=unmeasured` mark (#3228 detail).
const { test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const F = require("../../bin/feature-3228-qcd-kpi/fixture");
const P = require("../../lib/pm-state-fixture");
const OL = require("./omitted-line");
const { ON, expectHere, isDOis, restOf } = require("./expected-seed");

const PROBE = path.join(__dirname, "render-probe.js");
const STUB = path.join(__dirname, "sets-stub.js");
const LIST = require("./newest-set").LINE;
const HEADER = "[qcd-kpi]";
// #3228: a pml2 block's header is the census header; block() points CLAUDE_CONFIG_DIR at a dir with no sessions/, so
// unless a case passes its own Claude config dir the census is unknown.
const PML2_HEADER = "[qcd-kpi qcd_max_fixer_sessions=unknown max=7]";
const NO_LEDGER = "no QCD-KPI ledger (cron jobs not installed)";
const broke = (terms, reference = false) => ({ breached: true, terms, reference });
const NOT_JUDGED = { breached: false, terms: [], reference: false };
const fresh = "2026-12-05T02:00:00.000Z";
const linesOf = (out) => String(out).split("\n");
const row = (over) => F.ledgerRow(Object.assign({ owner_pm: "pm-ownerp3001", measured_at: fresh, baseline: 20 }, over));
const empty = (over) => row(Object.assign({ status: "empty", value: null, reason: "no PR merged in the window", warn:NOT_JUDGED, hard: NOT_JUDGED }, over));
// dropped(id, kind) -> the item a dropped row() leaves; omittedLast(lines) -> the items, by id, of the omitted line (#3331),
// which must be the last line and name every dropped row.
const dropped = (id, kind) => ({ id, kind, owner: "pm-ownerp3001", at: fresh });
function omittedLast(lines) {
  const o = OL.omittedOf(lines[lines.length - 1]);
  assert.ok(o && o.more === 0, `no whole omitted line at the end: ${lines.join("\n")}`);
  return o.items.sort(OL.byId);
}

// cases({TMP, CFG, NOW, stateWith}) -> one function per case; block(rows, opts, env) runs renderQcdKpiBlock(NOW, opts)
// in a child (opts undefined -> no opts argument); env QCD_TEST_SETS_MODE breaks the KPI set dir via sets-stub.js.
module.exports = function cases({ TMP, CFG, NOW, stateWith }) {
  const HOME = expectHere(path.join(TMP, "p3-home"));
  function block(rows, opts, env = {}) {
    // HOME / USERPROFILE: the census reads <os.homedir()>/.agents/session-reservations; never the developer's real one.
    const e = Object.assign({}, process.env, { AGENTS_STATE_DIR: stateWith(rows), AGENTS_MAIN_ROOT: CFG, CONV_LANG: "english", CLAUDE_CONFIG_DIR: path.join(TMP, "p3-no-sessions", ".claude"), HOME, USERPROFILE: HOME, QCD_TEST_SETS_MODE: "", QCD_TEST_SETS_DIR: "" }, ON, env);
    delete e.CLAUDE_CODE_SESSION_ID;
    if (!("MAX_SESSIONS_PER_HOST" in env)) delete e.MAX_SESSIONS_PER_HOST;
    const args = ["--require", STUB, PROBE, NOW, ...(opts === undefined ? [] : [JSON.stringify(opts)])];
    const r = cp.spawnSync(process.execPath, args, { cwd: TMP, env: e, encoding: "utf8", timeout: 30000 });
    if (r.status !== 0) throw new Error(`probe exit=${r.status}: ${String(r.stderr).split("\n").find((l) => /Error|Cannot find/.test(l)) || r.stderr}`);
    return JSON.parse(r.stdout).out;
  }
  const BROKEN = [row({ kpi_id: "D-TTR", unit: "h", value: 200, hard: broke(["abs"]) })];
  const QUIET = [row({ kpi_id: "C-RTR" })];

  function emptyRows() {
    test("3228 p3-5: a fresh empty row alone -> the header and the D-OIS line only (nothing else to say)", () => {
      assert.deepStrictEqual(restOf(block([empty({ kpi_id: "D-TTR", cadence: "weekly" })])), [HEADER]);
    });
    test("3228 p3-5: a fresh empty row is not on the `unmeasured:` line next to a real unmeasured row", () => {
      const out = block([empty({ kpi_id: "D-TTR", cadence: "weekly" }), row({ kpi_id: "Q-CFR", status: "unmeasured", value: null, reason: "gh failed" })]);
      const line = linesOf(out).find((l) => l.startsWith("unmeasured:")) || "";
      assert.match(line, /\bQ-CFR\(gh failed\)/, out);
      assert.ok(!/\bD-TTR\(/.test(line), out);
    });
    test("3228 p3-5: an empty row carrying jev_part unmeasured is not shown as unmeasured (Jev)", () => {
      const out = block([empty({ kpi_id: "D-TTR", cadence: "weekly", jev_part: "unmeasured" })]);
      assert.ok(!/\bD-TTR\(/.test(out), String(out));
    });
    test("3228 p3-5: a stale empty row -> `<id>(stale)`", () => {
      const out = block([empty({ kpi_id: "D-TTR", cadence: "daily", measured_at: "2026-12-01T03:00:00.000Z" })]);
      assert.match(String(out), /^unmeasured: .*\bD-TTR\(stale\)/m);
    });
    test("3228 p3-5: counterpart — a fresh unmeasured row is still `<id>(<reason>)`", () => {
      const out = block([row({ kpi_id: "D-TTR", cadence: "weekly", status: "unmeasured", value: null, reason: "gh failed" })]);
      assert.match(String(out), /^unmeasured: .*\bD-TTR\(gh failed\)/m);
    });
  }

  function oneLinePerKpi() {
    // The 12-08 Q-ORC: its HARD line is a reference (#3229 pending) and its WARN line is really broken.
    const ORC_1208 = row({ kpi_id: "Q-ORC", unit: "count", value: 21, priority: 4, hard: broke(["abs"], true), warn:broke(["ratio"]) });
    test("3228 p3-6: the 12-08 Q-ORC (reference HARD + broken WARN) shows one WARN line, `value=21 count`", () => {
      const out = block([ORC_1208]);
      const q4 = linesOf(out).filter((l) => /^Q-ORC /.test(l));
      assert.strictEqual(q4.length, 1, out);
      assert.match(q4[0], /^Q-ORC WARN value=21 count baseline=20 line=ratio owner=pm-ownerp3001 measured=2026-12-05T02:00:00\.000Z$/);
    });
    test("3228 p3-6: counterpart — a non-reference HARD with a broken WARN shows the HARD line only", () => {
      const out = block([row({ kpi_id: "D-TTR", unit: "h", value: 200, hard: broke(["abs"]), warn:broke(["ratio"]) })]);
      assert.deepStrictEqual(linesOf(out).filter((l) => /^D-TTR /.test(l)).map((l) => l.split(" ")[1]), ["HARD"], out);
    });
    test("3228 p3-6: counterpart — a reference HARD with no broken WARN still shows as `HARD reference`", () => {
      const out = block([row({ kpi_id: "Q-ORC", value: 1, hard: broke(["abs"], true) })]);
      assert.match(String(out), /^Q-ORC HARD reference value=1 count /m);
    });
    test("3228 p3-6: maxBytes 0 + keepHard keeps the non-reference HARD line only, not the reference HARD", () => {
      const rows = [
        row({ kpi_id: "H1", priority: 3, hard: broke(["abs"]) }),
        row({ kpi_id: "S1", priority: 1, warn:broke(["ratio"]) }),
        row({ kpi_id: "R1", priority: 2, hard: broke(["abs"], true) }),
      ];
      const lines = linesOf(block(rows, { maxBytes: 0, keepHard: true }));
      assert.ok(isDOis(lines[1]), `the D-OIS line is not kept: ${lines.join("\n")}`);
      assert.ok(lines.some((l) => /^H1 HARD /.test(l)), lines.join("\n"));
      assert.ok(!lines.some((l) => /^R1/.test(l)), `the reference HARD stayed: ${lines.join("\n")}`);
      assert.ok(!lines.some((l) => /^S1 /.test(l)), lines.join("\n"));
      assert.deepStrictEqual(omittedLast(lines), [dropped("R1", "HARD"), dropped("S1", "WARN")]);
    });
    test("3228 p3-6: over maxBytes the reference HARD drops before a WARN, the WARN before a non-reference HARD", () => {
      const rows = [
        row({ kpi_id: "S1", priority: 1, warn:broke(["ratio"]) }),
        row({ kpi_id: "R1", priority: 2, hard: broke(["abs"], true) }),
        row({ kpi_id: "H1", priority: 3, hard: broke(["abs"]) }),
      ];
      const full = linesOf(block(rows));
      const keep = full.filter((l) => !/^R1 /.test(l));
      assert.strictEqual(keep.length, 4, full.join("\n"));
      assert.ok(isDOis(keep[1]), full.join("\n"));
      const cut = [...keep, `omitted: R1 HARD owner=pm-ownerp3001 at=${fresh}`];
      const max = Buffer.byteLength(cut.join("\n"), "utf8");
      const one = linesOf(block(rows, { maxBytes: max }));
      assert.deepStrictEqual(one, cut);
      const two = linesOf(block(rows, { maxBytes: max - 1 }));
      assert.ok(two.some((l) => /^H1 HARD /.test(l)) && !two.some((l) => /^(S1|R1) /.test(l)), two.join("\n"));
      assert.deepStrictEqual(omittedLast(two), [dropped("R1", "HARD"), dropped("S1", "WARN")]);
      assert.ok(Buffer.byteLength(two.join("\n"), "utf8") <= max - 1, two.join("\n"));
    });
  }

  function valueUnit() {
    test("3228 p3-7: a unit is set off by one space — `value=200 h`", () => {
      assert.match(String(block([row({ kpi_id: "D-TTR", unit: "h", value: 200, hard: broke(["abs"]) })])), /^D-TTR HARD value=200 h baseline=20 /m);
    });
    test("3228 p3-7: a % unit too — `value=50 %`", () => {
      assert.match(String(block([row({ kpi_id: "Q-ROP", unit: "%", value: 50, warn:broke(["ratio"]) })])), /^Q-ROP WARN value=50 % baseline=20 /m);
    });
    test("3228 p3-7: no unit -> no trailing space — `value=3 baseline=`", () => {
      for (const unit of [null, ""]) assert.match(String(block([row({ kpi_id: "Z1", unit, value: 3, warn:broke(["ratio"]) })])), /^Z1 WARN value=3 baseline=20 /m);
    });
    test("3228 p3-7: a null value with a unit -> `value=n/a <unit>`", () => {
      assert.match(String(block([row({ kpi_id: "Z2", unit: "h", value: null, warn:broke(["ratio"]) })])), /^Z2 WARN value=n\/a h baseline=20 /m);
    });
  }

  function levelPml2() {
    test("3228 p3-9: pml2 with no ledger -> header, D-OIS line, the list line, the no-ledger line", () => {
      assert.deepStrictEqual(restOf(block(null, { level: "pml2" })), [PML2_HEADER, LIST, NO_LEDGER]);
    });
    test("3228 p3-9: pml2 with nothing broken -> header, D-OIS line and the list line, not null", () => {
      assert.deepStrictEqual(restOf(block(QUIET, { level: "pml2" })), [PML2_HEADER, LIST]);
    });
    test("3228 p3-9: pml2 with only a fresh empty row -> header, D-OIS line and the list line", () => {
      assert.deepStrictEqual(restOf(block([empty({ kpi_id: "D-TTR", cadence: "weekly" })], { level: "pml2" })), [PML2_HEADER, LIST]);
    });
    test("3228 p3-9: pml2 with a broken line -> header, D-OIS line, the list line, then the broken line", () => {
      const lines = restOf(block(BROKEN, { level: "pml2" }));
      assert.deepStrictEqual(lines.slice(0, 2), [PML2_HEADER, LIST]);
      assert.match(lines[2] || "", /^D-TTR HARD value=200 h /);
    });
    test("3228 p3-9: pml2 keeps the census header, the D-OIS line and the list line under maxBytes 0 + keepHard (outside fit)", () => {
      const lines = restOf(block(BROKEN, { level: "pml2", maxBytes: 0, keepHard: true }));
      assert.deepStrictEqual(lines.slice(0, 2), [PML2_HEADER, LIST]);
      assert.ok(lines.some((l) => /^D-TTR HARD /.test(l)), lines.join("\n"));
    });
    test("3228 p3-9: pml2 with a WARN line under maxBytes 0 keeps the list line and names the dropped WARN", () => {
      const lines = restOf(block([row({ kpi_id: "S1", warn:broke(["ratio"]) })], { level: "pml2", maxBytes: 0, keepHard: true }));
      assert.deepStrictEqual(lines, [PML2_HEADER, LIST, `omitted: S1 WARN owner=pm-ownerp3001 at=${fresh}`]);
    });
    test("3228 p3-9: counterpart — no level, pml1 and pm give byte-identical output with no list line", () => {
      for (const rows of [null, QUIET, BROKEN]) {
        const plain = block(rows);
        for (const level of ["pml1", "pm"]) assert.strictEqual(block(rows, { level }), plain, `level=${level}`);
        assert.ok(!restOf(plain).some((l) => l.includes("KPIs (")), String(plain));
      }
      assert.deepStrictEqual(restOf(block(QUIET, { level: "pml1" })), [HEADER]);
    });
  }

  function levelPml2ListUnreadable() {
    test("3228 p3-9: pml2 with the KPI set unreadable and nothing broken -> header and the D-OIS line only", () => {
      assert.deepStrictEqual(restOf(block(QUIET, { level: "pml2" }, { QCD_TEST_SETS_MODE: "throw" })), [PML2_HEADER]);
    });
    test("3228 p3-9: pml2 with the KPI set unreadable and no ledger -> header, D-OIS line, no-ledger line", () => {
      assert.deepStrictEqual(restOf(block(null, { level: "pml2" }, { QCD_TEST_SETS_MODE: "throw" })), [PML2_HEADER, NO_LEDGER]);
    });
    test("3228 p3-9: pml2 with no shipped set and a broken line -> the block without a list line", () => {
      const lines = restOf(block(BROKEN, { level: "pml2" }, { QCD_TEST_SETS_MODE: "empty" }));
      assert.strictEqual(lines[0], PML2_HEADER);
      assert.match(lines[1] || "", /^D-TTR HARD /);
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
    const deadPid = 2147480000; // an exited child's pid can be reused by the OS while the tests run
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
    test("3380 census: a live session with no state shows as unstated=1, taken by the block or shared through the holder", () => {
      const want = "[qcd-kpi qcd_max_fixer_sessions=5 max=7 workflow=1 pm=0 unstated=1]";
      const env = { CLAUDE_CONFIG_DIR: configWith([{ sessionId: live, pid: process.pid }, { sessionId: P.uuid(0x32283003), pid: process.pid }]) };
      assert.strictEqual(linesOf(block(QUIET, { level: "pml2" }, env))[0], want, "own census");
      const census = { qcdMaxFixerSessions: 5, max: 7, workflow: 1, pm: 0, reserved: 0, waiting: 0, unstated: 1 };
      assert.strictEqual(linesOf(block(QUIET, { level: "pml2", censusHolder: { census } }))[0], want, "shared census");
    });
  }

  function rounding() {
    test("3228 display: a fractional value and baseline are rounded on the injected line", () => {
      const out = String(block([row({ kpi_id: "Q-XFD", unit: "%", value: 12.380952380952381, baseline: 0.012345, warn:broke(["ratio"]) })]));
      assert.match(out, /^Q-XFD WARN value=12\.4 % baseline=0\.012 line=ratio /m);
      assert.ok(!out.includes("12.38095"), out);
    });
    test("3228 display: counterpart — an integer value stays as it is (`value=21`)", () => {
      assert.match(String(block([row({ kpi_id: "Q-ORC", unit: "count", value: 21, warn:broke(["ratio"]) })])), /^Q-ORC WARN value=21 count baseline=20 /m);
    });
  }

  function jevMark() {
    test("3228 jev: a broken KPI with a value and jev_part unmeasured carries ` jev=unmeasured`, not an `unmeasured:` entry", () => {
      const out = String(block([row({ kpi_id: "Q-CFR", unit: "h", value: 30, jev_part: "unmeasured", warn:broke(["ratio"]) })]));
      const q3 = linesOf(out).filter((l) => /^Q-CFR /.test(l));
      assert.strictEqual(q3.length, 1, out);
      assert.ok(q3[0].includes(" jev=unmeasured"), q3[0]);
      assert.ok(!/^unmeasured: .*\bQ-CFR\(/m.test(out), out);
    });
    test("3228 jev: counterpart — with no value the KPI stays `<id>(jev)` on the `unmeasured:` line", () => {
      const out = String(block([row({ kpi_id: "Q-CFR", value: null, jev_part: "unmeasured" })]));
      assert.match(out, /^unmeasured: .*\bQ-CFR\(jev\)/m);
      assert.ok(!out.includes("jev=unmeasured"), out);
    });
    test("3228 jev: counterpart — a broken KPI measured by Jev too has no mark", () => {
      assert.ok(!String(block([row({ kpi_id: "Q-CFR", value: 30, warn:broke(["ratio"]) })])).includes("jev="));
    });
  }

  return { emptyRows, oneLinePerKpi, valueUnit, levelPml2, levelPml2ListUnreadable, censusHeader, rounding, jevMark };
};
