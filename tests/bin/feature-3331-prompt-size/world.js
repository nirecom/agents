"use strict";
// World of tests/bin/feature-3331-prompt-size.js. No case markers. Builds one fixture repo with three
// commits, writes transcripts and QCD-KPI ledgers, and runs the CLI with its home, state root and
// transcript base inside the temp dir.
// lang-check: ignore -- JA_TEXT is a non-ASCII fixture for code point counting.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { gitInit, isolate } = require("../../lib/harness");

const restoreEnv = isolate();
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete process.env[name];

const WIN = process.platform === "win32";
const SCRIPT = path.resolve(__dirname, "..", "..", "..", "bin", "measure-prompt-size");
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "prompt-size-")));
const slash = (p) => p.replace(/\\/g, "/");
const REPO = slash(path.join(TMP, "proj"));
const LIVE = `${REPO}/.claude/worktrees/live/proj`;
const GONE = `${REPO}/.claude/worktrees/gone/proj`;
const OUTSIDE = slash(path.join(TMP, "outside"));
const HOME = slash(path.join(TMP, "home"));
const MISSING = path.join(TMP, "missing");
const CHILD_ENV = {
  ...process.env, HOME, USERPROFILE: HOME, WORKTREE_BASE_DIR: OUTSIDE,
  AGENTS_STATE_DIR: path.join(TMP, "no-ledger"), CLAUDE_TRANSCRIPT_BASE_DIR: MISSING,
};

