"use strict";
// IC-a .. IC-f of the issue-create driver (#3331): from the request to the survey result. Registered by the entry file.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../feature-3331-drivers/harness");
const { REPO, TITLE, BODY, KEYS, flat } = require("./world");

const CLOSES = "# Intent\n\n## Issues\n\n- #41: first\n- #42: second\n";

module.exports = (T) => {
  const worker = (r) => {
    H.assertAction(r, "launch-worker");
    T.assertNoFiling(r);
    assert.strictEqual(r.kv.WORKER, "issue-create-survey-worker", r.show);
    return JSON.parse(r.lines.find((l) => l.startsWith("WORKER_PROMPT=")).slice("WORKER_PROMPT=".length));
  };
  const reviewedArtifact = () => JSON.parse(fs.readFileSync(T.review.file("artifact"), "utf8"));
  const assertNoReview = () => assert.deepStrictEqual([T.review.requests(), T.review.calls()], [[], []]);

  function board() {
    test("IC-a: a missing board is asked about, and skipping it is good for this time only", () => {
      const f = T.fixture();
      for (let i = 0; i < 2; i++) {
        T.preflight.set({ exit: 1 });
        const r = T.start(f);
        H.assertAsk(r, "issue-create.no-board");
        assert.deepStrictEqual(r.cmds, []);
        worker(T.at(f, "start", "skip-this-time"));
      }
    });
    test("IC-a: the setup answer names /migrate-tracker, and the next start checks the board again", () => {
      const f = T.fixture();
      T.preflight.set({ exit: 1 });
      T.start(f);
      const r = T.at(f, "start", "run-issue-setup");
      H.assertAction(r, "run");
      T.assertNoFiling(r);
      assert.ok(r.lines.some((l) => /^(STEP|NEXT_SKILL)=.*\bmigrate-tracker\b/.test(l)), r.show);
      T.preflight.set({ exit: 1 });
      H.assertAsk(T.start(f), "issue-create.no-board");
      assert.strictEqual(T.preflight.calls().length, 1);
    });
    const other = "https://git.example.com/example/app.git";
    for (const [label, remote, repo, checks] of [
      ["no --repo on GitHub", undefined, undefined, 1],
      ["--repo on GitHub", undefined, REPO, 1],
      ["--repo on another host", other, REPO, 1],
      ["no --repo on another host", other, undefined, 0],
    ]) {
      test(`IC-a: ${label} -> ${checks} board check(s)`, () => {
        const f = T.fixture({ remote, req: { repo } });
        const r = T.start(f);
        assert.strictEqual(r.code, 0, r.show);
        assert.deepStrictEqual(T.preflight.calls().map((a) => [a.includes("--check-project"), T.opt(a, "--repo")]), Array(checks).fill([true, REPO]));
      });
    }
    test("IC-a: a target repo that cannot be resolved goes no further", () => {
      const f = T.fixture({ req: { repo: undefined } });
      T.gh.setSpec({ fallback: { stderr: "fixture gh failure", exit: 1 } });
      T.assertHeld(T.start(f));
      assertNoReview();
    });
  }

  function notice() {
    for (const [label, intent] of [["no intent file", undefined], ["an intent that closes nothing", "# Intent\n\n## Issues\n\n## Scope\n"]]) {
      test(`IC-b: ${label} goes on without a notice`, () => {
        const r = T.start(T.fixture({ intent }));
        assert.ok(!("closes_issues" in worker(r)) && !("NOTICE" in r.kv), r.show);
      });
    }
    test("IC-b: a caller without a session goes on without a notice", () => {
      const f = T.fixture({ intent: CLOSES });
      const r = T.run(["--at", "start", "--input", T.file(JSON.stringify(f.req))], { cwd: f.cwd });
      assert.ok(!("closes_issues" in worker(r)) && !("NOTICE" in r.kv), r.show);
    });
    test("IC-b: closed issues give a notice and reach the worker", () => {
      const r = T.start(T.fixture({ intent: CLOSES }));
      assert.deepStrictEqual(worker(r).closes_issues, [41, 42]);
      assert.match(r.kv.NOTICE || "", /#41\b.*#42\b/);
    });
  }

  function body() {
    const ask = (r) => {
      H.assertAsk(r, "issue-create.body-missing");
      assert.deepStrictEqual(r.cmds, []);
    };
    test("IC-c: a body without both fields filled is asked about", () => {
      for (const text of ["", "## Background\n\nx\n", "Changes: y\n", "## Background\n\n## Changes\n\ny\n"]) ask(T.start(T.fixture({ req: { body: text } })));
    });
    test("IC-c: the three accepted shapes pass and the worker gets each field", () => {
      for (const text of ["Background: alpha\nChanges: beta\n", "## Background\n\nalpha\n\n## Changes\n\nbeta\n", "### Background\nalpha\n### Changes\nbeta\n"]) {
        const p = worker(T.start(T.fixture({ req: { body: text } })));
        assert.deepStrictEqual([flat(p.background), flat(p.changes), p.body], ["alpha", "beta", text]);
      }
    });
    for (const answer of ["fix-now", "template"]) {
      test(`IC-c: ${answer} waits for the body, asks again while it is incomplete, then goes on with it`, () => {
        const f = T.fixture({ req: { body: "free text" } });
        ask(T.start(f));
        const wait = T.at(f, "body", answer);
        H.assertAction(wait, "judge");
        assert.deepStrictEqual(wait.cmds, []);
        ask(T.at(f, "body", answer, "## Background\n\nonly this\n"));
        assert.strictEqual(worker(T.at(f, "body", answer, BODY)).body, BODY);
      });
    }
    test("IC-c: bypass goes on, and only then does the filing carry the schema escape", () => {
      const text = "free text";
      for (const bypass of [true, false]) {
        const f = T.fixture({ req: { body: bypass ? text : BODY } });
        if (bypass) ask(T.start(f));
        worker(bypass ? T.at(f, "body", "bypass") : T.start(f));
        const r = T.reviewed(T.at(f, "survey", "complete", T.survey(f)), f);
        T.assertDispatch(r, f, "none");
        assert.strictEqual(T.skipSchemaSeen(r, f), bypass ? "1" : "", r.show);
      }
    });
  }

  function routes() {
    test("IC-d: the plain route hands the worker the whole proposal", () => {
      const f = T.fixture({ req: { severity: "high", title: `${TITLE}\nsecond line` } });
      const r = T.start(f);
      const p = worker(r);
      assert.strictEqual(flat(p.title), `${TITLE} second line`);
      assert.deepStrictEqual([p.target_repo, p.severity, p.body, p.session_id, H.norm(p.artifact_dir), H.norm(p.agents_main_root)],
        [REPO, "high", BODY, f.sid, H.norm(T.plansDir), H.norm(T.root)]);
      assert.ok(p.dispatch_directive.includes("rules/shell-commands.md"), p.dispatch_directive);
      assertNoReview();
    });
    for (const [label, remote] of [["another host", "https://git.example.com/example/app.git"], ["no origin", null]]) {
      test(`IC-d: ${label} skips the survey with a none artifact`, () => {
        const f = T.fixture({ remote, req: { repo: undefined, severity: "high" } });
        T.assertDispatch(T.reviewed(T.start(f), f), f, "none");
        const a = reviewedArtifact();
        assert.deepStrictEqual([a.verdict, a.target, a.target_repo, a.proposal.body, a.proposal.severity], ["none", null, REPO, BODY, "high"]);
      });
    }
    test("IC-d: --skip-survey reviews a bulk artifact for the caller's parent", () => {
      const f = T.fixture({ req: { skip_survey: true, parent: 9, manifest: T.file("one\tbody 1\ntwo\tbody 2\n") } });
      T.stage(f, { final: { verdict: "bulk-sub-of", target: 9 }, gate: "G1" });
      H.assertAction(T.reviewed(T.start(f), f), "judge");
      const a = reviewedArtifact();
      assert.deepStrictEqual([a.verdict, a.target, a.target_repo], ["bulk-sub-of", 9, REPO]);
    });
    test("IC-d: --skip-survey without a readable manifest goes no further", () => {
      for (const req of [{ parent: 9 }, { parent: 9, manifest: `${T.tmp}/none.tsv` }, { manifest: T.file("one\tb\n") }]) {
        T.assertHeld(T.start(T.fixture({ req: { skip_survey: true, ...req } })));
      }
    });
  }

  // placed(f, flag) -> the placement command of a started request, after checking every argument.
  function placed(r, f, flag) {
    H.assertAction(r, "run");
    assert.deepStrictEqual(T.tools(r), ["RUN run-placement.sh"], r.show);
    const { args } = T.named(r)[0];
    assert.deepStrictEqual([T.opt(args, flag), T.opt(args, "--target-repo"), T.opt(args, "--notes"), flat(T.opt(args, "--title"))], ["7", REPO, "auto", flat(TITLE)]);
    assert.deepStrictEqual([flat(T.opt(args, "--background")), flat(T.opt(args, "--changes"))], ["The cache isn't cleared. Second line.", "- Clear `it` - Log $(it)"]);
    assert.deepStrictEqual(T.all(args, "--finding-key"), KEYS);
    return T.opt(args, "--out");
  }
  const into = () => T.fixture({ req: { placement_into: 7 } });
  const unjudged = "ROUTE=stopped\nDIALOG=final-list-item\n";
  // askedItem(f): the first placement run could not judge the user's text, so the item dialog is up.
  function askedItem(f) {
    const out = placed(T.start(f), f, "--placement-into");
    fs.copyFileSync(T.survey(f).path, out);
    T.assertDialog(T.at(f, "route", undefined, unjudged), f, T.FINAL_LIST, "final-list-item", { unjudged: true, flags: { "--into": "7", "--claim": out } });
  }
  function placement() {
    test("IC-e: ROUTE=survey launches the survey", () => {
      const f = into();
      placed(T.start(f), f, "--placement-into");
      worker(T.at(f, "route", undefined, "ROUTE=survey\n"));
    });
    test("IC-e: ROUTE=artifact reviews the artifact the script wrote", () => {
      const f = T.fixture({ req: { placement_parent: 7 } });
      const out = placed(T.start(f), f, "--placement-parent");
      fs.copyFileSync(T.survey(f, { verdict: "sub-of", target: 7 }).path, out);
      T.stage(f, { final: { verdict: "sub-of", target: 7 }, gate: "no" });
      T.assertDispatch(T.reviewed(T.at(f, "route", undefined, "ROUTE=artifact\n"), f), f, "sub-of", { "--parent": "7" });
      assert.strictEqual(H.norm(T.opt(T.review.calls()[0], "--artifact")), H.norm(out));
    });
    test("IC-e: merged, failed, a plain stopped and an unreadable answer end the run", () => {
      for (const text of ["ROUTE=merged\n", "ROUTE=failed\n", "ROUTE=stopped\n", ""]) {
        const f = into();
        T.start(f);
        T.assertHeld(T.at(f, "route", undefined, text));
        assertNoReview();
      }
    });
    test("IC-e: an unjudged text asks by the item dialog and runs the same placement once more", () => {
      const f = into();
      askedItem(f);
      placed(T.at(f, "route", "answered"), f, "--placement-into");
      worker(T.at(f, "route", undefined, "ROUTE=survey\n"));
    });
    test("IC-e: a second unjudged answer stops instead of asking a second time", () => {
      const f = into();
      askedItem(f);
      T.at(f, "route", "answered");
      T.assertStopped(T.at(f, "route", undefined, unjudged));
      T.assertHeld(T.at(f, "route", "answered"));
    });
  }

  function surveyResult() {
    test("IC-f: a failed survey stops before the review", () => {
      const f = T.fixture();
      T.start(f);
      T.assertStopped(T.at(f, "survey", "failed"));
      assertNoReview();
    });
    test("IC-f: no candidates gives the review a none artifact with the claim", () => {
      const f = T.fixture({ req: { severity: "high" } });
      T.start(f);
      T.assertDispatch(T.reviewed(T.at(f, "survey", "no_candidates"), f), f, "none");
      const a = reviewedArtifact();
      assert.deepStrictEqual([a.verdict, a.target_repo, a.proposal.body, a.proposal.severity], ["none", REPO, BODY, "high"]);
    });
    test("IC-f: a complete survey is reviewed as it is, into a new final artifact", () => {
      const f = T.fixture();
      T.assertDispatch(T.surveyed(f), f, "none");
      assert.strictEqual(T.review.calls().length, 1);
      assert.strictEqual(H.norm(T.opt(T.review.calls()[0], "--artifact")), H.norm(T.surveyPath(f)));
    });
    test("IC-f: a second finding of the session is never reviewed over the final artifact of the first", () => {
      const f = T.fixture();
      T.assertDispatch(T.surveyed(f), f, "none");
      T.assertConfirm(T.surveyed(f, { final: null, gate: "G3" }), f, "G3");
      assert.strictEqual(T.review.calls().length, 1);
      assert.ok(!fs.existsSync(T.review.file("leftover")), "a review that writes nothing would leave the old verdict");
    });
    test("IC-f: a complete survey whose artifact cannot be read is blocked", () => {
      for (const input of [{ path: path.join(T.tmp, "none.json") }, "{\"broken\": "]) {
        const f = T.fixture();
        T.start(f);
        H.assertHalt(T.at(f, "survey", "complete", input), "blocked");
      }
    });
  }

  return { board, notice, body, routes, placement, surveyResult };
};
