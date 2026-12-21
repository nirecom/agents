"use strict";
// tests/lib/tl3-claude.js — the one door a TL3 test launches `claude -p` through (#3243).
// Every launch pins --model (TL3_MODEL, default haiku) so the child never follows whatever model the
// launching session or its settings happen to use. The role table is read from this checkout, never via
// AGENTS_MAIN_ROOT (the root decoy points that at a stub). tests/lib/tl3-claude.sh calls the CLI below.
// CLI: --print-model -> "model=<alias>\nsource=<export|env-file|default>"; --agent-model <name> -> "model=<alias>";
// --check-model <alias> -> exit 0 when allowed, 2 otherwise; --install-project-skill <name> <dir> -> installProjectSkill.

const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const CHECKOUT = path.join(__dirname, "..", "..");
const roleModel = require(path.join(CHECKOUT, "hooks", "lib", "role-model.js"));
const { toWindowsPath } = require(path.join(CHECKOUT, "hooks", "lib", "branch-diff.js"));

// The session / model env a launching Claude Code session may leak into the child.
const STRIPPED_ENV = Object.freeze(["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_SUBAGENT_MODEL",
  "CLAUDE_CODE_SUBAGENT_MODEL_FORCE", "ANTHROPIC_MODEL"]);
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

function tl3Argv(args, { model }) {
  const argv = ["--model", model];
  if (!args.includes("--setting-sources")) argv.push("--setting-sources", "project");
  return [...argv, ...args];
}

function tl3Env(base) {
  const env = { ...base };
  for (const k of STRIPPED_ENV) delete env[k];
  return env;
}

// A launch loads project settings only, so a skill it must dispatch has to be a project skill of its cwd.
function installProjectSkill(name, projectDir) {
  if (!/^[A-Za-z0-9_-]+$/.test(String(name))) throw new Error(`tl3-claude: bad skill name "${name}"`);
  const source = path.join(CHECKOUT, "skills", name);
  if (!fs.existsSync(path.join(source, "SKILL.md"))) throw new Error(`tl3-claude: skills/${name}/SKILL.md not found`);
  fs.cpSync(source, path.join(projectDir, ".claude", "skills", name), { recursive: true });
}

// Consumes `model`, `timeoutMs` and `projectSkills` (names, installed into the cwd); every other option and
// the return value pass through unchanged.
function launchParts(args, opts) {
  const { model, timeoutMs, projectSkills, ...rest } = opts || {};
  const m = model === undefined ? resolveTl3Model().model : assertAllowed(model, "model");
  for (const name of projectSkills || []) installProjectSkill(name, toWindowsPath(String(rest.cwd || process.cwd())));
  const spawnOpts = { ...rest, timeout: timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : timeoutMs,
    env: tl3Env(rest.env || process.env) };
  return [tl3Argv(args, { model: m }), spawnOpts];
}

function spawnSyncTl3(args, opts) {
  const [argv, spawnOpts] = launchParts(args, opts);
  return cp.spawnSync("claude", argv, spawnOpts);
}

function spawnTl3(args, opts) {
  const [argv, spawnOpts] = launchParts(args, opts);
  return cp.spawn("claude", argv, spawnOpts);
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
  if (argv[0] === "--check-model" && argv.length === 2) {
    if (roleModel.ALLOWED_MODEL_ALIASES.includes(argv[1])) return 0;
    process.stderr.write(`tl3-claude: model "${argv[1]}" is not one of ${roleModel.ALLOWED_MODEL_ALIASES.join("/")}\n`);
    return 2;
  }
  if (argv[0] === "--install-project-skill" && argv.length === 3) {
    installProjectSkill(argv[1], toWindowsPath(argv[2]));
    return 0;
  }
  process.stderr.write("usage: tl3-claude.js --print-model | --agent-model <name> | --check-model <alias> | --install-project-skill <name> <dir>\n");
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