const locked = [];
function cleanup() {
  for (const file of locked) {
    if (WIN) spawnSync("icacls", [file, "/reset"], { timeout: 30000 });
    else fs.chmodSync(file, 0o600);
  }
  restoreEnv();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function git(...args) {
  const done = spawnSync("git", ["-C", REPO, ...args], { encoding: "utf8", timeout: 30000 });
  assert.equal(done.status, 0, `git ${args.join(" ")}: ${done.stderr || done.error}`);
  return done.stdout.trim();
}

// n characters that no other file shares, so rename detection pairs only what a case renames.
const body = (seed, n) =>
  Array.from({ length: n }, (_, i) => `${seed} ${i}\n`).join("").slice(0, n - 1) + "\n";
const JA_TEXT = "日本語\u{1F389}e\u0301\n"; // 7 code points
const V1 = {
  "CLAUDE.md": 40, "rules/top.md": 20,
  "skills/alpha/SKILL.md": 100, "agents/writer.md": 300,
  "skills/_shared/frag.md": 30, "rules/cond.md": 60, "rules/ja.md": 7, "skills/workflow-init/SKILL.md": 50,
  "skills/beta/SKILL.md": 70, "skills/group/deep/SKILL.md": 8, "agents/helper.md": 90, "rules/sub/inner.md": 85,
};
const NOT_PROMPTS = ["README.md", "docs/guide.md", "docs/CLAUDE.md", "skills/alpha/notes.md", "rules/tool.js"];

const put = (file, n, seed = file) => write(`${REPO}/${file}`, body(seed, n));
function commit(message) {
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", message);
  return git("rev-parse", "HEAD");
}

gitInit(REPO);
git("config", "core.autocrlf", "false");
for (const [file, n] of Object.entries(V1)) put(file, n);
write(`${REPO}/rules/ja.md`, JA_TEXT);
for (const file of NOT_PROMPTS) put(file, 40);
const COMMIT1 = commit("v1");
put("rules/top.md", 25);
put("skills/alpha/SKILL.md", 130);
put("skills/_shared/frag.md", 730);
put("agents/writer.md", 280);
put("README.md", 900);
const COMMIT2 = commit("v2");
fs.rmSync(`${REPO}/agents/helper.md`);
put("agents/assist.md", 100, "agents/helper.md");
fs.rmSync(`${REPO}/skills/beta/SKILL.md`);
put("skills/fresh/SKILL.md", 35);
write(`${REPO}/rules/ja.md`, `\u{1F389}${JA_TEXT}`);
const COMMIT3 = commit("v3");
git("worktree", "add", "-q", "--detach", LIVE, COMMIT1);
put("rules/top.md", 77); // uncommitted: no verb may measure the working tree
for (const dir of ["skills", "rules", "agents"]) {
  fs.mkdirSync(`${HOME}/.claude`, { recursive: true });
  fs.symlinkSync(path.join(TMP, "proj", dir), path.join(TMP, "home", ".claude", dir), "junction");
}

const SINCE = "2026-03-01T00:00:00.000Z";
const UNTIL = "2026-03-31T00:00:00.000Z";
const MID = "2026-03-15T12:00:00.000Z";
const shift = (iso, ms) => new Date(Date.parse(iso) + ms).toISOString();

let serial = 0;
const record = (fields, timestamp = MID) => JSON.stringify({ uuid: `u${++serial}`, timestamp, isSidechain: false, ...fields });
const usage = { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 5, output_tokens: 1 };
const assistant = (content, at, more = {}) =>
  record({ type: "assistant", message: { role: "assistant", model: "m", content, usage }, ...more }, at);
const user = (content, at) => record({ type: "user", message: { role: "user", content } }, at);
const tool = (name, input, at, more) => assistant([{ type: "tool_use", id: `toolu_${++serial}`, name, input }], at, more);
const read = (file, at) => tool("Read", { file_path: /^([A-Za-z]:)?[\\/]/.test(file) ? file : `${REPO}/${file}` }, at);
const skill = (name, at, more) => tool("Skill", { skill: name }, at, more);
const agent = (name, at) => tool("Agent", { subagent_type: name, prompt: "p" }, at);
const commandText = (name) => `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args></command-args>`;
const command = (name, at) => user(commandText(name), at);
const answer = (at, more) => assistant([{ type: "text", text: "ok" }], at, more);
const boundary = (at, more = {}) =>
  record({ type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto", preTokens: 1000 }, ...more }, at);
const invoked = (sizes, at, more = {}) => record({
  type: "attachment",
  attachment: { type: "invoked_skills", skills: sizes.map((n, i) => ({ name: `s${i}`, path: `s${i}`, content: "\u{1F389}".repeat(n) })) },
  ...more,
}, at);
const compaction = (sizes, at) => [boundary(at), invoked(sizes, at), answer(at)];

// transcripts({ "<path below the project directory>": lines }) -> transcript base directory
function transcripts(files) {
  const base = path.join(TMP, `transcripts-${++serial}`);
  for (const [name, lines] of Object.entries(files)) write(path.join(base, "C--proj", name), lines.join("\n") + "\n");
  return base;
}

// Takes the read permission away for real; returns false where that has no effect (root on POSIX).
function lock(file) {
  locked.push(file);
  if (WIN) {
    const done = spawnSync("icacls", [file, "/deny", "*S-1-1-0:(RD)"], { encoding: "utf8", timeout: 30000 });
    assert.equal(done.status, 0, done.stdout + done.stderr);
  } else fs.chmodSync(file, 0);
  try {
    fs.readFileSync(file);
    return false;
  } catch {
    return true;
  }
}

// ledger(rows, rotatedRows) -> AGENTS_STATE_DIR of a run; rotatedRows go to the older `.1` file.
function ledger(rows, rotatedRows) {
  const state = path.join(TMP, `state-${++serial}`);
  const file = path.join(state, "logs", "qcd-kpi-ledger.jsonl");
  const text = (list) => list.map((row) => JSON.stringify(row) + "\n").join("");
  write(file, text(rows));
  if (rotatedRows) write(`${file}.1`, text(rotatedRows));
  return state;
}

function run(args, { base, state, cwd = REPO } = {}) {
  const env = { ...CHILD_ENV };
  if (base) env.CLAUDE_TRANSCRIPT_BASE_DIR = base;
  if (state) env.AGENTS_STATE_DIR = state;
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env, encoding: "utf8", timeout: 30000 });
}

// Splits a successful run into the `key=value` pairs of its `#` lines and its tab-separated lines.
function output(args, where) {
  const done = run(args, where);
  assert.equal(done.status, 0, `exit ${done.status}: ${done.stderr}`);
  const lines = done.stdout.split(/\r?\n/).filter((l) => l !== "");
  const facts = {};
  for (const l of lines.filter((x) => x.startsWith("#"))) {
    for (const [, key, value] of l.matchAll(/(\w+)=(\S+)/g)) facts[key] = value;
  }
  return { facts, cells: lines.filter((x) => !x.startsWith("#")).map((l) => l.split("\t")) };
}

// Rows of a table as objects keyed by the header, with numeric cells as numbers.
function table(args, where) {
  const { facts, cells } = output(args, where);
  const [header, ...rest] = cells;
  const rows = rest.map((row) => Object.fromEntries(
    header.map((name, i) => [name, /^-?\d+(\.\d+)?$/.test(row[i]) ? Number(row[i]) : row[i]])));
  return { facts, rows };
}

// The stderr prefix tells a reported failure from a crash of node, which exits 1 as well.
function assertStopped(done, status) {
  assert.equal(done.status, status, `exit ${done.status}: ${done.stderr}`);
  assert.equal(done.stdout, "");
  assert.match(done.stderr, /^measure-prompt-size: \S/);
}

module.exports = {
  TMP, REPO, LIVE, GONE, OUTSIDE, HOME, MISSING, WIN, V1, NOT_PROMPTS, COMMIT1, COMMIT2, COMMIT3, SINCE, UNTIL, MID,
  shift, assistant, user, tool, read, skill, agent, commandText, command, answer, boundary, invoked, compaction,
  transcripts, lock, ledger, run, output, table, assertStopped, cleanup,
};
