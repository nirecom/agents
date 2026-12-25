"use strict";
// tests/lib/tl3-claude.js — the one door a TL3 test launches `claude -p` through (#3243, #3333).
// Every launch pins --model (TL3_MODEL, default haiku) so the child never follows whatever model the
// launching session or its settings happen to use; the rest of the policy is tl3-launch-policy.js. The role table
// is read from this checkout, never via AGENTS_MAIN_ROOT (the root decoy points that at a stub).
// CLI for tl3-claude.sh: --print-model -> "model=<alias>\nsource=<export|env-file|default>"; --agent-model <name>
// -> "model=<alias>"; --before-launch <test file> [tl3_claude's launch options] -- <claude args>
// -> records the launch, prints session= / unset= / env= / arg= lines; --after-launch <session id> -> copies the transcript.

const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const policy = require("./tl3-launch-policy.js");

const CHECKOUT = path.join(__dirname, "..", "..");
const roleModel = require(path.join(CHECKOUT, "hooks", "lib", "role-model.js"));
const { toWindowsPath } = require(path.join(CHECKOUT, "hooks", "lib", "branch-diff.js"));

const { STRIPPED_ENV } = policy;
const DEFAULT_TIMEOUT_MS = 180000;

function resolveTl3Model() {
  const r = roleModel.resolveRoleModel("tl3");
  return { model: r.model, source: r.source, invalid: r.invalid };
}

function assertAllowed(model, what) {
  if (!roleModel.ALLOWED_MODEL_ALIASES.includes(model)) {
    throw new Error(`tl3-claude: ${what} "${model}" is not one of ${roleModel.ALLOWED_MODEL_ALIASES.join("/")}`);
  }
  return model;
}

function agentModel(name) {
  if (!/^[A-Za-z0-9_-]+$/.test(String(name))) throw new Error(`tl3-claude: bad agent name "${name}"`);
  const text = fs.readFileSync(path.join(CHECKOUT, "agents", `${name}.md`), "utf8");
  const m = text.match(/^model:\s*(\S+)/m);
  if (!m) throw new Error(`tl3-claude: agents/${name}.md has no model: line`);
  return assertAllowed(m[1], `agents/${name}.md model`);
}

function tl3Argv(args, options) {
  return [...policy.launchDefaults(args, options).args, ...args];
}

function tl3Env(base, options) {
  const defaults = policy.launchDefaults([], options);
  const env = { ...base };
  for (const k of defaults.unset) delete env[k];
  return Object.assign(env, defaults.env);
}

// A launch loads project settings only, so a skill it must dispatch has to be a project skill of its cwd.
function installProjectSkill(name, projectDir) {
  if (!/^[A-Za-z0-9_-]+$/.test(String(name))) throw new Error(`tl3-claude: bad skill name "${name}"`);
  const source = path.join(CHECKOUT, "skills", name);
  if (!fs.existsSync(path.join(source, "SKILL.md"))) throw new Error(`tl3-claude: skills/${name}/SKILL.md not found`);
  fs.cpSync(source, path.join(projectDir, ".claude", "skills", name), { recursive: true });
}

// Everything that can stop a launch, the ledger row last: a launch that did not start leaves no row.
// `added` is what goes in front of the caller's claude arguments.
function beforeLaunch({ args, options, cwd, testFile }) {
  const model = options.model === undefined ? resolveTl3Model().model : assertAllowed(options.model, "model");
  const session = policy.sessionIdOf(args);
  const defaults = policy.launchDefaults(args, { ...options, model });
  for (const name of options.projectSkills || []) installProjectSkill(name, toWindowsPath(String(cwd || process.cwd())));
  policy.recordLaunch(session.sessionId, testFile);
  return { ...defaults, sessionId: session.sessionId, added: [...defaults.args, ...session.args] };
}

