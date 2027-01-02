"use strict";
// IC-k, IC-n, IC-o and the common rules of the issue-create driver (#3331): the filing command, its exit
// codes and the records after it. Registered by the entry file.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const H = require("../feature-3331-drivers/harness");
const { REPO, TITLE, BODY, KEYS, flat } = require("./world");

module.exports = (T) => {
  const url = (n) => `https://github.com/${REPO}/issues/${n}\n`;
  const finding = (p) => assert.strictEqual(fs.readFileSync(p, "utf8"), BODY);
  const REOPEN = { verdict: "reopen", target: 12 };
  const MANIFEST = "one\tBackground: a Changes: b\ntwo\tBackground: c Changes: d\n";
  const CASES = {
    none: [{}, {}, url(70)],
    reopen: [REOPEN, { "--target": "12", "--merged-finding-file": finding }, url(12)],
    "sub-of": [{ verdict: "sub-of", target: 9 }, { "--parent": "9" }, url(70)],
    "make-parent": [{ verdict: "make-parent", children: [3, 4] }, { "--children": "3,4" }, url(71) + url(72)],
    sibling: [{ verdict: "sibling", related: [5, 6] }, { "--related": "5,6" }, url(70)],
  };
  // filed(verdict) -> a session whose filing command was printed.
  function filed(verdict, req) {
    const f = T.fixture({ req });
    const pass = T.assertDispatch(T.surveyed(f, { final: CASES[verdict][0], gate: "no" }), f, verdict, CASES[verdict][1]);
    return { f, pass };
  }
  function bulk() {
    const f = T.fixture({ req: { skip_survey: true, parent: 9, manifest: T.file(MANIFEST) } });
    const kept = path.join(T.plansDir, `${f.sid}-bulk-dispatch-9.tsv`);
    T.stage(f, { final: { verdict: "bulk-sub-of", target: 9 }, gate: "G1" });
    H.assertAction(T.reviewed(T.start(f), f), "judge");
    const flags = { "--parent": "9", "--manifest": (p) => assert.strictEqual(H.norm(p), H.norm(kept)) };
    T.assertDispatch(T.at(f, "decide", "agree", "fine"), f, "bulk-sub-of", flags, { bulk: true });
    assert.strictEqual(fs.readFileSync(kept, "utf8"), MANIFEST);
    return { f, kept };
  }
  const done = (f, exit, out) => T.at(f, "dispatch", String(exit), out);
  // assertRecords(r, f, verdict, out): the notes record, which may fail; returns its arguments.
  function assertRecords(r, verdict, out) {
    H.assertAction(r, "run");
    T.assertNoFiling(r);
    assert.ok(r.cmds.every((c) => c.kind === "RUN_CONTINUE"), "nothing after the filing may stop the run");
    const cmd = T.named(r).find((c) => c.tool === "run-phase5-record.sh");
    assert.ok(cmd, r.show);
    assert.deepStrictEqual(cmd.args.slice(0, 2), [verdict, "auto"]);
    assert.strictEqual(cmd.args[2], flat(TITLE));
    assert.strictEqual(fs.readFileSync(T.opt(cmd.args, "--input-file"), "utf8"), out);
    assert.deepStrictEqual(T.all(cmd.args, "--finding-key"), KEYS);
    return cmd.args;
  }

  function dispatched() {
    for (const verdict of Object.keys(CASES)) {
      test(`IC-k: ${verdict} files with its own flags, then records and notifies without stopping`, () => {
        const { f } = filed(verdict);
        const out = CASES[verdict][2];
        const r = done(f, 0, out);
        const args = assertRecords(r, verdict, out);
        assert.deepStrictEqual([args[3], args.includes("--remove-manifest")], ["", false]);
        assert.strictEqual(T.tools(r).includes("RUN_CONTINUE pm-notify"), ["reopen", "make-parent"].includes(verdict), r.show);
      });
    }
    test("IC-k: labels, assignee, milestone and the model sentence reach the issue creator", () => {
      const sentence = "You are powered by the model named X. The exact model ID is x-1.";
      const { pass } = filed("none", { labels: ["severity:high", "area:it's"], assignee: "octo", milestone: "v1 rc", reporter_model_text: sentence });
      assert.deepStrictEqual([T.all(pass, "--label"), T.opt(pass, "--assignee"), T.opt(pass, "--milestone"), T.opt(pass, "--reporter-model-text")],
        [["severity:high", "area:it's"], "octo", "v1 rc", sentence]);
    });
    test("IC-k: a title over two lines is filed as one line", () => {
      filed("none", { title: `${TITLE}\r\nsecond` });
    });
    test("IC-k: the bulk manifest is removed only after exit 0", () => {
      for (const [exit, out, removes] of [[0, url(1) + url(2), true], [1, url(1), false]]) {
        const { f, kept } = bulk();
        const r = done(f, exit, out);
        const args = assertRecords(r, "bulk-sub-of", out);
        assert.deepStrictEqual([H.norm(args[3]), args.includes("--remove-manifest")], [H.norm(kept), removes]);
        assert.strictEqual(T.tools(r).includes("RUN_CONTINUE pm-notify"), removes);
        assert.ok(fs.existsSync(kept));
      }
    });
    test("IC-k: a filing that created nothing stops, keeps the manifest and tells exit 1 from exit 2", () => {
      const single = [1, 2].map((exit) => {
        const { f } = filed("sub-of");
        const r = done(f, exit, "");
        T.assertStopped(r, f);
        return r.out;
      });
      assert.notStrictEqual(single[0], single[1]);
      const b = bulk();
      T.assertStopped(done(b.f, 1, ""));
      assert.ok(fs.existsSync(b.kept));
    });
  }

  // Exit 1 with a child that exists but is not attached: only the dispatcher's stderr names it.
  function unattached() {
    test("IC-k: a child filed but not attached to its parent is handed on, so nobody files it twice", () => {
      const { f } = filed("sub-of");
      const r = done(f, 1, `Error: failed to attach #70 as sub-issue of #9\nThe issue was created: ${url(70)}`);
      T.assertStopped(r, f);
      assert.ok(r.out.includes(url(70).trim()), r.show);
    });
  }

  function reopened() {
    const DISPUTED = { ...REOPEN, verdict: "none", target: null, review: { ...REOPEN, status: "disputed", reason: "it's \"the same\"\n$(x) <!-- y -->" } };
    test("IC-n: the note comes only with a reopen the user took from the reviewer", () => {
      const f = T.fixture();
      T.surveyed(f, { final: DISPUTED, gate: "G2" });
      const final = T.opt(T.review.calls()[0], "--out");
      const note = spawnSync(process.execPath, [path.join(H.ROOT, "bin/github-issues/lib/validate-review-verdict.js"), "--format-note", "--from", final], { encoding: "utf8" }).stdout.trim();
      assert.ok(note.includes("the same"));
      T.assertDispatch(T.at(f, "decide", "reviewer"), f, "reopen", { "--target": "12", "--merged-finding-file": finding, "--note": note });
    });
    test("IC-n: keeping the survey's reopen in a dispute adds no note", () => {
      const f = T.fixture();
      T.surveyed(f, { final: { ...REOPEN, review: { status: "disputed", verdict: "none", target: null } }, gate: "G1,G2" });
      T.assertDispatch(T.at(f, "decide", "approved"), f, "reopen", CASES.reopen[1]);
    });
    test("IC-n: exit 3 hands on the reopened issue and the failed comment, and the notes stay unmarked", () => {
      const { f } = filed("reopen");
      const r = done(f, 3, `merge_comment: failed\nreopened: ${url(12)}`);
      T.assertStopped(r, f);
      for (const part of ["merge_comment: failed", url(12).trim()]) assert.ok(r.out.includes(part), `${part}\n${r.show}`);
    });
    for (const [label, labels, decision] of [["with", ["type:task", "intent:clarified"], "A"], ["without", ["type:task"], "B"]]) {
      test(`IC-n: a reopened issue ${label} intent:clarified continues on path ${decision}`, () => {
        const { f } = filed("reopen");
        T.gh.setSpec({ rules: [{ match: "^issue view 12\\b", stdout: { labels: labels.map((name) => ({ name })) } }], fallback: { exit: 1 } });
        const r = done(f, 0, url(12));
        assertRecords(r, "reopen", url(12));
        assert.strictEqual(r.kv.PATH_DECISION, decision, r.show);
      });
    }
    test("IC-n: labels that cannot be read leave the path open and still record", () => {
      const { f } = filed("reopen");
      T.gh.setSpec({ fallback: { stderr: "fixture gh failure", exit: 1 } });
      const r = done(f, 0, url(12));
      assertRecords(r, "reopen", url(12));
      assert.ok(!["A", "B"].includes(r.kv.PATH_DECISION), r.show);
    });
  }

  function recorded() {
    test("IC-o: an unsettled finding key is shown as printed, and the run ends normally", () => {
      const line = `finding-key unsettled: keys=${KEYS.join(",")} issue=#70 reason=not-found settle: node "x/it's.js" annotate "y" key=1 70`;
      for (const [text, shown] of [[`warning: append failed\n${line}\n`, true], ["", false]]) {
        const { f } = filed("none");
        done(f, 0, url(70));
        const r = T.at(f, "record", undefined, text);
        H.assertHalt(r, "stop");
        assert.strictEqual(r.lines.includes(line), shown, r.show);
      }
    });
  }

  function common() {
    const sid = "sid-usage";
    const REVIEW_POINTS = ["review-pm", "review-pick", "review-sent", "review-reply", "review-agent", "unreviewed"];
    test("IC-common: argument errors exit 2", () => {
      const good = ["--at", "survey", "--result", "failed", "--session", sid];
      T.fixture();
      const bogus = ["start", "body", "route", "survey", "review", "gate", "decide", "dispatch", ...REVIEW_POINTS].map((p) => ["--at", p, "--result", "bogus", "--session", sid]);
      H.assertUsage(T.run, good, bogus.concat(["survey", "decide", "dispatch", ...REVIEW_POINTS].map((p) => ["--at", p, "--session", sid]), ["-1", "", "1x"].map((x) => ["--at", "dispatch", "--result", x, "--session", sid])));
    });
    test("IC-common: a request that cannot be read is blocked", () => {
      const f = T.fixture();
      for (const input of ["{\"title\": ", "[]", JSON.stringify({ body: BODY }), { path: path.join(T.tmp, "none.json") }]) {
        H.assertHalt(T.at(f, "start", undefined, input), "blocked");
      }
    });
    // Every answer that could move the run on, given out of turn.
    const ANSWERS = [["start", "skip-this-time"], ["body", "bypass"], ["route", "answered"], ["survey", "no_candidates"], ["review", "revised", BODY],
      ["gate", "answered"], ["decide", "agree", "fine"], ["decide", "approved"], ["decide", "reviewer"], ["dispatch", "0", url(70)],
      ["review-pm", "failed"], ["review-pick", "answered", "Board PM"], ["review-sent", "ok"], ["review-reply", "timeout"], ["review-agent", "done"], ["unreviewed", "approved"]];
    test("IC-common: without a state every answer from the gate on is blocked", () => {
      const f = T.fixture();
      for (const a of ANSWERS.slice(5)) H.assertHalt(T.at(f, ...a), "blocked");
    });
    test("IC-common: a broken state is blocked, never read as an empty one", () => {
      const f = T.fixture();
      T.surveyed(f, { gate: "G0" });
      T.breakControl(f.sid);
      for (const a of ANSWERS.slice(5)) H.assertHalt(T.at(f, ...a), "blocked");
    });
    test("IC-common: an answer to a question that is not open is blocked", () => {
      const f = T.fixture();
      T.start(f);
      for (const a of ANSWERS.filter((x) => x[0] !== "survey")) H.assertHalt(T.at(f, ...a), "blocked");
    });
    test("IC-common: a second filing with the same answer is not offered", () => {
      const f = T.fixture();
      T.surveyed(f, { gate: "G0" });
      T.stage(f, { gate: "no" });
      T.assertDispatch(T.at(f, "decide", "approved"), f, "none");
      T.assertHeld(T.at(f, "decide", "approved"));
      done(f, 0, url(70));
      T.assertHeld(T.at(f, "dispatch", "0", url(70)));
    });
    test("IC-common: the workflow state is left as it was", () => {
      const f = T.fixture();
      const before = T.workflowSteps(f.sid);
      T.assertDispatch(T.surveyed(f), f, "none");
      done(f, 0, url(70));
      assert.strictEqual(T.workflowSteps(f.sid), before);
    });
  }

  return { dispatched, unattached, reopened, recorded, common };
};
