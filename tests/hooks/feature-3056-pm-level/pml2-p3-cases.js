"use strict";
// #3228 p3-10 cases of tests/hooks/feature-3056-pm-level-output-budget.js (No case markers: the dispatcher wraps each
// exported function in caseBegin/caseEnd). At PML2, with the real SSOT md and the latest KPI set, the session-start /
// post-compact output fits 8192 bytes with no over-budget marker, carries the WARN duty line of the PML2 delta and
// the KPI list line, and keeps at least as many PM session body lines as before p3 (measured 2026-12-12 on the
// pre-p3 code, recorded in FLOOR). One more broken SOFT row (~110 bytes with the full ledger time, #3331) must not lower
// that count, except where MARGIN_FLOOR says so. The promote side (delta 10/10 + list, no pointer) is in tests/hooks/feature-3056-pm-level-budget.js B3.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

// FLOOR[hook][ledger] -> PM body lines kept before p3 (the plan pins big >= 12 / 14 and none >= 24 / 27).
const FLOOR = {
  "session-start.js": { "2026-12-08": 23, none: 24, big: 12 },
  "post-compact.js": { "2026-12-08": 27, none: 27, big: 14 },
};
// MARGIN_FLOOR[hook][ledger] -> the only floors below FLOOR, for the extra-row cases: the full ledger time on every
// detail line (#3331) costs one body line there. The plan pins no floor for this ledger.
const MARGIN_FLOOR = { "post-compact.js": { "2026-12-08": 26 } };
const marginFloor = (file, name) => (MARGIN_FLOOR[file] || {})[name] ?? FLOOR[file][name];
const HOOKS = [["session-start.js", "SessionStart"], ["post-compact.js", "PostCompact"]];
const MARGIN = ["kpi-margin-3228", "SOFT", 99];

