"use strict";
// tests/lib/tl3-launch-policy.js — what every TL3 launch of `claude` obeys, shared by tl3-claude.js and
// (through its CLI) tl3-claude.sh (#3333): the default arguments and environment, the refused launches, the
// session id, the launch-ledger row written before the start, and the transcript copy made after the end.
// Every function throws on failure. TL3_LAUNCH_LEDGER and TL3_TRANSCRIPT_COPY_BASE are read from process.env,
// never from the environment handed to claude: a launch with its own env must not fall back to the real home.

const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CHECKOUT = path.join(__dirname, "..", "..");
const { toWindowsPath } = require(path.join(CHECKOUT, "hooks", "lib", "branch-diff.js"));
const { appendLaunch } = require(path.join(CHECKOUT, "hooks", "lib", "tl3-launch-ledger.js"));

// The session / model env a launching Claude Code session may leak into the child.
const STRIPPED_ENV = Object.freeze(["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_SUBAGENT_MODEL",
  "CLAUDE_CODE_SUBAGENT_MODEL_FORCE", "ANTHROPIC_MODEL"]);
// Launches whose transcript cannot be tied to an id known beforehand.
const REFUSED_FLAGS = Object.freeze(["--fork-session", "-c", "--continue", "--no-session-persistence", "--from-pr",
  "--bg", "--background", "--cloud", "--teleport"]);
const ID_FLAGS = Object.freeze(["-r", "--resume", "--session-id"]);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const DISABLE_MDS = "CLAUDE_CODE_DISABLE_CLAUDE_MDS";

function refuse(flag, why) {
  throw new Error(`tl3-claude: ${flag} ${why}; not launched`);
}

function flagsOf(args) {
  const end = args.indexOf("--");
  return end < 0 ? args : args.slice(0, end);
}

// Never from HOME / USERPROFILE, which a fixture moves.
function realClaudeDir() {
  return path.join(os.userInfo().homedir, ".claude");
}

// launchDefaults(args, options) — the one place for what every launch gets: {args, env, unset}. The minimum is no
// tool, no MCP server, no skill, project settings only (the fixture's hooks) and no CLAUDE.md; each option adds its
// own part back. A flag the caller already passes to claude is not repeated, and one that an option also sets is
// refused, except --model: tl3_claude always sets that option, so the caller's own --model wins instead.
// --tools and --mcp-config take a list, so they come first: the next flag ends it, not the caller's prompt.
// claudeMd excludes the real home's .claude: claude walks up from the cwd, so in a fixture below the real home (the
// Windows temp directory) it would load the user's CLAUDE.md as a project file, whatever --setting-sources says.
function launchDefaults(args, { model, tools, projectSkills = [], skills, claudeMd, mcpConfig } = {}) {
  const flags = flagsOf(args);
  const added = [];
  const add = (parts, option) => {
    const [flag] = parts;
    if (!flags.some((a) => a === flag || a.startsWith(`${flag}=`))) added.push(...parts);
    else if (option !== undefined) refuse(flag, "is given both as a helper option and to claude");
  };
  add(["--tools", tools === undefined ? "" : tools], tools);
  if (mcpConfig !== undefined) add(["--mcp-config", toWindowsPath(mcpConfig)], mcpConfig);
  add(["--strict-mcp-config"]);
  if (!skills && projectSkills.length === 0) add(["--disable-slash-commands"]);
  add(["--setting-sources", "project"]);
  if (claudeMd) {
    const excluded = `${realClaudeDir().replace(/\\/g, "/")}/**`;
    add(["--settings", JSON.stringify({ claudeMdExcludes: [excluded] })], claudeMd);
  }
  if (model !== undefined) add(["--model", model]);
  return { args: added, env: claudeMd ? {} : { [DISABLE_MDS]: "1" }, unset: [...STRIPPED_ENV, DISABLE_MDS] };
}