// Consumes `timeoutMs`, `model`, `tools` (a list as one string), `projectSkills` (names, installed into the cwd),
// `skills` (true), `claudeMd` (true) and `mcpConfig` (a file); every other option passes through unchanged.
function launchParts(args, opts) {
  const { timeoutMs, model, tools, projectSkills, skills, claudeMd, mcpConfig, ...rest } = opts || {};
  const options = { model, tools, projectSkills, skills, claudeMd, mcpConfig };
  const testFile = (require.main && require.main.filename) || process.argv[1];
  const launch = beforeLaunch({ args, options, cwd: rest.cwd, testFile });
  const spawnOpts = { ...rest, timeout: timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : timeoutMs,
    env: tl3Env(rest.env || process.env, options) };
  return { sessionId: launch.sessionId, argv: [...launch.added, ...args], spawnOpts };
}

// afterLaunch — a failed copy throws and names how claude itself ended.
function afterLaunch(sessionId, env, status, signal) {
  try {
    policy.copyTranscript(sessionId, env);
  } catch (e) {
    throw new Error(`${e.message} (claude itself ended with ${status === null ? signal : status})`, { cause: e });
  }
}

function spawnSyncTl3(args, opts) {
  const { sessionId, argv, spawnOpts } = launchParts(args, opts);
  const r = cp.spawnSync("claude", argv, spawnOpts);
  afterLaunch(sessionId, spawnOpts.env, r.status, r.signal);
  return r;
}

// The copy runs in the first "exit" listener, so a failed one ends node before the caller can report success.
function spawnTl3(args, opts) {
  const { sessionId, argv, spawnOpts } = launchParts(args, opts);
  const child = cp.spawn("claude", argv, spawnOpts);
  child.on("exit", (status, signal) => afterLaunch(sessionId, spawnOpts.env, status, signal));
  return child;
}

function printBeforeLaunch([testFile, ...argv]) {
  const end = argv.indexOf("--");
  const options = { projectSkills: [] };
  const given = argv.slice(0, end);
  while (given.length > 0) {
    const name = given.shift();
    if (name === "--skills") options.skills = true;
    else if (name === "--claude-md") options.claudeMd = true;
    else if (name === "--model") options.model = given.shift();
    else if (name === "--agent-model") options.model = agentModel(given.shift());
    else if (name === "--project-skill") options.projectSkills.push(given.shift());
    else if (name === "--tools") options.tools = given.shift();
    else if (name === "--mcp-config") options.mcpConfig = given.shift();
    else throw new Error(`tl3-claude: unknown option ${name}`);
  }
  const launch = beforeLaunch({ args: argv.slice(end + 1), options, testFile });
  const lines = [`session=${launch.sessionId}`, ...launch.unset.map((k) => `unset=${k}`),
    ...Object.entries(launch.env).map(([k, v]) => `env=${k}=${v}`), ...launch.added.map((a) => `arg=${a}`)];
  process.stdout.write(`${lines.join("\n")}\n`);
}

function main(argv) {
  if (argv[0] === "--print-model" && argv.length === 1) {
    const r = resolveTl3Model();
    if (r.invalid) process.stderr.write(`tl3-claude: TL3_MODEL is not an allowed alias (value withheld); using ${r.model}\n`);
    process.stdout.write(`model=${r.model}\nsource=${r.source}\n`);
    return 0;
  }
  if (argv[0] === "--agent-model" && argv.length === 2) {
    process.stdout.write(`model=${agentModel(argv[1])}\n`);
    return 0;
  }
  if (argv[0] === "--before-launch" && argv.indexOf("--") >= 2) {
    printBeforeLaunch(argv.slice(1));
    return 0;
  }
  if (argv[0] === "--after-launch" && argv.length === 2) {
    policy.copyTranscript(argv[1], process.env);
    return 0;
  }
  process.stderr.write("usage: tl3-claude.js --print-model | --agent-model <name> | --before-launch <test file> [options] -- <claude args> | --after-launch <session id>\n");
  return 2;
}

module.exports = { STRIPPED_ENV, resolveTl3Model, agentModel, installProjectSkill, tl3Argv, tl3Env, spawnSyncTl3, spawnTl3 };

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 1;
  }
}
