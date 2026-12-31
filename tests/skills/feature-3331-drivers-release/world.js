"use strict";
// Shared parts of the seven release driver tests (#3331). No case markers; entries require this file.
// Assumed: a driver reads the repository's CLIs as child processes under AGENTS_MAIN_ROOT, so each one
// below is a stub, and every call is logged. A driver that runs a state-changing one fails its case.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../feature-3331-drivers/harness");

const ENGINE = H.fwd(path.join(__dirname, "cli-stub.js"));
const DRIVERS = ["commit-push", "get-release-approval", "merge-to-main", "worktree-end", "session-close", "issue-close-finalize", "issue-close-verified"];
const driverRel = (name) => `skills/${name}/scripts/${name}-driver.js`;

const S = {
  nextStep: "bin/workflow/next-step",
  prState: "bin/workflow/pr-state",
  channel: "bin/workflow/release-channel",
  reproduction: "bin/workflow/reproduction-evidence",
  mergeNotice: "bin/workflow/run-tests-merge-notice",
  route: "bin/session-close-detect-route.js",
  forge: "bin/detect-forge-type",
  prLink: "bin/pr-link",
  pmDestination: "bin/pm-destination",
  pmState: "bin/pm-state",
  pmNotify: "bin/pm-notify",
  sc7: "bin/session-close-render-sc7.js",
  display: "bin/verbatim-display",
  phase1: "bin/github-issues/check-phase1-complete.sh",
  allClosed: "bin/github-issues/parent-all-closed-check.sh",
  nonGithub: "bin/detect-non-github.sh",
  isGithub: "bin/is-github-dotcom-remote",
  probe: "bin/probe-remote-bootstrap.sh",
  unstaged: "bin/check-unstaged-tracked.sh",
  wipOwner: "skills/issue-close-verified/scripts/check-wip-owner.sh",
  preflight: "skills/get-release-approval/scripts/preflight.sh",
  targets: "skills/issue-close-finalize/scripts/from-session-targets.sh",
  finalizePreflight: "skills/issue-close-finalize/scripts/pre-flight.sh",
  dirExpand: "skills/worktree-end/scripts/resolve-dir-expand.js",
};
// CLIs that write state, change a forge or delete: a driver prints them and never runs them.
const WRITERS = [
  S.reproduction, S.mergeNotice, S.pmNotify, S.sc7, "bin/session-close-complete.js", "bin/supervisor-write-alert", "bin/supervisor-report", "bin/review-baseline",
  "bin/codegraph-lifecycle.js", "bin/session-close-build-env.js", "bin/issue-close-write-outcome.js", "bin/render-final-report.js",
  "bin/pm-instructions", "bin/github-issues/wip-state.sh",
  "skills/get-release-approval/scripts/wait-web-merge.sh", "skills/merge-to-main/scripts/bootstrap-complete.sh",
  "skills/merge-to-main/scripts/delete-remote-head.sh", "skills/worktree-end/scripts/capture-env.sh",
  "skills/worktree-end/scripts/abort-branch.sh", "skills/session-close/scripts/close-alert-phase.sh",
  "skills/session-close/scripts/relocate-session-state.sh", "skills/session-close/scripts/migrate-own-session-chain.sh",
];
const isWrite = (c) => WRITERS.includes(c.rel) || (c.rel === S.nextStep && c.argv.includes("--advance"));

const step = (reason, action = "invoke") => `ACTION=${action}\nREASON=${reason}\n`;
const URL7 = "https://github.com/example/widget/pull/7";
// The answers of the plain path; cli() overlays them for one case.
const DEFAULTS = {
  [S.nextStep]: step("user_verification"),
  [S.prState]: "PR_STATE=OPEN\nPR_NUMBER=7\n",
  [S.channel]: "CHANNEL=user-verified-dialog\n",
  [S.route]: "ROUTE=pull_request\n",
  [S.forge]: "github\n",
  [S.prLink]: `pr: ${URL7} (#7 abc1234)\n`,
  [S.pmDestination]: "DESTINATION=none\n",
  [S.pmState]: "{\"pm\":null}\n",
  [S.display]: [{ stdout: "STATUS=none\n", exit: 3 }],
  [S.phase1]: "",
  [S.nonGithub]: "",
  [S.isGithub]: "",
  [S.unstaged]: "",
  [S.wipOwner]: "",
  [S.dirExpand]: "false",
  [S.finalizePreflight]: "OWNER_REPO=example/widget\n",
};

// Commands of the shared procedures (bin/procedure-steps), which handsOff() checks and commands() leaves out.
const SHARED = /^(?:bin\/procedure-steps|bin\/worktree-notes-triage|bin\/supervisor-report|bin\/workflow\/handoff|bin\/handoff)/;

