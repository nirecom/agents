"use strict";
// After a review run: the exit code (MD-c), the assembly (MD-d) and the pauses of the review (MD-i).
// Cases of tests/skills/feature-3331-make-detail-plan-driver-review.js, which wraps each function in caseBegin/caseEnd.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../feature-3331-drivers/harness");
const { NEXT, LIGHT, MODEL, GATE_TOOLS } = require("./world");

module.exports = function cases(D) {
  const { W, at, exit } = D;
  const RELAY = ["SUMMARY: fixture = a b", "FINALIZE_STDERR: it's \\ fixture", "FUTURE_KEY=a  b\\c 'd'"];
  const control = (sid, name, text) => fs.writeFileSync(path.join(W.controlDir(sid), `detail-plan-${name}.txt`), text);
  // block(sid, rc): what the real CLI prints for this session.
  const block = (sid, rc) => {
    const r = W.spawn(process.execPath, [path.join(H.ROOT, NEXT), "--format", "detail-plan", "--stage", "make-detail-plan", "--exit", String(rc), "--control-dir", W.controlDir(sid)]);
    assert.strictEqual(r.code, 0, r.show);
    return r;
  };

  function exits() {
    // The wrapper may be run again after every one of these exits, so the rows share a session.
    let shared;
    for (const [rc, action] of [[4, "blocked"], [7, "blocked"], [9, "blocked"], [11, "blocked"], [12, "blocked"], [3, "fallback"], [2, "stop"], [1, "delegate"]]) {
      test(`MD-c: exit ${rc} relays the ${action} block unchanged, unknown lines included`, () => {
        const sid = shared = shared || D.reviewed();
        if (rc === 2) control(sid, "escalation-summary", "fixture concern C1\n");
        const want = block(sid, rc);
        assert.strictEqual(want.kv.ACTION, action, want.show);
        assert.ok(rc !== 2 || want.lines.some((l) => l.startsWith("SUMMARY:")), want.show);
        const r = exit(sid, rc, {}, { env: { F3331_EXTRA: RELAY.join("\n") } });
        H.assertAction(r, action);
        D.assertRelayed(r, [...want.lines, ...RELAY]);
        assert.deepStrictEqual(r.cmds, want.cmds);
        if (rc !== 1) return;
        assert.strictEqual(r.kv.MODEL, MODEL, "a re-delegation keeps the model");
        D.assertPlanPath(r);
      });
    }
    test("MD-c: exit 1 names the plan file also when the main conversation wrote the plan", () => {
      const sid = D.started();
      D.writePlan(sid);
      D.assertReview(at(sid, "written"));
      const r = exit(sid, 1);
      H.assertAction(r, "delegate");
      D.assertPlanPath(r);
    });
    test("MD-c: a failed cap finalization turns exits 2 and 6 into blocked with its stderr", () => {
      const sid = D.reviewed();
      control(sid, "finalize-check", "failed\nfixture finalize error\n");
      for (const rc of [2, 6]) {
        const want = block(sid, rc);
        assert.ok(want.lines.some((l) => l.startsWith("FINALIZE_STDERR:")), want.show);
        const r = exit(sid, rc);
        H.assertHalt(r, "blocked");
        D.assertRelayed(r, want.lines);
      }
    });
    test("MD-c: an exit code without a row is blocked; exit 0 leads to the glossary check and the gate", () => {
      const sid = D.reviewed();
      for (const rc of [5, 10, 99]) H.assertHalt(exit(sid, rc), "blocked");
      const r = exit(sid, 0);
      H.assertAction(r, "run");
      const cmds = D.named(r);
      assert.deepStrictEqual(cmds.map((c) => c.tool), GATE_TOOLS);
      assert.deepStrictEqual(cmds[0].args, ["--session", sid, "--step", "detail", "--record"]);
      assert.ok(cmds[1].args.includes("--gate") && !cmds[1].args.includes("--scope-change-approved"), r.show);
    });
  }

  function assembly() {
    for (const [label, form, gone, source] of [["full", null, null, "outline"], ["light", LIGHT, null, "outline"], ["no outline", null, "outline", "intent"]]) {
      test(`MD-d: ${label}: the plan is assembled and its issue coverage checked`, () => {
        const sid = D.reviewed(form);
        if (gone) fs.rmSync(D.plan(sid, gone));
        D.assembly.set({});
        D.coverage.set({});
        H.assertAction(exit(sid, 0), "run");
        const flags = form ? ["--form", "light"] : [];
        const p = (leaf) => H.norm(D.plan(sid, leaf));
        const seen = (stub) => stub.calls().map((c) => c.map((a) => (path.isAbsolute(a) ? H.norm(a) : a)));
        assert.deepStrictEqual(seen(D.assembly), [["--source-kind", "outline", ...flags, p(source), p("detail"), p("detail")]]);
        assert.deepStrictEqual(seen(D.coverage), [["--mode", "detail", ...flags, p("detail")]]);
      });
    }
    for (const [label, stub] of [["assembly", D.assembly], ["coverage", D.coverage]]) {
      test(`MD-d: the first ${label} failure re-prompts with its stderr, the second stops`, () => {
        const sid = D.reviewed();
        stub.set({ stderr: "fixture failure text", exit: 1 });
        try {
          const first = exit(sid, 0);
          D.assertReprompt(first);
          assert.ok(first.out.includes("fixture failure text"), first.show);
          H.assertHalt(D.redo(sid), "stop");
        } finally { stub.set({}); }
      });
    }
    test("MD-d: each check has its own re-prompt", () => {
      const sid = D.reviewed();
      try {
        D.assembly.set({ exit: 2 });
        D.assertReprompt(exit(sid, 0));
        D.assembly.set({});
        D.coverage.set({ exit: 1 });
        D.assertReprompt(D.redo(sid));
        D.coverage.set({});
        assert.deepStrictEqual(D.tools(D.redo(sid)), GATE_TOOLS);
      } finally { D.assembly.set({}); D.coverage.set({}); }
    });
  }

  function pauses() {
    for (const [rc, source] of [[6, "codex-review-loop.high-unresolved-accept"], [8, "codex-review-loop.unchanged-rerun"]]) {
      test(`MD-i: ${rc} asks ${source}`, () => {
        const sid = D.reviewed();
        control(sid, "escalation-summary", "fixture concern C1\n");
        const r = exit(sid, rc);
        H.assertAsk(r, source);
        D.noCompletion(r);
        D.assertPlanPath(r);
        if (rc !== 6) return;
        const summary = block(sid, rc).lines.filter((l) => l.startsWith("SUMMARY:"));
        assert.ok(summary.length > 0);
        D.assertRelayed(r, summary);
      });
    }
    test("MD-i: a glossary drift concern is settled in the review round; it is no exit and no question", () => {
      const sid = D.reviewed();
      const r = exit(sid, "glossary-drift");
      assert.ok(r.code === 2 && r.out === "", r.show);
      H.assertAction(exit(sid, 1), "delegate");
      const again = D.draft(sid);
      D.assertReview(again);
      assert.strictEqual(again.kv.ASK_ID, undefined, again.show);
      assert.ok(again.steps.some((s) => s.includes("[glossary-drift ")), again.show);
    });
    test("MD-i: an upstream inconsistency asks with the printed source, on an approved round too", () => {
      const source = "codex-review-loop.upstream-inconsistency~v1;f=detail-plan;c=1;e=0;r=1;q=reviewer:C1>outline";
      const row = "C1\tHIGH\tfixture quote";
      const sid = D.reviewed();
      for (const rc of [1, 0]) {
        const r = exit(sid, rc, { lines: [row, `DIALOG_SOURCE=${source}`] });
        H.assertAsk(r, source);
        D.assertRelayed(r, [row]);
      }
      H.assertAction(exit(sid, 0, { lines: [row] }), "run");
    });
    test("MD-i: an automatic A decision on an approved round names the plan file to revise", () => {
      const r = exit(D.reviewed(), 0, { lines: ["C1\tHIGH\tfixture quote"] });
      H.assertAction(r, "run");
      D.assertPlanPath(r);
    });
    test("MD-i: accepted HIGHs go on to the assembly; without exit 6 there is nothing to accept", () => {
      const sid = D.reviewed();
      H.assertHalt(at(sid, "assemble"), "blocked");
      H.assertAsk(exit(sid, 6), "codex-review-loop.high-unresolved-accept");
      assert.deepStrictEqual(D.tools(at(sid, "assemble")), GATE_TOOLS);
    });
  }
  return { exits, assembly, pauses };
};
