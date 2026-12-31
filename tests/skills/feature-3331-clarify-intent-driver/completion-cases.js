"use strict";
// Gate and completion cases of ../feature-3331-clarify-intent-driver-completion.js (No case markers: the entry wraps each
// exported function in caseBegin/caseEnd).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const H = require("../feature-3331-drivers/harness");
const { DRIVER, COMPLETION, GUARD, COMPLETE, OWN } = require("./flow");

const CONFIRM = /^echo "<<WORKFLOW_CONFIRM_INTENT: [^\n]*>>"$/;
const RESET = (reason) => `echo "<<WORKFLOW_RESET_FROM_clarify_intent: ${reason}>>"`;
const NO_RESEARCH = 'echo "<<WORKFLOW_RESEARCH_NOT_NEEDED: surveys already complete via workflow-init>>"';
const EITHER = "either script";
const SURVEY ="# Survey\n\n## Verified Claims\n- x\n";

module.exports = function cases(F, W) {
  // assertPresent(r): the plan presentation turn, whose only sentinel is the confirmation of the intent.
  function assertPresent(r) {
    H.assertAction(F.unfinished(r), "present");
    assert.deepStrictEqual(r.cmds.filter((c) => CONFIRM.test(c.command)).map((c) => c.kind), ["RUN"], r.show);
  }
  // assertRerun(r, sid, script): run, with this one of the two completion scripts and not the other.
  // EITHER: SKILL.md does not say which of them follows the answer.
  function assertRerun(r, sid, script) {
    H.assertAction(F.unfinished(r), "run");
    const got = F.named(r).filter((c) => [COMPLETION, GUARD].includes(c.tool));
    const tool = script === EITHER && got.length ? got[0].tool : script;
    assert.deepStrictEqual(got.map((c) => [c.kind, c.tool, c.args.map(H.norm)]), [["RUN", tool, ["--session-id", sid, "--plans-dir", H.norm(W.plansDir)]]], r.show);
  }

  function gate() {
    const answer = (action, reason = OWN, more = []) => [`GATE_ACTION=${action}`, "GATE_CONFIRM_INTENT=ON", ...more, 'GATE_HINT="fixture hint = a"', `REASON="${reason}"`, "FUTURE_KEY=a  b"];
    const AUDIT = ["GATE_AUDIT_RUN_ID=run-1", "GATE_AUDIT_VERDICT=BLOCK", 'GATE_AUDIT_SUMMARY="fixture findings"'];
    let shared; // one session: asking the gate again changes nothing
    for (const [label, lines, action, exit] of [
      ["proceed", answer("proceed"), "run"], ["ask", answer("ask"), "present"],
      ["audit-wait", answer("audit-wait", OWN, AUDIT.slice(0, 1)), "judge"], ["audit-block", answer("audit-block", OWN, AUDIT), "judge"],
      ["none", answer("none", "no-confirm-gate-for-step:research"), "stop"], ["present-and-stop, which is for the detail plan", answer("present-and-stop"), "stop"],
      ["ask of another step", answer("ask", "outline: CONFIRM_OUTLINE=ON"), "stop"], ["proceed of another step", answer("proceed", "outline: CONFIRM_OUTLINE=OFF"), "stop"],
      ["an unknown action", answer("bogus"), "stop"], ["no answer", [], "stop"], ["a failure", answer("proceed"), "stop", 1],
    ]) {
      test(`CI-m: gate ${label} -> ${action}`, () => {
        F.setGate(lines.length ? `${lines.join("\n")}\n` : "", exit);
        shared = shared || F.written(["#12"]);
        const r = F.at("gate", shared);
        F.setAsk();
        if (action === "present") assertPresent(r);
        else {
          H.assertAction(F.unfinished(r), action);
          assert.ok(!r.runs.some((c) => CONFIRM.test(c)), r.show);
        }
        if (action === "stop") H.assertHalt(r, "stop");
        if (!exit) for (const l of lines) assert.ok(r.lines.includes(l), `not relayed: ${l}\n${r.show}`);
      });
    }
    test("CI-m: the answer of next-step itself is accepted", () => {
      const sid = F.written(["#12"]);
      const r = F.at("gate", sid, { via: W.driver(DRIVER) });
      F.unfinished(r);
      assert.strictEqual(r.code, 0, r.show);
      assert.ok(["present", "judge"].includes(r.kv.ACTION) && /^(ask|audit-wait)$/.test(r.kv.GATE_ACTION), r.show);
    });
  }

  function revise() {
    test("CI-m: a revision appends its note to each issue and presents the plan again", () => {
      const sid = F.written(["#12", "example-owner/other-repo#5"]);
      const r = F.at("gate", sid, { result: "revised", input: "first line\nit's \"second\" $(x) line\n" });
      assertPresent(r);
      const appends = F.named(r).filter((c) => c.tool !== "echo");
      assert.deepStrictEqual(appends.map((c) => [c.kind, c.tool, c.args.slice(0, -1)]), [
        ["RUN", "bin/github-issues/issue-body-append.sh", ["--issue", "12", "--note-file"]],
        ["RUN", "bin/github-issues/issue-body-append.sh", ["--issue", "5", "--repo", "example-owner/other-repo", "--note-file"]],
      ]);
      for (const c of appends) assert.strictEqual(fs.readFileSync(c.args[c.args.length - 1], "utf8"), "first line\nit's \"second\" $(x) line\n");
    });
    test("CI-m: without an issue nothing is appended, and revisions have no limit", () => {
      const sid = F.written([]);
      for (let i = 0; i < 6; i++) {
        const r = F.at("gate", sid, { result: "revised", input: `note ${i}` });
        assertPresent(r);
        assert.deepStrictEqual(F.tools(r), ["echo"]);
      }
    });
  }

  function notDo() {
    const complete = (sid, input) => F.unfinished(F.at("completion", sid, { input }));
    const [CLOSE, WIP] = ["bin/github-issues/close-not-planned.sh", "bin/github-issues/wip-state.sh"];
    const closing = (n) => [["RUN", CLOSE, ["--type", "cancelled", n]], ["RUN", WIP, ["clear", n]]];
    const pairs = (r) => F.named(r).map((c) => [c.kind, c.tool, c.args]);
    test("CI-g: no not-do issue -> run-completion.sh alone", () => {
      for (const entries of [["#12"], []]) {
        const sid = F.written(entries);
        const r = complete(sid);
        assertRerun(r, sid, COMPLETION);
        assert.deepStrictEqual(F.tools(r), [COMPLETION], r.show);
      }
    });
    test("CI-g: a not-do issue is closed and leaves the intent before run-completion.sh", () => {
      const sid = F.written(["#12", "#34"]);
      const r = complete(sid, "#34\n");
      assertRerun(r, sid, COMPLETION);
      assert.deepStrictEqual(pairs(r).slice(0, -1), closing("34"));
      F.assertBefore(r, [F.plan(sid, "intent")], COMPLETION);
    });
    test("CI-g: no issue left -> the closes, the way out and a stop", () => {
      const sid = F.written(["#12", "#34"]);
      const r = complete(sid, "#12\n#34\n");
      H.assertAction(r, "stop");
      assert.deepStrictEqual(pairs(r), [...closing("12"), ...closing("34")]);
      assert.ok(F.lineAt(r, ["/workflow-abort-accepted"], /^(REASON|NEXT_HINT|STEP)=/) >= 0 && !r.out.includes("make-outline-plan"), r.show);
    });
    test("CI-g: an entry that is not in the intent is blocked", () => {
      const sid = F.written(["#12", "example-owner/other-repo#5"]);
      for (const input of ["#99\n", "#5\n"]) H.assertHalt(complete(sid, input), "blocked");
    });
    test("CI-g: another repository's not-do issue is closed and cleared there, then run-completion.sh runs", () => {
      const repo = "example-owner/other-repo";
      const sid = F.written(["#12", `${repo}#5`]);
      const r = complete(sid, `${repo}#5\n`);
      assertRerun(r, sid, COMPLETION);
      const got = F.named(r);
      assert.deepStrictEqual(got.map((c) => [c.kind, c.tool]), [["RUN", CLOSE], ["RUN", WIP], ["RUN", COMPLETION]], r.show);
      // How the repository is passed is free: close-not-planned.sh has no --repo today.
      for (const [c, wanted] of [[got[0], ["--type", "cancelled", "5"]], [got[1], ["clear", "5"]]]) {
        for (const a of wanted) assert.ok(c.args.includes(a), `${a} for ${c.tool}\n${r.show}`);
        assert.ok([...c.args, ...c.env].some((a) => a.replace(/^[\w-]+=/, "") === repo), `no ${repo} for ${c.tool}\n${r.show}`);
      }
      F.assertBefore(r, [F.plan(sid, "intent")], COMPLETION);
    });
  }

  function tokens() {
    const token = (sid, text) => F.token(sid, `${text}\n`);
    test("CI-h, CI-n: PROCEED completes the step, then the Jev judgment; only an invalid survey is launched again", () => {
      for (const [files, invalid] of [
        [{ "survey-code": SURVEY, "survey-history": SURVEY }, []], [{ "survey-code": SURVEY }, ["history"]],
        [{ "survey-code": "# Survey\n", "survey-history": SURVEY }, ["code"]], [{}, ["code", "history"]],
      ]) {
        const r = token(F.written(["#12"], files), "PROCEED");
        H.assertAction(r, "judge");
        assert.deepStrictEqual(r.cmds.map((c) => [c.kind, c.command]), (invalid.length ? [COMPLETE] : [COMPLETE, NO_RESEARCH]).map((c) => ["RUN", c]));
        for (const kind of ["code", "history"]) assert.strictEqual(F.lineAt(r, [`survey-${kind}`]) >= 0, invalid.includes(kind), r.show);
        for (const word of ["skills/_shared/complexity-and-outline-skip.md", "make-outline-plan"]) assert.ok(F.lineAt(r, [word]) >= 0, r.show);
      }
    });
    test("CI-h: CREATED and NEED_ISSUE backfill the intent, then run the guard loop only", () => {
      const sid = F.written([]);
      for (const [text, first] of [["CREATED:77", "#77"], ["NEED_ISSUE", "issue-create"]]) {
        const r = token(sid, text);
        assertRerun(r, sid, GUARD);
        for (const word of [first, F.plan(sid, "intent")]) F.assertBefore(r, [word], GUARD);
      }
    });
    test("CI-i: UNAPPROVED goes back to the presentation, APPROVAL_UNKNOWN stops", () => {
      const sid = F.written(["#12"]);
      assertPresent(token(sid, "UNAPPROVED"));
      H.assertHalt(F.unfinished(token(sid, "APPROVAL_UNKNOWN")), "stop");
    });
    test("CI-k: a failure without a token shows its stderr and stops; so does every unknown token", () => {
      const sid = F.written(["#12"]);
      const failed = F.unfinished(F.at("completion", sid, { result: "failed", input: "[run-completion] fixture cause\nRUN=evil\n" }));
      H.assertHalt(failed, "stop");
      assert.ok(failed.out.includes("[run-completion] fixture cause"), failed.show);
      for (const text of ["", "BOGUS", "proceed", "CLOSED", "CLOSED:", "CREATED:x", "PROCEED2", "PROCEED\nNEED_ISSUE\nBOGUS"]) {
        H.assertHalt(F.unfinished(token(sid, text)), "stop");
      }
    });
  }

  function recovery() {
    const TWO = ["#12", "#34"];
    // [token, source, entries, option count, result, what follows]: a script name, "stop", or the reset reason.
    const ROWS = [
      ["CLOSED:12", "closed", TWO, 3, { reopen: COMPLETION, remove: COMPLETION, abort: "stop" }],
      ["CLOSED:12", "closed", ["#12"], 2, { reopen: COMPLETION, remove: "blocked", abort: "stop" }],
      ["SCAN_BLOCKED", "scan-blocked", [], 2, { retry: COMPLETION, abort: "stop" }],
      ["RC2", "rc2", ["#12"], 2, { skip: EITHER, abort: "stop" }],
      ["RETRY_EXHAUSTED", "retry-exhausted", [], 3, { retry: GUARD, manual: "stop", abort: RESET("tracking-issue guard exhausted") }],
      ["CLOSED_ENTRY", "closed-entry", ["#12"], 2, { reopen: EITHER, abort: RESET("closed tracking entry") }],
    ];
    for (const [text, source, entries, count, answers] of ROWS) {
      test(`CI-j: ${text} with ${entries.length} issue(s) asks clarify-intent.${source} and follows each answer`, () => {
        const sid = F.written(entries);
        const tell = () => {
          const r = F.unfinished(F.token(sid, `${text}\n`));
          H.assertAsk(r, `clarify-intent.${source}`);
          assert.strictEqual(F.questions(r)[0].length, count, r.show);
          if (source === "scan-blocked") assert.ok(r.out.includes("intent-scan-block.txt"), r.show);
          return r;
        };
        for (const [i, [result, follows]] of Object.entries(answers).entries()) {
          tell();
          if (i === 0) H.assertAsk(F.at("completion", sid), `clarify-intent.${source}`);
          const r = F.unfinished(F.at("completion", sid, { result }));
          if (follows === "stop" || follows === "blocked") H.assertHalt(r, follows);
          else if (follows.startsWith("echo")) {
            H.assertAction(r, "stop");
            assert.deepStrictEqual(r.cmds, [{ kind: "RUN", command: follows }]);
          } else assertRerun(r, sid, follows);
          if (result === "remove" && follows === COMPLETION) F.assertBefore(r, [F.plan(sid, "intent")], COMPLETION);
          if (text === "RETRY_EXHAUSTED" && result === "retry") F.assertBefore(r, ["issue-create"], GUARD);
        }
      });
    }
    test("CI-j: an answer without its own open question is blocked", () => {
      const sid = F.written(["#12"]);
      H.assertHalt(F.at("completion", sid, { result: "reopen" }), "blocked");
      H.assertAsk(F.token(sid, "RC2\n"), "clarify-intent.rc2");
      H.assertHalt(F.at("completion", sid, { result: "reopen" }), "blocked");
    });
  }

  return { gate, revise, notDo, tokens, recovery };
};
