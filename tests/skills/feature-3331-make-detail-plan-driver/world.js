"use strict";
// Fixtures of tests/skills/feature-3331-make-detail-plan-driver.js (#3331). No case markers.
// One tree with stubs for the assembly, the coverage check and the review wrapper; every other CLI is real.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../feature-3331-drivers/harness");
const { modelForLevel } = require(path.join(H.ROOT, "hooks", "lib", "role-model"));

const SCRIPTS = "skills/make-detail-plan/scripts";
const NEXT = "bin/codex-review-loop-next-action";
const COPY = "bin/check-upstream-copy";
const COMPLETION = /--advance|WORKFLOW_BRANCHING_COMPLETE|MARK_STEP_detail_complete/;
const LIGHT = { sd_single_approach: true, sd_no_open_decision: false };
const GATE_TOOLS = ["bin/check-glossary-drift", "bin/workflow/next-step"];
// The alias every session of started() was launched with.
const MODEL = modelForLevel("low");
// planBody(...lines): a detail plan of the light and of the full form, followed by `lines`.
const planBody = (...lines) => ["# Detail", "", "## Open decisions", "", "Fixture decision.", "", "## Steps", "", "Fixture step.", "", ...lines];

function make() {
  const W = H.makeWorld();
  const assembly = W.script("assembly");
  const coverage = W.script("coverage");
  const wrapper = W.script("wrapper");
  // The real CLI plus the lines of F3331_EXTRA, as a later version might print them.
  const next = `${fs.readFileSync(path.join(H.ROOT, NEXT), "utf8")}\nif (process.env.F3331_EXTRA) process.stdout.write(process.env.F3331_EXTRA + "\\n");\n`;
  // The real check, which first appends the lines of its --accept file (null without one) to copyLog.
  const copyLog = path.join(W.tmp, "copy-checks.jsonl");
  const copyCheck = fs.readFileSync(path.join(H.ROOT, COPY), "utf8").replace('"use strict";', () => `"use strict";
{ const fs = require("fs"); const i = process.argv.indexOf("--accept");
  fs.appendFileSync(${JSON.stringify(copyLog)}, JSON.stringify(i < 0 ? null : fs.readFileSync(process.argv[i + 1], "utf8").split(/\\r?\\n/).filter(Boolean)) + "\\n"); }`);
  // The wrapper stub also keeps the two variables the real one refuses to run without.
  const envLog = path.join(W.tmp, "wrapper-env");
  const wrapperText = wrapper.text.replace("exit ", () => `printf '%s\\n' "\${SESSION_ID:?}" "\${PLANS_DIR:?}" > "${H.fwd(envLog)}"\nexit `);
  const run = W.driver(`${SCRIPTS}/make-detail-plan-driver.js`, { stubs: {
    "skills/_shared/assemble-mandatory.sh": assembly.text, "bin/check-issues-class-coverage": coverage.text,
    [`${SCRIPTS}/run-codex-review-loop.sh`]: wrapperText, [NEXT]: next, [COPY]: copyCheck,
  } });
  const WS = require(path.join(H.ROOT, "hooks", "workflow-state"));
  const APPROVAL = require(path.join(H.ROOT, "hooks", "workflow-state", "completion-approval"));

  const plan = (sid, leaf) => path.join(W.plansDir, `${sid}-${leaf}.md`);
  // at(sid, point, {result, lines, input}, o): one driver call; lines become an --input file. The result keeps its sid.
  function at(sid, point, a = {}, o) {
    const args = ["--at", point, "--session", sid];
    let input = a.input;
    if (a.result !== undefined) args.push("--result", a.result);
    if (a.lines) {
      input = path.join(W.tmp, "it's an input.txt");
      fs.writeFileSync(input, `${a.lines.join("\n")}\n`);
    }
    if (input) args.push("--input", input);
    return Object.assign(run(args, o), { sid });
  }
  // writePlan: the planner (or the main conversation) writes DETAIL_MD. reply: only the planner's reply, the file
  // is left alone. draft: both, as the planner does it.
  const writePlan = (sid, ...lines) => fs.writeFileSync(plan(sid, "detail"), `${(lines.length ? lines : planBody()).join("\n")}\n`);
  const reply = (sid, ...lines) => at(sid, "draft", { lines });
  function draft(sid, ...lines) {
    writePlan(sid, ...lines);
    return reply(sid, "Fixture: the plan is written.");
  }
  const research = (sid, question) => reply(sid,"NEEDS_RESEARCH", "skill: deep-research", `question: ${question}`, "reason: fixture reason");
  const exit = (sid, rc, a, o) => at(sid, "exit", { result: String(rc), ...a }, o);
  const gate = (sid, ...lines) => at(sid, "gate", { lines });
  const mentions = (r, p) => H.fwd(r.out).includes(H.fwd(p));

  // started() -> a session whose planner was launched; reviewed(): the review was printed;
  // gated(): the assembly passed and the gate is next.
  function started(form) {
    const sid = W.session("detail");
    if (form) WS.recordSkipJudgment(sid, "detail", form, "jev");
    WS.recordComplexityEvaluation(sid, []);
    H.assertAction(at(sid, "start"), "launch-planner");
    return sid;
  }
  function reviewed(form) {
    const sid = started(form);
    H.assertAction(draft(sid), "run");
    return sid;
  }
  function gated() {
    const sid = reviewed();
    H.assertAction(exit(sid, 0), "run");
    return sid;
  }
  // redo(sid): the planner answered a re-prompt; goes through another review when the driver asks for one.
  function redo(sid) {
    const r = draft(sid);
    H.assertAction(r, "run");
    return tools(r)[0] === `${SCRIPTS}/run-codex-review-loop.sh` ? exit(sid, 0) : r;
  }
  function approve(sid) {
    APPROVAL.recordPlanApproval(sid, "detail", { source: "confirm-sentinel", artifactSha: APPROVAL.computeArtifactSha(sid, "detail"), artifactHashStatus: "recorded", reason: "fixture" });
  }

  // named(r) -> [{tool, args}] of the printed commands; an echo keeps its raw command. A failure of any
  // command of this driver ends the list, so none is RUN_CONTINUE.
  function named(r) {
    assert.ok(r.cmds.every((c) => c.kind === "RUN"), r.show);
    const argvs = W.argvOf(r.runs, run.root);
    return r.cmds.map((c, i) => {
      if (argvs[i][0] === "echo") return { tool: "echo", args: c.command };
      const s = argvs[i].findIndex((a) => H.norm(a).startsWith(`${H.norm(run.root)}/`));
      assert.ok(s > 0, `no script of this repository in: ${c.command}`);
      return { tool: H.norm(argvs[i][s]).slice(H.norm(run.root).length + 1), args: argvs[i].slice(s + 1) };
    });
  }
  const tools = (r) => named(r).map((c) => c.tool);
  const noCompletion = (r) => assert.ok(!COMPLETION.test(r.out), r.show);
  const assertReview = (r) => {
    H.assertAction(r, "run");
    assert.deepStrictEqual(tools(r), [`${SCRIPTS}/run-codex-review-loop.sh`], r.show);
  };
  // assertWrapperEnv(r, sid): the printed command, run in bash, gives the wrapper its session and plans dir.
  const assertWrapperEnv = (r, sid) => {
    const ran = W.runPrinted(r.runs[0], { root: run.root, env: { SESSION_ID: null, PLANS_DIR: null, CLAUDE_CODE_SESSION_ID: sid } });
    assert.strictEqual(ran.code, 0, ran.show);
    const [session, plans] = fs.readFileSync(envLog, "utf8").split("\n");
    assert.deepStrictEqual([session, H.norm(plans)], [sid, H.norm(W.plansDir)]);
  };
  // lastAccept() -> the accepted lines of the newest upstream-copy check, or null.
  const lastAccept = () => JSON.parse(fs.readFileSync(copyLog, "utf8").trim().split("\n").pop());
  // assertPlanPath(r): the line that tells a planner launched now which file to write.
  const assertPlanPath = (r) => {
    assert.ok(r.kv.DETAIL_MD, `no DETAIL_MD line\n${r.show}`);
    assert.strictEqual(H.norm(r.kv.DETAIL_MD), H.norm(plan(r.sid, "detail")), r.show);
  };
  // assertReprompt(r): back to the planner with the model of the first launch and the file it writes.
  const assertReprompt = (r) => {
    H.assertAction(r, "reprompt");
    assert.strictEqual(r.kv.MODEL, MODEL, r.show);
    assertPlanPath(r);
    assert.deepStrictEqual(r.cmds, [], r.show);
  };
  const assertRelayed = (r, lines) => lines.forEach((l) => assert.ok(r.lines.includes(l), `not relayed: ${l}\n${r.show}`));
  // assertCompletion(r): the step is completed first, then the branching is recorded.
  const assertCompletion = (r) => {
    H.assertAction(r, "run");
    const cmds = named(r);
    const step = cmds.findIndex((c) => c.tool === "bin/workflow/next-step");
    const branch = cmds.findIndex((c) => c.tool === "echo" && c.args.includes("<<WORKFLOW_BRANCHING_COMPLETE: "));
    assert.ok(step >= 0 && branch > step, r.show);
    for (const a of ["--advance", "--step", "detail", "--complete", "--next"]) assert.ok(cmds[step].args.includes(a), r.show);
  };
  return { W, run, assembly, coverage, wrapper, WS, plan, at, writePlan, reply, draft, research, exit, gate, mentions, started, reviewed, gated, redo, approve,
    named, tools, noCompletion, assertReview, assertWrapperEnv, lastAccept, assertPlanPath, assertReprompt, assertRelayed, assertCompletion };
}

// gateLines(action, reason): the stdout of next-step --gate, with one key this driver does not know.
const gateLines = (action, reason) => [`GATE_ACTION=${action}`, "GATE_CONFIRM_DETAIL=ON", "GATE_AUDIT_RUN_ID=run-1",
  'GATE_AUDIT_SUMMARY="fixture summary"', "GATE_FUTURE=x", 'GATE_HINT="fixture hint: accept with this command"', `REASON="${reason}"`];

module.exports = { make, gateLines, planBody, NEXT, LIGHT, MODEL, GATE_TOOLS };