// sessionIdOf(args) — {sessionId, args: what to add to claude's arguments}; throws for a refused launch.
function sessionIdOf(args) {
  const flags = flagsOf(args);
  let found = null;
  flags.forEach((arg, i) => {
    const long = /^(--[^=]+)(?:=(.*))?$/s.exec(arg);
    const short = /^-p*([cr])(.*)$/s.exec(arg);
    if (!long && !short) return;
    const name = long ? long[1] : `-${short[1]}`;
    if (REFUSED_FLAGS.includes(name)) refuse(name, "leaves no session id to record");
    if (!ID_FLAGS.includes(name)) return;
    if (short && arg !== "-r") refuse(name, "takes its uuid as a separate argument");
    const value = long && long[2] !== undefined ? long[2] : flags[i + 1];
    if (!UUID.test(value || "")) refuse(name, "needs a uuid");
    if (found) refuse(`${found.name} with ${name}`, "names the session twice");
    found = { name, value };
  });
  if (found) return { sessionId: found.value, args: [] };
  const sessionId = randomUUID();
  return { sessionId, args: ["--session-id", sessionId] };
}

// repoRelative(file) — the calling test file as a repo-relative path. A caller that changed directory after it
// was started by a relative path is looked up in the checkout; a file outside the checkout keeps its own path.
function repoRelative(file) {
  const given = toWindowsPath(String(file || "unknown"));
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
  const root = real(CHECKOUT) || CHECKOUT;
  const tail = given.replace(/\\/g, "/").replace(/^(\.\.?\/)+/, "");
  for (const candidate of [real(given), real(path.join(root, tail))]) {
    const rel = candidate && path.relative(root, candidate);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return rel.replace(/\\/g, "/");
  }
  return given.replace(/\\/g, "/");
}

function recordLaunch(sessionId, testFile) {
  const r = appendLaunch({ sessionId, test: repoRelative(testFile) });
  if (!r.ok) {
    throw new Error(`tl3-claude: cannot write the launch ledger ${r.path} (${r.error}); not launched. ` +
      "Export the environment variable TL3_LAUNCH_LEDGER with a writable file to move it");
  }
}

function copyBase() {
  return toWindowsPath(process.env.TL3_TRANSCRIPT_COPY_BASE || "") || path.join(realClaudeDir(), "projects");
}

function statOrNull(p) {
  try { return fs.statSync(p, { bigint: true }); }
  catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return null;
    throw e;
  }
}

const sameFile = (a, b) => a !== null && b !== null && a.dev === b.dev && a.ino === b.ino;

function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

function copyFile(from, to) {
  const source = fs.statSync(from, { bigint: true });
  if (!source.isFile()) throw new Error(`${from} is not a readable file`);
  const there = statOrNull(to);
  if (sameFile(source, there)) return;
  if (there && there.size > source.size) throw new Error(`${to} is already there and larger than ${from}`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

// copyTranscript(sessionId, env) — copies <id>.jsonl and <id>/subagents from every store the launch env points
// at into the project directory of the same name in the standard store. No transcript at all is not a failure.
function copyTranscript(sessionId, env) {
  const base = copyBase();
  const stores = [env.CLAUDE_CONFIG_DIR, ...[env.HOME, env.USERPROFILE].map((h) => h && path.join(toWindowsPath(h), ".claude"))];
  try {
    for (const store of new Set(stores.filter(Boolean).map((s) => path.join(toWindowsPath(s), "projects")))) {
      const storeStat = statOrNull(store);
      if (!storeStat || sameFile(storeStat, statOrNull(base))) continue;
      for (const project of fs.readdirSync(store)) {
        const main = path.join(store, project, `${sessionId}.jsonl`);
        const subagents = path.join(store, project, sessionId, "subagents");
        const files = [...(statOrNull(main) ? [main] : []), ...(statOrNull(subagents) ? filesUnder(subagents) : [])];
        for (const file of files) copyFile(file, path.join(base, path.relative(store, file)));
      }
    }
  } catch (e) {
    throw new Error(`tl3-claude: the transcript of ${sessionId} was not copied to ${base}: ${e.message}`, { cause: e });
  }
}

module.exports = { STRIPPED_ENV, launchDefaults, sessionIdOf, recordLaunch, copyTranscript };