// cases({X, B}) -> {floor, margin}; X is the dispatcher's B.make(TMP) world.
module.exports = function cases({ X, B }) {
  const { LIMIT, POINTER, TEASER, OVER_RE, bytes, sectionLines, bigLedgerSpec, ledger1208Spec, brief } = B;
  const PM_BODY = sectionLines("PM session", "Session start");
  const DELTA = sectionLines("PML2 delta", "Session start");
  // #3328 S6: the SOFT duty line became the WARN duty line (its Actions to take); its wording is not tested here.
  const WARN_DUTY = DELTA.filter((l) => /\bWARN\b/.test(l));
  const LATEST = require(path.join(B.W8.ROOT, "bin", "lib", "qcd-kpi", "set")).shippedSets().pop();
  const LIST = `KPIs (v${LATEST.version}): ${LATEST.kpis.map((k) => k.id).join(" ")} — read with \`bin/qcd-kpi show\``;
  const LEDGERS = { "2026-12-08": () => ledger1208Spec(), none: () => null, big: () => bigLedgerSpec() };
  // Not in LEDGERS (no pre-p3 floor): the #3328 S11 fixture, its spike result written alongside.
  const EXTRA = { "promoted-spike": { ledger: () => B.promotedSpec(), spike: () => B.maxSpike() } };
  const SECTIONS = require(path.join(B.W8.ROOT, "hooks", "lib", "pm-instructions", "sections.js"));
  const relOf = (h2) => SECTIONS.mdRelOf(SECTIONS.CONTRACT.find((c) => c.h2 === h2));
  const SOURCE = `Source: ${relOf("PM session")} ## PM session, ${relOf("PML2 delta")} ## PML2 delta`;
  const seen = new Map();
  // run(file, event, ledgerName, margin) -> the hook result for a PML2 PM with 4 issues, no user-instructions, no
  // inbox; margin adds one broken SOFT row (for "none" the ledger is that row alone). Each combination runs once.
  function run(file, event, name, margin) {
    const key = `${file}|${name}|${margin ? 1 : 0}`;
    if (!seen.has(key)) {
      const extra = EXTRA[name];
      const base = extra ? extra.ledger() : LEDGERS[name]();
      const ledger = margin ? (base || []).concat([MARGIN]) : base;
      // sessions: 0 -> a sessions dir holding the PM's own entry, as on a real PM host (no dir, or an empty one, makes
      // the census unknown and adds a `Waiting sessions: unknown` line).
      const sc = X.scenario({ level: "pml2", issues: 4, ledger, ui: 0, inbox: 0, sessions: 0, spike: extra ? extra.spike() : undefined });
      const r = X.hook(sc, file, event);
      // #3056 p3 S1: session-start.js prints part 0 (minimal form + parts notice); the body lines come in the slot
      // parts of the same event, so r.all (part 0 + slots) is what reaches the session in that event.
      const m = file === "session-start.js" ? r.ctx.match(B.PARTS_NOTICE_RE) : null;
      r.outputs = m ? [r.ctx].concat(X.slots(sc, event, undefined, Number(m[1])) || []) : [r.ctx];
      r.all = r.outputs.join("\n");
      seen.set(key, r);
    }
    return seen.get(key);
  }
  const keptBody = (r) => PM_BODY.filter((l) => r.all.includes(l)).length;

  function floor() {
    // The hook output budget: each WARN duty line stays within 200 bytes (#3328 S6), none is left as a SOFT line.
    test("the SSOT md's PML2 delta (Session start) has a WARN duty line within 200 bytes and no SOFT line (#3328 S6)", () => {
      assert.ok(WARN_DUTY.length >= 1, `no WARN line in the PML2 delta\n${DELTA.join("\n")}`);
      for (const l of WARN_DUTY) assert.ok(bytes(l) <= 200, `a WARN duty line is ${bytes(l)} bytes: ${l}`);
      assert.deepStrictEqual(DELTA.filter((l) => /\bSOFT\b/.test(l)), [], "a SOFT line is left in the PML2 delta");
    });
    for (const [file, event] of HOOKS) {
      for (const name of Object.keys(LEDGERS)) {
        test(`${file} PML2, ledger ${name}: within ${LIMIT} bytes, no over-budget marker, the WARN duty line and the list line shown`, () => {
          const r = run(file, event, name, false);
          assert.strictEqual(r.code, 0, brief(r));
          assert.ok(bytes(r.ctx) <= LIMIT, brief(r));
          assert.ok(!r.lines.some((l) => OVER_RE.test(l)), `over-budget marker: ${brief(r)}`);
          assert.ok(WARN_DUTY.length >= 1 && WARN_DUTY.every((l) => r.lines.includes(l)), "a WARN duty line is not in the output");
          assert.strictEqual(r.lines.filter((l) => l === LIST).length, 1, `list line count; qcd block: ${r.lines.filter((l) => l.startsWith("[qcd-kpi") || l.startsWith("KPIs (")).join(" | ")}`);
          assert.ok(DELTA.every((l) => r.lines.includes(l)), "a PML2 delta line was cut");
        });
        test(`${file} PML2, ledger ${name}: at least ${FLOOR[file][name]} PM session body lines kept`, () => {
          const r = run(file, event, name, false);
          assert.ok(keptBody(r) >= FLOOR[file][name], `kept ${keptBody(r)}/${PM_BODY.length}; ${brief(r)}`);
        });
      }
    }
  }

  function margin() {
    for (const [file, event] of HOOKS) {
      for (const name of Object.keys(LEDGERS)) {
        test(`${file} PML2, ledger ${name} + one broken SOFT row: still at least ${marginFloor(file, name)} body lines, no marker`, () => {
          const r = run(file, event, name, true);
          assert.strictEqual(r.code, 0, brief(r));
          assert.ok(bytes(r.ctx) <= LIMIT, brief(r));
          assert.ok(!r.lines.some((l) => OVER_RE.test(l)), `over-budget marker: ${brief(r)}`);
          assert.ok(keptBody(r) >= marginFloor(file, name), `kept ${keptBody(r)}/${PM_BODY.length}; ${brief(r)}`);
        });
      }
    }
    // Counterpart: the 8192 budget is still the one that cuts. The queue is free here, so the cut rest is queued and the
    // PM block ends in the teaser, not the pointer (#3056 p3: POINTER only when the arm fails, see T3). post-compact.js
    // keeps that budget cut; session-start.js prints part 0 alone (S1) and ends in the parts notice.
    test("counterpart: with the big ledger the PM block is cut, the rest queued, and the block ends in the teaser", () => {
      const r = run("post-compact.js", "PostCompact", "big", false);
      assert.ok(bytes(r.ctx) <= LIMIT, brief(r));
      const last = B.pmBlock(r.ctx).split("\n").filter((l) => l.trim()).pop();
      assert.strictEqual(last, TEASER, `not ended by the teaser: ${brief(r)}`);
      assert.ok(!r.lines.includes(POINTER), `POINTER although the rest was queued: ${brief(r)}`);
      assert.ok(keptBody(r) < PM_BODY.length, "nothing was cut under the big ledger");
    });
    test("counterpart: session-start.js with the big ledger ends part 0 in the parts notice, and part 0 + slots carry every body line", () => {
      const r = run("session-start.js", "SessionStart", "big", false);
      assert.ok(bytes(r.ctx) <= LIMIT, brief(r));
      const last = B.pmBlock(r.ctx).split("\n").filter((l) => l.trim()).pop();
      assert.match(last, B.PARTS_NOTICE_RE, `part 0 not ended by the parts notice: ${brief(r)}`);
      assert.ok(!r.lines.includes(POINTER), `POINTER although the parts were queued: ${brief(r)}`);
      assert.strictEqual(keptBody(r), PM_BODY.length, `the event lost body lines: ${keptBody(r)}/${PM_BODY.length}`);
    });
    // #3328 S11: promoted WARN rows (since 10 days ago, shown as HARD), the longest spike line and the split `Source:`
    // line together still fit every hook output of the event within 8192 bytes.
    for (const [file, event] of HOOKS) {
      test(`${file} PML2, promoted rows + the longest spike line + the split Source line: every output within ${LIMIT} bytes (#3328 S11)`, () => {
        const r = run(file, event, "promoted-spike", false);
        assert.strictEqual(r.code, 0, brief(r));
        for (const o of r.outputs) assert.ok(bytes(o) <= LIMIT, `an output of ${bytes(o)} bytes > ${LIMIT}; ${brief(r)}`);
        assert.ok(!r.lines.some((l) => OVER_RE.test(l)), `over-budget marker: ${brief(r)}`);
        const all = r.all.split("\n");
        for (const id of B.PROMOTED_IDS) assert.ok(all.some((l) => new RegExp(`^${id} HARD \\(WARN since \\d{4}-\\d{2}-\\d{2}\\)`).test(l)), `promoted ${id} not shown as HARD: ${brief(r)}`);
        assert.ok(all.some((l) => l.startsWith("spike: ")), `no spike line: ${brief(r)}`);
        assert.ok(all.includes(SOURCE), `no split Source line ${SOURCE}: ${all.filter((l) => l.startsWith("Source:")).join(" | ")}`);
        assert.ok(DELTA.every((l) => all.includes(l)), "a PML2 delta line was cut");
      });
    }
  }

  return { floor, margin };
};