// releaseWorld(...names) -> one object per driver, all in one world: the harness pins its state root and
// plans directory in process.env, so a second world would take over the first.
function releaseWorld(...names) {
  const W = H.makeWorld();
  const specFile = path.join(W.tmp, "cli-spec.json");
  const logFile = path.join(W.tmp, "cli-log.txt");
  const q = (s) => JSON.stringify(H.fwd(s));
  const stubs = {};
  for (const d of DRIVERS) stubs[`skills/${d}/.fixture`] = "";
  for (const rel of [...new Set([...Object.values(S), ...WRITERS])]) {
    const isNode = /^#!.*\bnode\b/.test(fs.readFileSync(path.join(H.ROOT, rel), "utf8")) || rel.endsWith(".js");
    stubs[rel] = isNode
      ? `#!/usr/bin/env node\nrequire(${q(ENGINE)}).answer(${q(rel)}, ${q(specFile)}, ${q(logFile)}, process.argv.slice(2));\n`
      : `#!/usr/bin/env bash\nexec ${q(process.execPath)} ${q(ENGINE)} ${q(rel)} ${q(specFile)} ${q(logFile)} "$@"\n`;
  }
  const { root } = W.driver(driverRel(names[0]), { stubs });
  const known = [["<root>", root]];
  const know = (token, value) => known.unshift([token, value]);
  const calls = (rel) => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "").split("\n").filter(Boolean)
    .map((l) => JSON.parse(l)).filter((c) => !rel || c.rel === rel);

  // cli({rel: text | exit code | [rule]}): the plain answers with these on top; also clears the log.
  function cli(over = {}) {
    const spec = {};
    for (const [rel, v] of Object.entries({ ...DEFAULTS, ...over })) {
      spec[rel] = Array.isArray(v) ? v : [typeof v === "number" ? { exit: v, stderr: "fixture failure" } : { stdout: v }];
    }
    fs.writeFileSync(specFile, JSON.stringify(spec));
    fs.rmSync(logFile, { force: true });
    W.gh.setSpec({ rules: [], fallback: { stderr: "fixture gh failure", exit: 1 } });
    W.gh.resetCalls();
  }
  cli();

  let fixture = null;
  // checkout() -> {main, wt, branch, taskDir}: a main worktree and a linked one, both paths with a space.
  function checkout() {
    const main = W.repo("main repo");
    W.git(main, "remote", "add", "origin", "https://github.com/example/widget.git");
    const taskDir = path.join(W.tmp, "wt base", "task one");
    fs.mkdirSync(taskDir, { recursive: true });
    const wt = path.join(taskDir, "widget");
    const branch = "feature/3331-demo";
    W.git(main, "worktree", "add", "-q", "-b", branch, wt);
    fixture = { main, wt, branch, taskDir };
    know("<task>", taskDir);
    know("<wt>", wt);
    know("<main>", main);
    return fixture;
  }
  // What an irreversible git operation would change in the fixture, read without git.
  function refs() {
    if (!fixture) return "";
    const dir = path.join(fixture.main, ".git");
    const names = ["refs", "worktrees"].flatMap((d) => (fs.existsSync(path.join(dir, d)) ? fs.readdirSync(path.join(dir, d), { recursive: true }) : [`no ${d}`]));
    return JSON.stringify([names.filter((n) => !/index|lock/.test(n)).sort(), fs.existsSync(path.join(fixture.wt, ".git"))]);
  }

  const checked = (rel) => (args, o = {}) => {
    const file = path.join(root, rel);
    assert.ok(fs.existsSync(file), `driver not implemented: ${rel}`);
    const sid = args[args.indexOf("--session") + 1];
    const steps = () => (fs.existsSync(path.join(W.stateDir, `${sid}.json`)) ? W.workflowSteps(sid) : "");
    const before = [refs(), steps(), calls().filter(isWrite).length, W.gh.calls().length];
    const r = W.spawn(process.execPath, [file, ...args], Object.assign({ root }, fixture ? { cwd: fixture.wt } : {}, o));
    assert.strictEqual(refs(), before[0], `the driver changed the repository\n${r.show}`);
    assert.strictEqual(steps(), before[1], `the driver changed the workflow state\n${r.show}`);
    assert.deepStrictEqual(calls().filter(isWrite).slice(before[2]), [], `the driver ran a writing CLI\n${r.show}`);
    const gh = W.gh.calls().slice(before[3]).filter((c) => /\b(?:merge|close|edit|comment|create|delete|reopen)\b|-X|--method/.test([].concat(c.args || c).join(" ").replace(/--json \S+/, "")));
    assert.deepStrictEqual(gh, [], "the driver changed the forge");
    return r;
  };
  let seq = 0;
  function inputFile(value) {
    const file = path.join(W.tmp, `input ${++seq}.json`);
    fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
    return file;
  }
  // at(point, sid, {result, input, cwd, env, gitFail}): one driver call; input is written to a file.
  const at = (rel) => (point, sid, o = {}) => {
    const { result, input, ...rest } = o;
    const args = ["--at", point, "--session", sid];
    if (result !== undefined) args.push("--result", result);
    if (input !== undefined) args.push("--input", inputFile(input));
    const r = checked(rel)(args, rest);
    r.sid = sid;
    return r;
  };

  // commands(r) -> the skill's own printed commands, one string each: "RUN gh pr merge 7 --squash".
  // The interpreter is dropped, a script is shown from the root, and known paths are shown as tokens.
  function commands(r) {
    const short = (arg) => {
      let text = H.fwd(arg).replace(/^\/([a-zA-Z])\//, "$1:/");
      for (const [token, value] of [...known, ["<sid>", r.sid]]) {
        const [a, b] = H.WIN ? [text.toLowerCase(), H.fwd(value).toLowerCase()] : [text, H.fwd(value)];
        const i = a.indexOf(b);
        if (i !== -1) text = text.slice(0, i) + token + text.slice(i + b.length);
      }
      return text.replace(/^<root>\//, "").replace(/([^/])\/$/, "$1");
    };
    return W.argvOf(r.runs, root).map((argv, i) => {
      const words = argv[0] === "node" || argv[0] === "bash" ? argv.slice(1) : argv;
      return { kind: r.cmds[i].kind, text: words.map((w) => (/^(?:<<|https?:)/.test(w) ? w : short(w))).join(" ") };
    }).filter((c) => !SHARED.test(c.text)).map((c) => `${c.kind} ${c.text}`);
  }

  // intent(sid, refs): the session's intent file with these issues, which every closes_issues reader uses.
  const intent = (sid, list) => fs.writeFileSync(path.join(W.plansDir, `${sid}-intent.md`), `# Intent\n\n## Issues\n\n${list.map((i) => `- ${i}: fixture\n`).join("")}`);
  function control(sid, file, value) {
    fs.mkdirSync(W.controlDir(sid), { recursive: true });
    const p = path.join(W.controlDir(sid), file);
    fs.writeFileSync(p, typeof value === "string" ? value : JSON.stringify(value));
    return p;
  }
  const shared = { W, cli, calls, commands, checkout, intent, control, inputFile, root };
  return names.map((n) => ({ ...shared, at: at(driverRel(n)), run: checked(driverRel(n)) }));
}

// expectRun(R, r, list): ACTION=run with exactly these commands of the skill, in this order.
function expectRun(R, r, list) {
  H.assertAction(r, "run");
  assert.deepStrictEqual(R.commands(r), list, r.show);
}
// expectHalt(R, r, action): the skill stops with a reason; only a shared report may still be printed.
function expectHalt(R, r, action = "stop") {
  H.assertAction(r, action);
  assert.ok(r.kv.REASON, `no REASON\n${r.show}`);
  assert.deepStrictEqual(R.commands(r), [], r.show);
}
// handsOff(r, ...tokens): one STEP= line, one printed command or the REASON holds all the tokens, in this order.
function handsOff(r, ...tokens) {
  return [...r.steps, ...r.runs, r.kv.REASON || ""].some((text) => {
    let from = 0;
    return tokens.every((t) => {
      const i = text.indexOf(t, from);
      from = i + t.length;
      return i !== -1;
    });
  });
}
// cli line for the settled step of a skill.
const ADVANCE = (name) => `RUN bin/workflow/next-step --advance --step ${name} --complete --next`;

// expectContract(R, {good, resume, result}): the parts all seven share. `good` is a valid argv, `resume`
// a point that needs an earlier call, `result` a token it takes; begin(sid) makes that earlier call.
function expectContract(R, { good, resume, result, begin }) {
  H.assertUsage((args) => R.run(args), good, [
    ["--at", resume, "--session", "sid-usage", "--result", "bogus"],
    ["--at", resume, "--session", "sid-usage", "--result", ""],
  ]);
  expectHalt(R, R.at(resume, R.W.session("workflow_init"), { result }), "blocked");
  const sid = begin();
  R.W.breakControl(sid);
  expectHalt(R, R.at(resume, sid, { result }), "blocked");
}

module.exports = { H, S, URL7, step, releaseWorld, expectRun, expectHalt, expectContract, handsOff, ADVANCE };
