"use strict";
// Shared parts of tests/bin/feature-3331-procedure-steps*.js (#3331). No case markers; entries require this file.
// The CLIs a procedure names are stubs that log their calls. Reading ones may run inside the CLI; one that
// writes state, sends, files or dispatches must only be printed, so running it fails the case.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../../skills/feature-3331-drivers/harness");
const { ackCommand } = require("../../../bin/peer-msg.d/request-record");

const ENGINE = H.fwd(path.join(H.ROOT, "tests", "skills", "feature-3331-drivers-release", "cli-stub.js"));
const CLI = "bin/procedure-steps";
const S = {
  pmDestination: "bin/pm-destination", pmState: "bin/pm-state", findPeer: "bin/find-peer", peerMsg: "bin/peer-msg",
  prState: "bin/workflow/pr-state", nextStep: "bin/workflow/next-step", prLink: "bin/pr-link",
  paths: "bin/worker-dispatch-paths", unstaged: "bin/check-unstaged-tracked.sh", sibling: "bin/check-sibling-uncommitted.sh",
  finder: "bin/find-tests-for-source.sh", preflight: "skills/get-release-approval/scripts/preflight.sh",
  github: "bin/is-github-dotcom-remote", triage: "bin/worktree-notes-triage.js", active: "bin/supervisor-check-session-active",
  upstream: "bin/review-loop-upstream", model: "bin/resolve-role-model", tradeoffs: "bin/resolve-accepted-tradeoffs-file",
};
const WRITERS = [
  "bin/pm-notify", "bin/review-rounds", "bin/worker-dispatch-payload", "bin/workflow/jev-judge",
  "bin/workflow/record-complexity-evaluation", "bin/workflow/handoff-append", "bin/check-glossary-drift", "bin/concern-ledger",
  "bin/supervisor-findings-codex", "bin/supervisor-write-alert", "bin/supervisor-finalize-verify", "bin/qcd-kpi",
  "bin/course-correction-record", "bin/pm-instructions",
  ...["make-outline-plan", "make-detail-plan", "review-plan-security"].map((s) => `skills/${s}/scripts/run-codex-review-loop.sh`),
];
// READS: the verbs of a CLI with both kinds. peer-msg timer waits for minutes, so it is printed too.
const READS = {
  [S.triage]: (a) => ["resolve", "list"].includes(a[0]), [S.upstream]: (a) => ["pick-upstream", "accepted"].includes(a[0]),
  [S.peerMsg]: (a) => a[0] !== "timer", [S.pmState]: (a) => ["role", "list"].includes(a[0]),
  [S.nextStep]: (a) => a.includes("--gate") && !a.includes("--audit-route"),
};
const isWrite = (c) => WRITERS.includes(c.rel) || (READS[c.rel] !== undefined && !READS[c.rel](c.argv));

const M1 = "11111111-1111-4111-8111-111111111111";
const HEADER_LINE = `[peer-msg v1] from-session=self-1 msg-id=${M1} reply-to=self reply-kind=name\n`;
const HEADER = `${HEADER_LINE}ACK_COMMAND=${ackCommand(M1)}\n`;
// As bin/peer-msg.d/header.js: only a header with --request comes with an ACK_COMMAND.
const HEADER_RULES = [{ match: "^header .*--request", stdout: HEADER }, { match: "^header", stdout: HEADER_LINE }];
const DEFAULTS = {
  [S.pmDestination]: "DESTINATION=none\n", [S.pmState]: "ROLE=pml1\n", [S.findPeer]: "DESTINATION=peer-1\n",
  [S.peerMsg]: [...HEADER_RULES,{ match: "^(verify|remarks)" }, { match: "^resend-decision", stdout: "DECISION=ask\nREASON=no-ack\n" }],
  [S.prState]: "PR_STATE=NONE\n", [S.nextStep]: 1, [S.prLink]: "pr: https://github.com/example/widget/pull/7 (#7 abc1234)\n",
  [S.paths]: "DISPATCH=C:/x/dispatch\nTARGET_MAIN_ROOT=C:/x/main\nPLANS_DIR=C:/x/plans\n", [S.unstaged]: "", [S.sibling]: "",
  [S.finder]: "", [S.preflight]: 1, [S.github]: "", [S.triage]: 1, [S.active]: "", [S.upstream]: 1,
  [S.model]: "model=fixture-model\n", [S.tradeoffs]: "C:/x/accepted tradeoffs.md\n",
};

