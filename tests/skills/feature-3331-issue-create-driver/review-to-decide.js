"use strict";
// IC-g .. IC-j, IC-l and IC-m of the issue-create driver (#3331): from the review to the user's approval.
// The point of every case: no filing command is printed before the approval that case needs. Registered by the entry file.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const H = require("../feature-3331-drivers/harness");
const { entry, writeNotes, key } = require("../../lib/this-pr-notes-fixture");
const { TITLE, BODY, QUOTE, KEYS, flat } = require("./world");

module.exports = (T) => {
  const REOPEN = { verdict: "reopen", target: 12 };
  const DISPUTED = { ...REOPEN, review: { status: "disputed", verdict: "sibling", target: null, related: [5, 6] } };
  const reopenFlags = { "--target": "12", "--merged-finding-file": (p) => assert.strictEqual(fs.readFileSync(p, "utf8"), BODY) };
  const decisions = () => T.record.calls().map((a) => a.slice(1, 4));
  // decide(f, result, staged, input): one answer; `staged` is what a further review or gate run would print.
  function decide(f, result, staged, input) {
    if (staged) T.stage(f, staged);
    T.record.set({});
    return T.at(f, "decide", result, input);
  }

  function changesUnmet() {
    const final = { review: { reason: `changes-unmet: second item; ${QUOTE}` } };
    test("IC-g: unmet changes come back for a rewrite before the gate, and the rewrite is what gets filed", () => {
      const f = T.fixture();
      const r = T.surveyed(f, { final, gate: "no" });
      H.assertAction(r, "judge");
      assert.deepStrictEqual(r.cmds, []);
      assert.ok(r.out.includes(QUOTE), "the listed items are shown as the reviewer wrote them");
      assert.deepStrictEqual(T.gate.calls(), []);
      const revised = `## Background\n\nThe cache isn't cleared.\n\n## Changes\n\n- Clear it\n- Log it (${QUOTE})\n`;
      T.assertDispatch(T.at(f, "review", "revised", revised), f, "none", {}, { body: revised });
      assert.strictEqual(T.review.calls().length, 1, "a rewrite is not a new review");
    });
    test("IC-g: a reopen posts the rewritten body as the merged finding", () => {
      const f = T.fixture();
      T.surveyed(f, { final: { ...REOPEN, ...final }, gate: "no" });
      const revised = "Background: a\nChanges: b\n";
      T.assertDispatch(T.at(f, "review", "revised", revised), f, "reopen",
        { "--target": "12", "--merged-finding-file": (p) => assert.strictEqual(fs.readFileSync(p, "utf8"), revised) }, { body: revised });
    });
  }

  function gate() {
    test("IC-h: no confirmation needed goes to the dispatch, with one gate run in this session for every key", () => {
      const f = T.fixture();
      T.assertDispatch(T.surveyed(f), f, "none");
      const [args, ...more] = T.gate.calls();
      assert.deepStrictEqual([T.all(args, "--finding-key"), more.length], [KEYS, 0]);
      assert.strictEqual(fs.readFileSync(T.gate.file("sid"), "utf8"), f.sid);
      assert.deepStrictEqual(T.record.calls(), []);
    });
    test("IC-h: a deferred finding stops unfiled, also when the gate says no confirmation is needed", () => {
      for (const out of ["no+defer: yes", "G1+defer: yes"]) {
        const f = T.fixture();
        T.assertStopped(T.surveyed(f, { gate: out }), f);
      }
    });
    const ITEM = "no+defer: yes+dialog: final-list-item";
    const askedItem = (f) => T.assertDialog(T.surveyed(f, { gate: ITEM }), f, T.FINAL_LIST, "final-list-item", { unjudged: true, flags: { "--into": undefined } });
    test("IC-h: the item dialog is followed by exactly one more gate run", () => {
      const f = T.fixture();
      askedItem(f);
      T.stage(f, { gate: "no" });
      T.assertDispatch(T.at(f, "gate", "answered"), f, "none");
      assert.strictEqual(T.gate.calls().length, 1);
      assert.deepStrictEqual(T.all(T.gate.calls()[0], "--finding-key"), KEYS);
    });
    test("IC-h: a gate that still defers after the dialog stops, with or without another dialog line", () => {
      for (const out of [ITEM, "no+defer: yes"]) {
        const f = T.fixture();
        askedItem(f);
        T.stage(f, { gate: out });
        T.assertStopped(T.at(f, "gate", "answered"), f);
        T.stage(f, { gate: "no" });
        T.assertHeld(T.at(f, "gate", "answered"));
        assert.deepStrictEqual(T.gate.calls(), [], "no third gate run");
      }
    });
    test("IC-h: a gate that fails or prints no verdict files nothing", () => {
      for (const g of [{ out: "confirm: no\nreasons: \n", exit: 2 }, { out: "", exit: 0 }]) {
        T.assertHeld(T.surveyed(T.fixture(), { gate: g }));
      }
    });
  }

  const MUST_ASK = [
    ["G0", "G0,G1", REOPEN],
    ["G3, no final artifact", "G3", null],
    ["a disputed review", "G1,G2", DISPUTED],
  ];
  function mustAsk() {
    for (const [label, reasons, final] of MUST_ASK) {
      test(`IC-i: ${label} asks the user, whatever the model thinks`, () => {
        const f = T.fixture();
        T.assertConfirm(T.surveyed(f, { final, gate: reasons }), f, reasons);
        const r = decide(f, "agree", undefined, "the model is sure");
        T.assertNoFiling(r);
        if (r.kv.ACTION === "ask_user") T.assertConfirm(r, f, reasons);
        else H.assertHalt(r, "blocked");
        assert.ok(!decisions().some((d) => d[1] === "auto"), "no self-approval on record");
      });
    }
    test("IC-i: a refusal files nothing, is recorded as asked, and cannot be turned round", () => {
      const f = T.fixture();
      T.surveyed(f, { gate: "G0" });
      T.assertStopped(decide(f, "declined"), f);
      assert.deepStrictEqual(decisions(), [[f.sid, "asked", "G0"]]);
      T.assertHeld(decide(f, "approved", { gate: "no" }));
    });
    test("IC-i: a dispute is settled by the side the user took", () => {
      for (const [answer, verdict, flags] of [["approved", "reopen", reopenFlags], ["reviewer", "sibling", { "--related": "5,6" }]]) {
        const f = T.fixture();
        T.surveyed(f, { final: DISPUTED, gate: "G1,G2" });
        T.assertDispatch(decide(f, answer), f, verdict, flags);
        assert.deepStrictEqual(decisions(), [[f.sid, "asked", "G1,G2"]]);
      }
    });
    test("IC-i: the reviewer's side cannot be taken where nothing is disputed", () => {
      const f = T.fixture();
      T.surveyed(f, { gate: "G0" });
      T.assertHeld(decide(f, "reviewer", { gate: "no" }));
    });
  }

  function approvals() {
    test("IC-j: after a G0 approval the gate runs again with the same keys, and the filing needs G0 gone", () => {
      for (const [now, files] of [["no", true], ["G1", true], ["G0,G1", false],["no+defer: yes", false], ["G3", false]]) {
        const f = T.fixture();
        T.surveyed(f, { final: REOPEN, gate: "G0,G1" });
        const r = decide(f, "approved", { gate: now });
        if (files) T.assertDispatch(r, f, "reopen", reopenFlags);
        else T.assertHeld(r);
        assert.deepStrictEqual(T.gate.calls().map((a) => T.all(a, "--finding-key")), [KEYS], now);
        assert.strictEqual(T.review.calls().length, 1, "G0 needs no new review");
      }
    });
    test("IC-j: one approval buys one more gate run", () => {
      const f = T.fixture();
      T.surveyed(f, { gate: "G0" });
      T.assertHeld(decide(f, "approved", { gate: "G0" }));
      T.assertHeld(decide(f, "approved", { gate: "no" }));
      assert.deepStrictEqual(T.gate.calls(), []);
    });
    const afterG3 = (f, staged) => {
      T.assertConfirm(T.surveyed(f, { final: null, gate: "G3" }), f, "G3");
      return T.reviewed(decide(f, "approved", staged), f);
    };
    test("IC-j: after a G3 approval the review runs again and its result is filed", () => {
      const f = T.fixture();
      T.assertDispatch(afterG3(f, { final: REOPEN, gate: "G1" }), f, "reopen", reopenFlags);
      assert.deepStrictEqual([T.review.calls().length, T.gate.calls().length], [1, 1]);
      assert.strictEqual(H.norm(T.opt(T.review.calls()[0], "--artifact")), H.norm(T.surveyPath(f)));
    });
    test("IC-j: a second G3 stops, and no approval starts a third review", () => {
      const f = T.fixture();
      T.assertStopped(afterG3(f, { final: null, gate: "G3" }), f);
      T.assertHeld(decide(f, "approved", { final: {}, gate: "no" }));
      assert.deepStrictEqual([T.review.requests(), T.review.calls()], [[], []]);
    });
    test("IC-j: a dispute that first shows in the repeated review is put to the user", () => {
      const f = T.fixture();
      T.assertConfirm(afterG3(f, { final: DISPUTED, gate: "G1,G2" }), f, "G1,G2");
    });
  }

  function fixInSession() {
    const mine = { verdict: "fix-in-session", target: 42 };
    const candidates = [{ number: 42, closes_session: true }];
    const FOUND = ["Cache is not cleared", "Log is not written"];
    // ran(r, f): every printed command, run for real in the fixture repo -> the joined stdout.
    const ran = (r, f) => r.cmds.map((c) => {
      const x = T.runPrinted(c.command, { root: T.root, cwd: f.cwd, env: { CLAUDE_CODE_SESSION_ID: f.sid } });
      assert.strictEqual(x.code, 0, x.show);
      return x.out;
    }).join("");
    for (const [label, final, keyed] of [["the final verdict", mine, true], ["the reviewer's verdict", { review: { ...mine, status: "disputed" } }, true], ["the verdict on a finding without a key", mine, false]]) {
      test(`IC-l: fix-in-session as ${label} hands the finding back without filing or asking`, (t) => {
        const keys = keyed ? FOUND.map((b) => key("BugsFound", b)) : [];
        const f = T.fixture({ intent: "## Issues\n\n- #41\n- #42\n", req: { severity: "high", finding_keys: keys } });
        const notes = writeNotes(f.cwd, { BugsFound: keyed ? FOUND.map((b) => entry(b, { scope: "other", rescoped: true })) : [] });
        t.after(() => fs.rmSync(notes, { force: true }));
        const r = T.surveyed(f, { final: { ...final, candidates }, gate: "no" });
        H.assertAction(r, "run");
        T.assertNoFiling(r);
        const cmds = T.named(r);
        assert.deepStrictEqual(cmds.filter((c) => c.tool !== "rm").map((c) => [c.kind, c.tool]), [["RUN", "run-fix-in-session.sh"]], r.show);
        const { args } = cmds.find((c) => c.tool !== "rm");
        assert.strictEqual(H.norm(args[0]), H.norm(T.opt(T.review.calls()[0], "--out")));
        assert.deepStrictEqual([args[1], T.opt(args, "--closes"), T.opt(args, "--title"), T.opt(args, "--severity"), T.all(args, "--finding-key")],
          ["auto", "41,42", flat(TITLE), "high", keys]);
        assert.ok(ran(r, f).includes("#42"), "the script reports the goal issue");
        const lines = fs.readFileSync(notes, "utf8").split(/\r?\n/).filter((l) => l.startsWith("- "));
        assert.strictEqual(lines.length, keyed ? FOUND.length : 1);
        for (const l of lines) assert.ok(l.includes("pr-scope: this-pr") && !l.includes("rescoped-from"), l);
        assert.ok(!fs.existsSync(T.surveyPath(f)), "the survey artifact stays");
        assert.deepStrictEqual([T.gate.calls(), T.record.calls()], [[], []]);
        T.assertHeld(decide(f, "approved", { gate: "no" }));
        T.assertHeld(T.at(f, "dispatch", "0", "https://github.com/example/app/issues/70\n"));
      });
    }
  }

  function selfJudged() {
    const judged = (f, gateOut = "G1") => {
      const r = T.surveyed(f, { final: REOPEN, gate: gateOut });
      H.assertAction(r, "judge");
      assert.deepStrictEqual(r.cmds, []);
      return r;
    };
    test("IC-m: agreement is recorded as auto first, then files without asking", () => {
      const f = T.fixture();
      judged(f);
      T.assertDispatch(decide(f, "agree", undefined, QUOTE), f, "reopen", reopenFlags);
      const [[plans, ...rest]] = T.record.calls();
      assert.strictEqual(H.norm(plans), H.norm(T.plansDir));
      assert.deepStrictEqual(rest.slice(0, 3), [f.sid, "auto", "G1"]);
      assert.ok(rest[3].includes("keep it"), "the rationale is recorded");
    });
    test("IC-m: agreement that cannot be recorded turns into a question", () => {
      const f = T.fixture();
      judged(f);
      T.record.set({ exit: 1 });
      T.assertConfirm(T.at(f, "decide", "agree", "fine"), f, "G1");
      T.assertDispatch(decide(f, "approved"), f, "reopen", reopenFlags);
      assert.deepStrictEqual(decisions(), [[f.sid, "asked", "G1"]]);
    });
    test("IC-m: disagreement asks, and the answer is recorded as asked", () => {
      const f = T.fixture();
      judged(f);
      T.assertConfirm(decide(f, "disagree"), f, "G1");
      assert.ok(!decisions().some((d) => d[1] === "auto"));
      T.assertDispatch(decide(f, "approved"), f, "reopen", reopenFlags);
      assert.deepStrictEqual(decisions(), [[f.sid, "asked", "G1"]]);
    });
    test("IC-m: text: unjudged reaches the dialog command", () => {
      const f = T.fixture();
      T.assertConfirm(T.surveyed(f, { gate: "G0+text: unjudged" }), f, "G0", true);
    });
    test("IC-m: an approval nobody was asked for files nothing", () => {
      const f = T.fixture();
      judged(f);
      T.assertHeld(decide(f, "approved", { gate: "no" }));
    });
  }

  return { changesUnmet, gate, mustAsk, approvals, fixInSession, selfJudged };
};
