"use strict";
// Fixtures of the workflow-init driver test, and checks of the text the model writes into a file (#3331).
// No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../feature-3331-drivers/harness");
const { parseClosesIssues } = require(path.join(H.ROOT, "hooks", "lib", "parse-closes-issues"));
const CKPT = require(path.join(H.ROOT, "bin", "workflow", "lib", "workflow-init", "checkpoint"));

const RENDER = "bin/workflow/render-issue-comments";

function makeMaterial(W, run) {
  const issue = (n, title) => ({ number: n, title, state: "OPEN", body: `fixture body ${n}`, labels: [], comments: [] });
  // done(route, issues, over) -> {sid, ckpt, lines}: a session whose existing driver ended on that route.
  function done(route, issues = [], over = {}) {
    const sid = W.session("workflow_init");
    const ckpt = CKPT.checkpointPath(sid);
    const state = Object.assign(CKPT.makeInitialState(), {
      issues, path_decision: route, issue_json_cache: Object.fromEntries(issues.map((n) => [n, issue(n, `Title ${n}`)])),
    }, over);
    CKPT.writeCheckpoint(ckpt, sid, "write-context", null, state);
    return { sid, ckpt, lines: ["ACTION=done", `CHECKPOINT=${ckpt}`, `PATH_DECISION=${route}`] };
  }
  // named(r) -> [{kind, tool, args}] of the printed commands; an echo stays one raw string.
  function named(r) {
    const argvs = W.argvOf(r.runs, run.root);
    return r.cmds.map((c, i) => {
      if (argvs[i][0] === "echo") return { kind: c.kind, tool: "echo", args: c.command };
      const s = argvs[i].findIndex((a) => H.norm(a).startsWith(`${H.norm(run.root)}/`));
      assert.ok(s > 0, `no script of this repository in: ${c.command}`);
      return { kind: c.kind, tool: H.norm(argvs[i][s]).slice(H.norm(run.root).length + 1), args: argvs[i].slice(s + 1) };
    });
  }
  const texts = (r) => r.lines.filter((l) => !/^RUN(_CONTINUE)?=/.test(l));

  // The printed lines go through the parser that later reads the intent file.
  function assertIssues(r, numbers, entries) {
    const file = path.join(W.tmp, "printed-intent.md");
    fs.writeFileSync(file, r.out);
    assert.deepStrictEqual(parseClosesIssues(file), numbers.map((number) => ({ number })), r.show);
    const from = r.lines.indexOf("## Issues") + 1;
    const next = r.lines.findIndex((l, i) => i >= from && l.startsWith("## "));
    const section = r.lines.slice(from, next < 0 ? undefined : next).filter((l) => l.startsWith("- "));
    if (entries) assert.deepStrictEqual(section, entries, r.show);
    else assert.strictEqual(section.length, numbers.length, r.show);
  }
  function assertPrefill(r, n) {
    const lines = texts(r);
    const title = lines.indexOf(`# Issue #${n}: Title ${n}`);
    assert.ok(title >= 0, `no title line\n${r.show}`);
    assert.ok(lines.slice(title + 1).some((l) => l.includes(`fixture body ${n}`)), `no body after the title\n${r.show}`);
  }
  // rendered(r, n) -> the result of the printed comments command of issue n, which may fail.
  function rendered(r, n) {
    const cmds = r.cmds.filter((c) => c.command.includes(RENDER) && c.command.endsWith(`--issue ${n}`));
    assert.deepStrictEqual(cmds.map((c) => c.kind), ["RUN_CONTINUE"], r.show);
    return W.runPrinted(cmds[0].command);
  }
  // assertThenOutline(r, ...words): one step holds all the words, and make-outline-plan comes with or after it.
  function assertThenOutline(r, ...words) {
    const at = r.steps.findIndex((s) => words.every((w) => s.includes(w)));
    assert.ok(at >= 0, `no step with ${words.join(", ")}\n${r.show}`);
    assert.ok(r.kv.NEXT_SKILL === "make-outline-plan" || r.steps.slice(at).some((s) => s.includes("make-outline-plan")), r.show);
  }
  return { issue, done, named, texts, assertIssues, assertPrefill, rendered, assertThenOutline };
}

module.exports = { makeMaterial, RENDER };
