"use strict";
// Fixtures of the issue-create driver test (#3331): the scripts the driver runs are stubs in an overlay of
// the checkout, everything else (state layer, dialog CLI, note formatter, artifact writer) is real. No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../feature-3331-drivers/harness");
const { reviewStubs, reviewerPrompt } = require("./review-stubs");

const REPO = "example/app";
const TITLE = "it's a \"quoted\" $(title) $HOME `x`";
const QUOTE = "the user said: \"keep it, it's $HOME\"";
const BODY = "## Background\n\nThe cache isn't cleared.\nSecond line.\n\n## Changes\n\n- Clear `it`\n- Log $(it)\n";
const KEYS = ["0a1b2c3d", "4e5f6071"];
const DIALOG = "filing-approval-dialog";
const READ_ONLY_GH = /^(repo view|issue view|issue list|label list|project (view|list|field-list)|auth status|api (?!.*(-X|--method|-f|-F|--field|--input)\b))/;
const flat = (s) => String(s).replace(/\s+/g, " ").trim();

// makeIcWorld({realReview, peers}): realReview runs the real bin/github-issues/issue-review; peers adds the
// peer CLI stubs, for a test that lets a PM answer. Without peers no PM is ever found.
function makeIcWorld(options = {}) {
  const W = H.makeWorld();
  const dirOf = (name) => path.join(W.tmp, "scripts", name);
  // probe(name, lines): a W.script stub that first runs `lines`; $d is its own directory. It answers with
  // bash builtins alone: a process start is most of this file's run time on Windows.
  const ANSWER = ["for s in stdout stderr exit; do IFS= read -r -d '' \"$s\" < \"$d/$s\"; done", "printf '%s' \"$stdout\"", "printf '%s' \"$stderr\" >&2", "exit \"$exit\"", ""].join("\n");
  function probe(name, lines = "") {
    const s = W.script(name);
    const cut = s.text.indexOf("cat \"$d/stdout\"");
    assert.ok(cut > 0, "the harness stub changed shape");
    s.text = `${s.text.slice(0, cut)}${lines}\n${ANSWER}`;
    s.file = (f) => path.join(dirOf(name), f);
    return s;
  }
  const preflight = probe("preflight");
  const stubs = reviewStubs(W.tmp);
  const { review, pm, peer } = stubs;
  const reviewFiles = { ...stubs.files };
  if (options.realReview) delete reviewFiles["bin/github-issues/issue-review"];
  const gate = probe("gate", "printf '%s' \"$CLAUDE_CODE_SESSION_ID\" > \"$d/sid\"");
  const record = probe("record");
  const dispatch = probe("dispatch", "printf '%s' \"${ISSUE_CREATE_SKIP_SCHEMA-}\" > \"$d/skip\"");
  const run0 = W.driver("skills/issue-create/scripts/issue-create-driver.js", { stubs: {
    "bin/github-issues/issue-create-preflight.sh": preflight.text,
    ...reviewFiles,
    ...(options.peers ? stubs.peerFiles : {}),
    "bin/github-issues/issue-create-dispatch.sh": dispatch.text,
    "skills/issue-create/scripts/eval-confirm-gate.sh": gate.text,
    "skills/issue-create/scripts/record-confirm-decision.sh": record.text,
  } });
  // Every call: nothing is filed and nothing is written through gh by the driver itself.
  function run(args, o) {
    W.gh.resetCalls();
    const r = run0(args, o);
    stubs.assertNoCodex();
    assert.deepStrictEqual(dispatch.calls(), [], "the driver ran the dispatcher itself");
    for (const c of W.gh.calls()) {
      const line = (Array.isArray(c) ? c : c.args).join(" ");
      assert.match(line, READ_ONLY_GH, "the driver wrote through gh");
    }
    return r;
  }
  let n = 0;
  const file = (text) => {
    const f = path.join(W.tmp, `it's input ${++n}.txt`);
    fs.writeFileSync(f, text);
    return f;
  };

  // repoOf(remote) -> one shared repo per origin (null: no origin); the driver only reads it.
  const repos = {};
  function repoOf(remote) {
    if (!repos[remote]) {
      repos[remote] = W.repo("it's a repo");
      if (remote) W.git(repos[remote], "remote", "add", "origin", remote);
    }
    return repos[remote];
  }
  // fixture({intent, remote, req}) -> a session with a target repo and a filing request. The board exists,
  // the review upholds verdict none and the gate wants no confirmation until a case says otherwise.
  function fixture(o = {}) {
    const sid = W.session("workflow_init");
    const cwd = repoOf(o.remote === undefined ? "https://github.com/example/app.git" : o.remote);
    if (o.intent !== undefined) fs.writeFileSync(path.join(W.plansDir, `${sid}-intent.md`), o.intent);
    W.gh.setSpec({ rules: [{ match: "^repo view", stdout: `${REPO}\n` }], fallback: { stderr: "fixture gh failure", exit: 1 } });
    const f = { sid, cwd, req: Object.assign({ title: TITLE, body: BODY, repo: REPO, finding_keys: KEYS }, o.req) };
    preflight.set({});
    record.set({});
    pm.found([]);
    peer.found();
    stage(f, { final: {}, gate: "no" });
    return f;
  }
  // at(f, point, result, input): one driver call; input is a text written to a file, or {path}.
  function at(f, point, result, input) {
    const args = ["--at", point, "--session", f.sid];
    if (result !== undefined) args.push("--result", result);
    if (input !== undefined) args.push("--input", input && input.path ? input.path : file(input));
    return run(args, { cwd: f.cwd });
  }
  const start = (f) => at(f, "start", undefined, JSON.stringify(f.req));

  const surveyPath = (f) => path.join(W.plansDir, `${f.sid}-issue-create-survey.json`);
  const base = { target: null, children: [], related: [] };
  function survey(f, o = {}) {
    const a = Object.assign({ schema_version: 3, target_repo: REPO, verdict: "none", same_fix: false, reason: "fixture", relations_mode: "batched", relation_errors: [],
      proposal: { title: flat(f.req.title), background: "b", changes: "c", body: f.req.body }, candidates: [] }, base, o);
    fs.writeFileSync(surveyPath(f), JSON.stringify(a));
    return { path: surveyPath(f) };
  }
  function finalOf(f, { review: rv, ...top }) {
    const v = Object.assign({ verdict: "none" }, base, top);
    return Object.assign({ schema_version: 3, target_repo: REPO, reason: "fixture", survey: { verdict: v.verdict } }, v, {
      review: Object.assign({ status: "upheld", worth_filing: true, reason: "agreed", verdict: v.verdict, target: v.target, children: v.children, related: v.related, artifact_path: H.fwd(surveyPath(f)) }, rv),
    });
  }
  // stage(f, {final, pmFinal, gate}): what the next review writes (null: nothing), pmFinal when a PM answered
  // it, and what the next gate prints; forgets the earlier reviews.
  // gate: "no" | "<reasons>" | {out, exit}; extra info lines follow a "+" ("G1+text: unjudged").
  function stage(f, o) {
    if (o.final !== undefined) {
      review.reset();
      review.stage(o.final && finalOf(f, o.final));
      if (o.pmFinal) review.stage(finalOf(f, o.pmFinal), "pm");
    }
    if (typeof o.gate === "object") return gate.set({ stdout: o.gate.out, exit: o.gate.exit });
    const [reasons, ...extra] = String(o.gate).split("+");
    const no = reasons === "no";
    return gate.set({ stdout: [`confirm: ${no ? "no" : "yes"}`, `reasons: ${no ? "" : reasons}`, "worth_filing: true", ...extra, ""].join("\n") });
  }
  const exchangeFiles = (f) => fs.readdirSync(W.plansDir).filter((n) => n.startsWith(`${f.sid}-issue-review-`));
  // askedAgent(r, model): r launches the Anthropic reviewer and nothing else -> its prompt.
  function askedAgent(r, model = "opus") {
    H.assertAction(r, "launch-worker");
    const prompt = reviewerPrompt(r);
    assert.ok(prompt, `the review must come before anything else: ${r.show}`);
    assert.strictEqual(r.kv.MODEL, model, r.show);
    assertNoFiling(r);
    assert.ok(fs.existsSync(prompt.material_path), "the reviewer has material to read");
    return prompt;
  }
  // reviewed(r, f, reply): the reviewer r launches answers -> what the driver says next.
  function reviewed(r, f, reply = "{}") {
    fs.writeFileSync(askedAgent(r).reply_path, reply);
    const next = at(f, "review-agent", "done");
    assert.deepStrictEqual(exchangeFiles(f), [], "the material or the reply outlived the review");
    return next;
  }
  // surveyed(f, staged): the answer to a finished survey, after the review and the gate.
  function surveyed(f, staged) {
    const first = start(f);
    H.assertAction(first, "launch-worker");
    if (staged) stage(f, staged);
    return reviewed(at(f, "survey", "complete", survey(f)), f);
  }

  // named(r) -> printed commands as {kind, tool, args}; tool is the script name, after any env / node / bash.
  const seen = new WeakMap();
  function named(r) {
    if (r.cmds.length === 0) return [];
    if (!seen.has(r)) {
      const argvs = W.argvOf(r.runs, run0.root);
      seen.set(r, r.cmds.map((c, i) => {
        const a = argvs[i];
        let k = 0;
        while (["env", "node", "bash"].includes(a[k]) || /^[A-Z_]+=/.test(a[k])) k++;
        return { kind: c.kind, tool: path.basename(a[k]), args: a.slice(k + 1), command: c.command };
      }));
    }
    return seen.get(r);
  }
  const tools = (r) => named(r).map((c) => `${c.kind} ${c.tool}`);
  const opt = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const all = (args, name) => args.filter((_, i) => args[i - 1] === name);

  // assertNoFiling(r): no printed command can file, reopen or comment.
  function assertNoFiling(r) {
    for (const c of r.runs) assert.doesNotMatch(c, /issue-create-dispatch\.sh|run-bulk-dispatch\.sh|issue-create\.sh|merge-finding-comment|\bgh\b/, r.show);
  }
  function assertStopped(r, f) {
    H.assertHalt(r, "stop");
    if (f) assert.ok(!fs.existsSync(surveyPath(f)), "the survey artifact outlived the stop");
  }
  // assertHeld(r): the driver neither files nor goes on, whichever of the two halts it chose.
  function assertHeld(r) {
    H.assertHalt(r, r.kv.ACTION === "blocked" ? "blocked" : "stop");
  }
  // assertDialog(r, f, source, sub, want): ask_user whose one command prints the real AskUserQuestion payload;
  // the command itself runs once per kind of question.
  const shownKinds = new Set();
  function assertDialog(r, f, source, sub, want = {}) {
    H.assertAction(r, "ask_user");
    assert.strictEqual(r.kv.ASK_ID, source, r.show);
    assertNoFiling(r);
    const cmds = named(r);
    assert.deepStrictEqual(cmds.map((c) => [c.kind, c.tool, c.args[0]]), [["RUN", DIALOG, sub]], r.show);
    const args = cmds[0].args;
    assert.deepStrictEqual(all(args, "--finding-key"), f.req.finding_keys || [], "every key received");
    assert.strictEqual(args.includes("--text-unjudged"), Boolean(want.unjudged), r.show);
    for (const [k, v] of Object.entries(want.flags || {})) assert.strictEqual(opt(args, k), v, `${k}: ${r.show}`);
    assert.ok(fs.existsSync(opt(args, "--claim")), "the claim must outlive the question");
    const kind = [sub, opt(args, "--reasons"), want.unjudged].join(" ");
    if (shownKinds.has(kind)) return;
    shownKinds.add(kind);
    const shown = W.runPrinted(cmds[0].command, { root: run0.root, cwd: f.cwd, env: { CLAUDE_CODE_SESSION_ID: f.sid } });
    assert.strictEqual(shown.code, 0, shown.show);
    assert.strictEqual(JSON.parse(shown.out).metadata.source, source);
  }
  // skipSchemaSeen(r, f): runs the printed filing against the dispatcher stub -> the ISSUE_CREATE_SKIP_SCHEMA it got.
  function skipSchemaSeen(r, f) {
    const filing = named(r).find((c) => c.tool === "issue-create-dispatch.sh");
    const ran = W.runPrinted(filing.command, { root: run0.root, cwd: f.cwd, env: { CLAUDE_CODE_SESSION_ID: f.sid, ISSUE_CREATE_SKIP_SCHEMA: "" } });
    assert.deepStrictEqual([ran.code, dispatch.calls().length], [0, 1], ran.show);
    dispatch.set({});
    return fs.readFileSync(dispatch.file("skip"), "utf8");
  }
  const FINAL_LIST = "notes-promotion.final-list";
  const CONFIRM = "issue-create.confirm-gate";
  const assertConfirm = (r, f, reasons, unjudged) => assertDialog(r, f, CONFIRM, "confirm-gate", { unjudged, flags: { "--reasons": reasons } });

  // assertDispatch(r, f, verdict, flags, o): one RUN of the dispatcher, last, with the reviewed final and the body file.
  function assertDispatch(r, f, verdict, flags = {}, o = {}) {
    H.assertAction(r, "run");
    const cmds = named(r);
    const filing = cmds.filter((c) => c.tool === "issue-create-dispatch.sh");
    assert.deepStrictEqual(filing.map((c) => c.kind), ["RUN"], r.show);
    assert.strictEqual(cmds[cmds.length - 1], filing[0], "nothing follows the filing in the same answer");
    const { args, command } = filing[0];
    const cut = args.indexOf("--");
    const [own, pass] = [args.slice(0, cut), args.slice(cut + 1)];
    const final = opt(own, "--final-artifact");
    assert.ok(path.isAbsolute(final) && H.norm(final).startsWith(H.norm(W.plansDir)), `final artifact: ${final}`);
    assert.doesNotMatch(command.split("--final-artifact")[1].split(" --")[0], /[$`~]/, "the hook wants a literal path");
    const got = {};
    for (let i = 0; i < own.length; i += 2) got[own[i]] = own[i + 1];
    const extra = Object.keys(got).filter((k) => !["--verdict", "--final-artifact"].includes(k));
    assert.strictEqual(got["--verdict"], verdict, r.show);
    assert.deepStrictEqual(extra.sort(), Object.keys(flags).sort(), r.show);
    for (const [k, v] of Object.entries(flags)) {
      if (typeof v === "function") v(got[k]);
      else assert.strictEqual(got[k], v, k);
    }
    assert.ok(!fs.existsSync(surveyPath(f)), "the survey artifact outlived phase 3");
    if (o.bulk) return pass;
    assert.strictEqual(opt(pass, "--title"), flat(f.req.title));
    assert.ok(!pass.includes("--body"), "the body goes by file");
    assert.strictEqual(fs.readFileSync(opt(pass, "--body-file"), "utf8"), o.body || f.req.body);
    return pass;
  }

  return Object.assign({}, W, { root: run0.root, run, file, fixture, at, start, survey, surveyPath, stage, exchangeFiles, askedAgent, reviewed, surveyed, named, tools, opt, all, preflight, review, pm, peer, gate, record,
    assertNoFiling, assertStopped, assertHeld, assertDialog, assertConfirm, assertDispatch, skipSchemaSeen, FINAL_LIST, CONFIRM });
}

module.exports = { makeIcWorld, REPO, TITLE, BODY, QUOTE, KEYS, flat };
