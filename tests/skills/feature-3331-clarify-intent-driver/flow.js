"use strict";
// Fixtures and steps of ../feature-3331-clarify-intent-driver.js (#3331): the stubbed tree, the session
// files and the short ways to reach a point. No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../feature-3331-drivers/harness");

const DRIVER = "skills/clarify-intent/scripts/clarify-intent-driver.js";
const PRECHECK = "skills/clarify-intent/scripts/precheck-companions.sh";
const COMPLETION = "skills/clarify-intent/scripts/run-completion.sh";
const GUARD = "bin/github-issues/clarify-guard-loop.sh";
const NEXT_STEP = "bin/workflow/next-step";
const COMPLETE = 'echo "<<WORKFLOW_CLARIFY_INTENT_COMPLETE>>"';
const RUN_ID = "20260101T000000-1-1";
const OWN = "clarify_intent: CONFIRM_INTENT=ON";
const ISSUES_NONE = "(none — pending issue creation or NON_GITHUB)";

const candidate = (number, over = {}) => Object.assign({
  number, title: `Title ${number}`, reason: "same-parent", state: "OPEN", sibling: "sibling", wip: "free", decomp_verdict: "wf-code",
}, over);

function makeFlow(W) {
  const precheck = W.script("precheck");
  const gateFile = path.join(W.tmp, "gate.json");
  const gateStub = ['"use strict";', `const a = JSON.parse(require("fs").readFileSync(${JSON.stringify(gateFile)}, "utf8"));`,
    'if (!process.argv.includes("--gate")) { process.stderr.write("fixture: only --gate is stubbed\\n"); process.exit(90); }',
    "process.stdout.write(a.stdout);", "process.exit(a.exit);", ""].join("\n");
  const setGate = (stdout, exit = 0) => fs.writeFileSync(gateFile, JSON.stringify({ stdout, exit }));
  const setAsk = () => setGate(`GATE_ACTION=ask\nGATE_CONFIRM_INTENT=ON\nGATE_HINT="fixture hint"\nREASON="${OWN}"\n`);
  setAsk();
  const stubbed = W.driver(DRIVER, { stubs: { [PRECHECK]: precheck.text, [NEXT_STEP]: gateStub } });
  const env = (o) => Object.assign({}, o, { env: Object.assign({ CONFIRM_OUTLINE: "on", CONFIRM_INTENT: "on" }, o.env) });
  const run = Object.assign((args, o = {}) => stubbed(args, env(o)), { root: stubbed.root });

  const plan = (sid, leaf) => path.join(W.plansDir, `${sid}-${leaf}.md`);
  const put = (sid, leaf, text) => fs.writeFileSync(plan(sid, leaf), text);
  let seq = 0;
  // at(point, sid, {result, input, via, cwd, env}): one driver call; input is the text of the --input file.
  function at(point, sid, o = {}) {
    const args = ["--at", point, "--session", sid];
    if (o.result) args.push("--result", o.result);
    let file;
    if (o.input !== undefined) {
      file = path.join(W.tmp, `it's input ${++seq}.txt`);
      fs.writeFileSync(file, typeof o.input === "string" ? o.input : JSON.stringify(o.input));
      args.push("--input", file);
    }
    return Object.assign(o.via ? o.via(args, env(o)) : run(args, o), { sid, inputFile: file });
  }

  // begin(text, files, o): a new session with these plan files, started on the request text.
  function begin(text, files = {}, o = {}) {
    const sid = W.session("clarify_intent");
    for (const [leaf, body] of Object.entries(files)) put(sid, leaf, body);
    return at("start", sid, Object.assign({}, o, { result: "ready", input: text }));
  }
  // companions(sid, {exit, status, candidates, runId, ...snapshot}): the precheck answers like this.
  function companions(sid, p = {}, o) {
    const { exit = 0, status = "complete", candidates = [], stderr = "", snapshot = true, ...over } = p;
    precheck.set({ exit, stderr, stdout: `RUN_ID=${RUN_ID}\nSTATUS=${status}\n` });
    const file = path.join(W.controlDir(sid), "companion-precheck.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (snapshot) {
      fs.writeFileSync(file, JSON.stringify(Object.assign({
        schema_version: 2, run_id: RUN_ID, seed: 12, status, notices: [], baseline_verdict: "wf-code", baseline_signals: [], candidates, unreadable: [], unreadable_rest: 0,
      }, over)));
    }
    return at("companions", sid, o);
  }
  // interviewing(text, p, files): a session whose interview is open.
  function interviewing(text = "no reference", p, files) {
    const r = begin(text, files);
    if (r.kv.ACTION !== "run") return r;
    return companions(r.sid, p || { exit: 1 });
  }
  const done = (sid, o = {}) => at("interview", sid, Object.assign({}, o, { result: "done" }));
  // written(entries, files): a session whose intent.md lists these entries.
  function written(entries, files) {
    const r = interviewing(entries.length ? entries.join(" ") : "no reference", undefined, files);
    let w = done(r.sid);
    if (w.kv.ACTION === "ask_user") w = at("write", r.sid, { result: "answered", input: "" });
    H.assertAction(w, "write");
    issues(r.sid, entries);
    return r.sid;
  }
  const issues = (sid, entries) => put(sid, "intent",
    `# Intent\n\n## Issues\n${entries.length ? entries.map((e) => `- ${e}: Title`).join("\n") : ISSUES_NONE}\n\n## Scope\nfixture\n`);
  const token = (sid, text) => at("completion", sid, { result: "token", input: text });

  // named(r) -> [{kind, tool, args}] of the printed commands; an echo stays one raw string.
  function named(r) {
    const argvs = W.argvOf(r.runs, run.root);
    return r.cmds.map((c, i) => {
      if (argvs[i][0] === "echo") return { kind: c.kind, tool: "echo", args: c.command };
      const roots = [run.root, H.ROOT].map((x) => `${H.norm(x)}/`);
      const s = argvs[i].findIndex((a) => roots.some((x) => H.norm(a).startsWith(x)));
      assert.ok(s >= 0, `no script of this repository in: ${c.command}`);
      const root = roots.find((x) => H.norm(argvs[i][s]).startsWith(x));
      return { kind: c.kind, tool: H.norm(argvs[i][s]).slice(root.length), args: argvs[i].slice(s + 1), env: argvs[i].slice(0, s) };
    });
  }
  const tools = (r) => named(r).map((c) => c.tool);
  const mentions = (r, p) => H.fwd(r.out).includes(H.fwd(p));
  // lineAt(r, words, key): the index of the first line of that key holding every word, or -1.
  const lineAt = (r, words, key = /^(STEP|NEXT_SKILL)=/) => r.lines.findIndex((l) => key.test(l) && words.every((w) => H.fwd(l).includes(H.fwd(w))));
  // assertBefore(r, words, script): the model is told so, in a line above the command that runs the script.
  function assertBefore(r, words, script) {
    const [told, runs] = [lineAt(r, words), lineAt(r, [script], /^RUN=/)];
    assert.ok(told >= 0 && told < runs, `${words} before ${script}\n${r.show}`);
  }
  // assertAsking(r, source): ask_user of that source. The interview's own wording is the model's, so only this is read.
  function assertAsking(r, source) {
    H.assertAction(r, "ask_user");
    assert.strictEqual(r.kv.ASK_ID, `clarify-intent.${source}`, r.show);
  }
  // unfinished(r): no completion sentinel and no --advance anywhere in the output.
  function unfinished(r) {
    assert.ok(!/WORKFLOW_CLARIFY_INTENT_COMPLETE|--advance/.test(r.out), r.show);
    return r;
  }
  // questions(r) -> [[option]] per QUESTION= / OPTIONS_DISPLAY= pair, decoded.
  const questions = (r) => r.lines.filter((l) => l.startsWith("OPTIONS_DISPLAY=")).map((l) => decodeURIComponent(l.slice(16)).split("|"));

  const bare = (list) => list.map((a) => a.replace(/^#/, ""));
  // closesAfter(r): the closes_issues the write step gets once the interview is over.
  function closesAfter(r) {
    const w = done(r.sid);
    H.assertAction(w, "write");
    return bare(w.kv.CLOSES_ISSUES.split(",").filter(Boolean));
  }

  return { run, plan, at, begin, companions, interviewing, done, written, token, named, tools, mentions, lineAt, assertBefore,
    assertAsking, unfinished, questions, setGate, setAsk, precheck, bare, closesAfter };
}

module.exports = { makeFlow, candidate, DRIVER, COMPLETION, GUARD, COMPLETE, OWN };
