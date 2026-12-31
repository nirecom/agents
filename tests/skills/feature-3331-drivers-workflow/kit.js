"use strict";
// Shared parts of tests/skills/feature-3331-drivers-workflow-*.js (#3331). No case markers.
// make(skill, stubsOf) -> one world, one tree and the driver of that skill.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../feature-3331-drivers/harness");

const NEXT = "bin/workflow/next-step";
const DONE = /--advance|WORKFLOW_[A-Z_]*NOT_NEEDED|MARK_STEP_[a-z_]+_complete/;

// nodeStub(W, name, rel): like W.script(name), but for a CLI started with node. Until set() it is the real
// CLI; set({match, stdout, stderr, exit}) answers the calls whose arguments include `match` ("" is every call).
function nodeStub(W, name, rel) {
  const base = W.script(name);
  const dir = H.fwd(path.join(W.tmp, "scripts", name));
  const text = `#!/usr/bin/env node
const fs = require("node:fs");
const d = ${JSON.stringify(dir)};
const a = process.argv.slice(2);
fs.appendFileSync(d + "/calls", a.map((x) => x + "\\0").join("") + "\\x01\\0");
const m = fs.existsSync(d + "/match") ? fs.readFileSync(d + "/match", "utf8") : null;
if (m !== null && (m === "" || a.includes(m))) {
  process.stdout.write(fs.readFileSync(d + "/stdout", "utf8"));
  process.stderr.write(fs.readFileSync(d + "/stderr", "utf8"));
  process.exitCode = Number(fs.readFileSync(d + "/exit", "utf8"));
} else {
  const r = require("node:child_process").spawnSync(process.execPath, [${JSON.stringify(path.join(H.ROOT, rel))}, ...a], { stdio: "inherit" });
  process.exitCode = r.status === null ? 1 : r.status;
}
`;
  const set = (o) => { base.set(o); fs.writeFileSync(`${dir}/match`, o.match || ""); };
  const real = () => { base.set({}); fs.rmSync(`${dir}/match`, { force: true }); };
  return { text, calls: base.calls, set, real };
}