function makeProcedures() {
  const W = H.makeWorld();
  const specFile = path.join(W.tmp, "cli-spec.json");
  const logFile = path.join(W.tmp, "cli-log.txt");
  const envFile = path.join(W.tmp, "cli-env.txt");
  const q = (s) => JSON.stringify(H.fwd(s));
  const stubs = {};
  for (const rel of new Set([...Object.values(S), ...WRITERS])) {
    if (!fs.existsSync(path.join(H.ROOT, rel))) continue;
    const isNode = rel.endsWith(".js") || /^#!.*\bnode\b/.test(fs.readFileSync(path.join(H.ROOT, rel), "utf8"));
    stubs[rel] = isNode
      ? `#!/usr/bin/env node\nrequire(${q(ENGINE)}).answer(${q(rel)}, ${q(specFile)}, ${q(logFile)}, process.argv.slice(2));\n`
      : `#!/usr/bin/env bash\nprintf '%s\\n' "\${SESSION_ID-unset}" "\${PLANS_DIR-unset}" > ${q(envFile)}\nexec ${q(process.execPath)} ${q(ENGINE)} ${q(rel)} ${q(specFile)} ${q(logFile)} "$@"\n`;
  }
  const { root } = W.driver(CLI, { stubs });
  const repo = W.repo("main repo");
  const calls = (rel) => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "").split("\n").filter(Boolean)
    .map((l) => JSON.parse(l)).filter((c) => !rel || c.rel === rel).map((c) => ({ rel: c.rel, argv: c.argv, text: c.argv.join(" ") }));

  // cli({rel: text | exit code | [rule]}): the plain answers with these on top; also clears the log.
  function cli(over = {}) {
    const spec = {};
    for (const [rel, v] of Object.entries({ ...DEFAULTS, ...over })) {
      spec[rel] = Array.isArray(v) ? v : [typeof v === "number" ? { exit: v, stderr: "fixture failure" } : { stdout: v }];
    }
    fs.writeFileSync(specFile, JSON.stringify(spec));
    fs.rmSync(logFile, { force: true });
    W.gh.resetCalls();
  }
  cli();

  // stateOf(dir) -> {path: content} of what a merge, rebase, reset, commit, branch or stash changes: HEAD, every ref,
  // an operation in progress, the index and the files. FETCH_HEAD and the index's stat cache are left out.
  function stateOf(dir) {
    const git = path.join(dir, ".git");
    const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
      .map((e) => path.join(e.parentPath || e.path, e.name))
      .filter((f) => !f.startsWith(git + path.sep) || /^(refs[\\/]|rebase-|[A-Z_]*HEAD$|packed-refs$)/.test(path.relative(git, f)) && !f.endsWith("FETCH_HEAD"));
    const state = Object.fromEntries(files.map((f) => [H.fwd(path.relative(dir, f)), fs.readFileSync(f, "utf8")]));
    if (dir !== repo && fs.existsSync(git)) state["(index)"] = W.git(dir, "ls-files", "-s");
    return state;
  }
  function run(args, o = {}) {
    const file = path.join(root, CLI);
    assert.ok(fs.existsSync(file), `not implemented: ${CLI}`);
    const dir = o.cwd || repo;
    const before = [calls().length, stateOf(dir)];
    const r = W.spawn(process.execPath, [file, ...args], { root, cwd: repo, ...o, env: { CI: null, CLAUDE_NON_INTERACTIVE: null, ...o.env } });
    assert.deepStrictEqual(calls().slice(before[0]).filter(isWrite), [], `a printed-only command was run\n${r.show}`);
    assert.deepStrictEqual(W.gh.calls(), [], "gh was called inside the CLI");
    assert.deepStrictEqual(stateOf(dir), before[1], `the repository changed\n${r.show}`);
    return r;
  }
  let seq = 0;
  function inputFile(value) {
    const file = path.join(W.tmp, "it's local", `input ${++seq}.txt`);
    fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
    return file;
  }
  // at(name, point, sid, {result, input, file}, o): one call; input is an object (JSON) or a text put in a file.
  function at(name, point, sid, a = {}, o = {}) {
    const args = [name, "--at", point, "--session", sid];
    if (a.result !== undefined) args.push("--result", String(a.result));
    if (a.input !== undefined) args.push("--input", inputFile(a.input));
    if (a.file !== undefined) args.push("--input", a.file);
    return Object.assign(run(args, o), { sid });
  }

  // argvOf: as in the harness, but a command may hold `$(` or a backtick inside single quotes after an escaped quote.
  function argvOf(commands) {
    if (commands.length === 0) return [];
    for (const c of commands) {
      const bare = c.replace(/'[^']*'|\\.|"((?:[^"\\]|\\.)*)"/g, (_, dq) => (dq && /`|\$\(/.test(dq.replace(/\\./g, "")) ? "`" : ""));
      assert.ok(!/[;&|<>`'"\n]|\$\(/.test(bare), `not one standalone command: ${c}`);
    }
    const file = path.join(W.tmp, "argv.sh");
    fs.writeFileSync(file, commands.map((c) => `printf '%s\\0' ${c}\nprintf '\\001\\0'\n`).join(""));
    const r = W.spawn("bash", [H.fwd(file)], { root });
    assert.strictEqual(r.code, 0, r.show);
    return r.out.split("\x01\0").slice(0, -1).map((c) => c.split("\0").slice(0, -1));
  }
  // commands(r) -> [{kind, text, argv}]: `env NAME=value` and the interpreter are dropped; a script is shown from the root.
  function commands(r) {
    return argvOf(r.runs).map((argv, i) => {
      const from = argv[0] === "env" ? argv.findIndex((w, k) => k > 0 && !/^[A-Z_]+=/.test(w)) : 0;
      const words = argv.slice(["node", "bash"].includes(argv[from]) ? from + 1 : from);
      const base = `${H.norm(root)}/`;
      const list = words.map((w) => (H.norm(w).startsWith(base) ? H.fwd(w).replace(/^\/([a-zA-Z])\//, "$1:/").slice(base.length) : w));
      return { kind: r.cmds[i].kind, argv: list, text: list.join(" ").split(r.sid || "\0").join("<sid>") };
    });
  }
  // expectCmds(r, list): exactly these commands in order. An item is "start of the command" or [start, part, ...],
  // whose parts are found anywhere in it, so the order of the flags stays free. In front, "~" is RUN_CONTINUE=
  // and "*" either kind. A text instead of a list: one or more RUN= commands, each starting with it.
  function expectCmds(r, list) {
    const got = commands(r);
    if (typeof list === "string") {
      assert.ok(got.length > 0 && got.every((c) => c.kind === "RUN" && c.text.startsWith(list)), r.show);
      return;
    }
    assert.strictEqual(got.length, list.length, `${JSON.stringify(list)}\n${r.show}`);
    list.forEach((item, i) => {
      const [head, ...parts] = [].concat(item);
      if (!head.startsWith("*")) assert.strictEqual(got[i].kind, head.startsWith("~") ? "RUN_CONTINUE" : "RUN", r.show);
      assert.ok(`${got[i].text} `.startsWith(head.replace(/^[~*]/, "")), `${head}\n${r.show}`);
      for (const p of parts) assert.ok(` ${got[i].text} `.includes(p), `${p}\n${r.show}`);
    });
  }

  // wrappersRun(r): each printed review wrapper, run in a shell without its two required variables, gets them.
  function wrappersRun(r) {
    commands(r).forEach((c, i) => {
      if (!/\/run-codex-review-loop\.sh /.test(c.text)) return;
      fs.rmSync(envFile, { force: true });
      const ran = W.runPrinted(r.runs[i], { root, env: { SESSION_ID: null, PLANS_DIR: null } });
      const got = fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8").trim().split("\n") : [];
      assert.deepStrictEqual([got[0], H.norm(got[1] || "")], [r.sid, H.norm(W.plansDir)], `SESSION_ID, PLANS_DIR of the wrapper\n${r.show}\n${ran.show}`);
    });
  }

  // check(r, want): want = {action, next: point | undefined (the end), cmds, ask, has: [text], not: [text]}.
  // "go" is any action that hands work over and names the next point. The end is ACTION=done, or commands
  // with NEXT_HINT=done, which need no further call.
  function check(r, want) {
    if (want.ask) H.assertAsk(r, want.ask);
    else if (want.action === "go") assert.ok(r.code === 0 && ["run", "judge"].includes(r.kv.ACTION), r.show);
    else if (want.action === "done") assert.ok(r.code === 0 && ["run", "done"].includes(r.kv.ACTION), r.show);
    else if (want.action === "halt") assert.ok(r.code === 0 && ["stop", "blocked"].includes(r.kv.ACTION), r.show);
    else H.assertAction(r, want.action);
    if (["stop", "blocked", "halt"].includes(want.action)) assert.ok(r.kv.REASON, `no REASON\n${r.show}`);
    else if (want.next) assert.match(r.kv.NEXT_HINT || "", new RegExp(`--at ${want.next}(?![\\w-])`), r.show);
    else assert.ok(r.kv.ACTION === "done" || /^done\b/.test(r.kv.NEXT_HINT || ""), `not at the end\n${r.show}`);
    expectCmds(r, want.cmds || []);
    wrappersRun(r);
    const raw = `${r.out}\n${decodeURIComponent(`${r.kv.QUESTION || ""}\n${r.kv.OPTIONS_DISPLAY || ""}`)}`;
    const text = raw.split(r.sid || "\0").join("<sid>");
    // A wanted "KEY=value" is a line of its own, not a word of some STEP= or REASON=.
    for (const t of want.has || []) assert.ok(/^[A-Z][A-Z_]+=/.test(t) ? `\n${text}`.includes(`\n${t}`) : text.includes(t), `missing: ${t}\n${r.show}`);
    for (const t of want.not || []) assert.ok(!text.includes(t), `must not appear: ${t}\n${r.show}`);
  }
  // walk(name, steps, o): the steps [point, args, want] in one new session; o.cli answers the stubs. A step may
  // carry its own cli as the 4th item. Returns the last result.
  function walk(name, steps, o = {}) {
    cli(o.cli);
    const sid = o.sid || W.session("workflow_init");
    let r;
    for (const [point, args, want, over] of steps) {
      if (over) cli({ ...o.cli, ...over });
      r = at(name, point, sid, args, o);
      try { check(r, want); } catch (e) { e.message = `${name} --at ${point}: ${e.message}`; throw e; }
    }
    return r;
  }
  return { W, root, repo, cli, calls, run, at, walk, check, commands, expectCmds, inputFile };
}

// The wants of a step: go(next, more), ask(id, next, more), done(more), stop(more), blocked(more).
const go = (next, more) => ({ action: "go", next, ...more });
const ask = (id, next, more) => ({ ask: id, next, ...more });
const done = (more) => ({ action: "done", ...more });
const stop = (more) => ({ action: "stop", ...more });
const blocked = (more) => ({ action: "blocked", ...more });
const halt = (more) => ({ action: "halt", ...more }); // stop or blocked: no source says which

module.exports = { H, S, M1, HEADER, HEADER_LINE, HEADER_RULES,makeProcedures, go, ask, done, stop, blocked, halt };