// make(skill, stubsOf): stubsOf(W) -> {name: {rel, stub}}; every other CLI of the tree is the real one.
function make(skill, stubsOf = () => ({})) {
  const W = H.makeWorld();
  const next = nodeStub(W, "next-step", NEXT);
  // The inert file makes the harness copy the skill's directory, so the driver runs from the tree.
  const files = { [NEXT]: next.text, [`skills/${skill}/.f3331`]: "" };
  const stubs = { next };
  for (const [name, s] of Object.entries(stubsOf(W))) {
    files[s.rel] = s.stub.text;
    stubs[name] = s.stub;
  }
  const run = W.driver(`skills/${skill}/scripts/${skill}-driver.js`, { stubs: files });

  function inputFile(value) {
    const file = path.join(W.tmp, "it's an input.json");
    fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
    return file;
  }
  // at(sid, point, {result, input, file}, o): one driver call; input is an object (JSON) or a text.
  function at(sid, point, a = {}, o) {
    const args = ["--at", point, "--session", sid];
    if (a.result !== undefined) args.push("--result", String(a.result));
    if (a.input !== undefined) args.push("--input", inputFile(a.input));
    if (a.file !== undefined) args.push("--input", a.file);
    const r = run(args, o);
    r.argvs = () => W.argvOf(r.runs, run.root).map((argv) => argv.map(underRoot));
    return r;
  }
  // underRoot(arg): a path in the tree of the driver as `<root>/...`; any other argument as it is.
  function underRoot(arg) {
    const root = `${H.norm(run.root)}/`;
    return H.norm(arg).startsWith(root) ? `<root>/${H.norm(arg).slice(root.length)}` : arg;
  }
  // named(r) -> [{kind, tool, args}] of the printed commands; echo and git keep the raw command.
  function named(r) {
    const argvs = W.argvOf(r.runs, run.root);
    return r.cmds.map((c, i) => {
      if (["echo", "git"].includes(argvs[i][0])) return { kind: c.kind, tool: argvs[i][0], args: c.command };
      const s = argvs[i].findIndex((a) => H.norm(a).startsWith(`${H.norm(run.root)}/`));
      assert.ok(s >= 0, `no script of this repository in: ${c.command}`);
      return { kind: c.kind, tool: H.norm(argvs[i][s]).slice(H.norm(run.root).length + 1), args: argvs[i].slice(s + 1) };
    });
  }
  const tools = (r) => named(r).map((c) => c.tool);
  // setGate(step, action, extra): what `next-step --gate` prints; step is the one its REASON names.
  const setGate = (step, action, extra = []) => next.set({
    match: "--gate", stdout: [`GATE_ACTION=${action}`, ...extra, `REASON="${step}: CONFIRM_X=ON, fixture"`, ""].join("\n"),
  });
  const plan = (sid, leaf) => path.join(W.plansDir, `${sid}-${leaf}.md`);
  const cli = (rel, ...args) => W.spawn(process.execPath, [path.join(H.ROOT, "bin", "workflow", rel), ...args]);
  // evaluated(sid, signals): stores the complexity evaluation; modelOf: the model it gives for a stage.
  function evaluated(sid, signals) {
    const r = cli("record-complexity-evaluation", "--session", sid, "--signals", signals);
    assert.strictEqual(r.code, 0, r.show);
  }
  const modelOf = (sid, stage) => /^model=(.+)$/m.exec(cli("read-complexity-evaluation", "--session", sid, "--stage", stage).out)[1];
  // handoffs(r) -> ["<class> <step> <key>"] of the printed handoff-append commands.
  const handoffs = (r) => named(r).filter((c) => c.tool === "bin/workflow/handoff-append").map(({ args }) => {
    const v = (flag) => args[args.indexOf(flag) + 1];
    assert.ok(v("--summary") && v("--pointer") && v("--origin") === "procedure-point", args.join(" "));
    return `${v("--class")} ${v("--step")} ${v("--key")}`;
  });
  // haltedGates(step, sid): every gate answer except proceed and ask, a gate of another step and a gate that
  // fails: the driver relays the lines, prints no command and does not go on.
  function haltedGates(step, sid) {
    const extra = ["GATE_AUDIT_SUMMARY=\"RUN=rm -rf x\"", "GATE_HINT=\"fixture hint\"", "GATE_LATER=1"];
    for (const [named0, answer, action] of [[step, "audit-wait", "audit-wait"], [step, "audit-block", "audit-block"],
      [step, "none", "stop"], ["docs", "proceed", "stop"], [step, "present-and-stop", "blocked"], [step, "bogus", "blocked"]]) {
      setGate(named0, answer, extra);
      const r = at(sid, "gate");
      H.assertAction(r, action);
      assert.deepStrictEqual(r.cmds, [], r.show);
      relayed(r, [`GATE_ACTION=${answer}`, ...extra].join("\n"));
    }
    next.set({ match: "--gate", exit: 1, stdout: `GATE_ACTION=proceed\nREASON="${step}: x"\n` });
    H.assertHalt(at(sid, "gate"), "blocked");
  }
  // blockedStates(step, start, point, args, inputPoint, badInput): a point that needs the state or an input
  // halts when it is missing or broken; badInput is a text the point refuses.
  function blockedStates(step, start, point, args, inputPoint, badInput = "{\"broken\": ") {
    H.assertHalt(at(W.session(step), point, args), "blocked");
    const sid = W.session(step);
    start(sid);
    if (inputPoint) {
      H.assertHalt(at(sid, inputPoint, { file: path.join(W.tmp, "absent.json") }), "blocked");
      H.assertHalt(at(sid, inputPoint), "blocked");
      H.assertHalt(at(sid, inputPoint, { input: badInput }), "blocked");
    }
    W.breakControl(sid);
    H.assertHalt(at(sid, point, args), "blocked");
  }
  // play(r, o): runs the printed commands as the skill does: RUN stops at a failure, RUN_CONTINUE goes on.
  function play(r, o = {}) {
    W.argvOf(r.runs, run.root);
    for (const c of r.cmds) {
      if (W.runPrinted(c.command, Object.assign({ root: run.root }, o)).code !== 0 && c.kind === "RUN") return;
    }
  }
  return { W, run, stubs, at, named, tools, setGate, plan, evaluated, modelOf, handoffs, haltedGates, blockedStates, play };
}

// assertRuns(r, commands): exactly these commands in this order, each a RUN: a failure stops what follows.
// A command is its printed text, or the whole argv bash makes of it (r.argvs) when it is an array.
function assertRuns(r, commands) {
  const argvs = commands.some(Array.isArray) ? r.argvs() : [];
  const got = r.cmds.map((c, i) => ({ kind: c.kind, command: Array.isArray(commands[i]) ? argvs[i] : c.command }));
  assert.deepStrictEqual(got, commands.map((command) => ({ kind: "RUN", command })), r.show);
}

// relayed(r, text): every line of the CLI output `text` is printed unchanged, unknown keys included.
function relayed(r, text) {
  const lines = String(text).replace(/\r/g, "").split("\n").filter(Boolean);
  assert.ok(lines.length > 0, "nothing to relay");
  for (const l of lines) assert.ok(r.lines.includes(l), `not relayed: ${l}\n${r.show}`);
}
const nextStep = (...args) => ["node", `<root>/${NEXT}`, ...args];
const advance = (step, how = "--complete") => nextStep("--advance", "--step", step, how, "--next");
// notDone(r): no printed command settles the step.
const notDone = (r) => assert.ok(!r.runs.some((c) => DONE.test(c)), r.show);

module.exports = { H, NEXT, make, nodeStub, relayed, nextStep, advance, notDone, assertRuns };
