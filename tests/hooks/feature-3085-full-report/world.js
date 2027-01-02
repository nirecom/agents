"use strict";
// Shared fixture of tests/hooks/feature-3085-*.js (#3085). Holds no case markers.
// makeWorld(tmpRoot, gitInit) builds one agents checkout H: this worktree's hooks/ and bin/ (kept out of
// git by info/exclude, so a linked worktree of H stays small), synthetic private-info lists and stub
// gate checkers. Cases work in linked worktrees of H and launch H's own entry points.
// A stub checker answers what $F3085_GATES (JSON, by checker name) says: { rc, lines, throw, hang }.
// A line is a string for stdout or { err: string } for stderr; they are written in the given order.
const assert = require("node:assert");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { GATES } = require("../feature-2507-precommit-node/commit-template");

const REPO = path.join(__dirname, "..", "..", "..");
const HARD_TERM = "fixture-term-bravo";
const WARN_TERM = "fixture-term-alpha";
const PREFIX = "early-precommit-";
const SCRUB = ["CLAUDE_CODE_SESSION_ID", "CODE_LANG", "CODE_LANG_EXCLUDE", "DEFAULT_BRANCHES", "ENFORCE_WORKTREE_EXCLUDE",
  "ENFORCE_WORKTREE_EXCLUDE_REPOS", "COMMENT_BLOCK_ENFORCE", "COMMENT_BLOCK_MAX_LINES", "CODE_FILE_EXTENSIONS"];

const fwd = (p) => String(p).replace(/\\/g, "/");
// cjk(n) — a line of CJK text that differs per n, with no CJK in this source.
const cjk = (n) => `// ${String.fromCharCode(0x65e5, 0x672c, 0x8a9e)} ${n}`;
const email = (user) => [user, "example.com"].join("@");

const stub = (name) => `"use strict";
const fs = require("fs");
const path = require("path");
async function run(o) {
  const env = process.env;
  if (env.F3085_CALLS) {
    fs.appendFileSync(env.F3085_CALLS, JSON.stringify({ name: "${name}", dir: env.GIT_DIR || null, index: env.GIT_INDEX_FILE || null }) + "\\n");
  }
  const want = JSON.parse(env.F3085_GATES || "{}")["${name}"] || {};
  const tmp = env.GIT_INDEX_FILE ? path.dirname(env.GIT_INDEX_FILE) : "no-temp-dir";
  for (const l of want.lines || []) {
    const [to, text] = typeof l === "string" ? [o.stdout, l] : [o.stderr, l.err];
    to.write(text.replace("%TMP%", tmp) + "\\n");
  }
  if (want.throw) throw new Error(want.throw);
  if (want.hang) await new Promise(() => setInterval(() => {}, 1000));
  return want.rc || 0;
}
module.exports = { run };
`;

// Runs one exported function of H in its own process: a missing module comes back as { error }.
const DRIVER = `"use strict";
const [, , root, worktreeRoot, timeoutMs] = process.argv;
(async () => {
  try {
    const { createDeadline } = require(root + "/hooks/lib/hook-deadline.js");
    const { run } = require(root + "/hooks/lib/early-precommit/run.js");
    const deadline = createDeadline({ hookTimeoutMs: Number(timeoutMs) });
    const result = await run({ worktreeRoot, sessionEnv: process.env, deadline });
    process.stdout.write(JSON.stringify({ result }), () => process.exit(0));
  } catch (e) {
    process.stdout.write(JSON.stringify({ error: String((e && e.message) || e).split("\\n")[0] }), () => process.exit(0));
  }
})();
`;

function scrubbedEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("GIT_") || k.startsWith("F3085_")) delete env[k];
  for (const k of SCRUB) delete env[k];
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}

function makeWorld(tmpRoot, gitInit) {
  let seq = 0;
  const tmp = (name) => {
    seq += 1;
    const dir = path.join(tmpRoot, `${name}-${seq}`);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const git = (cwd, args, { allowFail = false, env } = {}) => {
    const done = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: env || scrubbedEnv(), windowsHide: true });
    if (!allowFail) assert.strictEqual(done.status, 0, `git ${args.join(" ")}: ${done.stderr}`);
    return allowFail ? done : done.stdout.trim();
  };
  const write = (dir, rel, body) => {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return file;
  };

  const H = tmp("agents");
  gitInit(H);
  for (const [k, v] of [["user.name", "f3085"], ["user.email", "f3085@example.invalid"], ["commit.gpgsign", "false"], ["core.autocrlf", "false"], ["core.fileMode", "false"]]) git(H, ["config", k, v]);
  git(H, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  for (const part of ["hooks", "bin"]) fs.cpSync(path.join(REPO, part), path.join(H, part), { recursive: true });
  write(H, ".git/info/exclude", "/hooks/\n/bin/\n/.env\n/.private-info-blocklist\n/.private-info-allowlist\n");
  write(H, ".env", "ENFORCE_WORKTREE=off\nCODE_LANG=english\n");
  write(H, ".private-info-blocklist", `warn:${WARN_TERM}\n${HARD_TERM}\n`);
  write(H, ".private-info-allowlist", "");
  write(H, ".prompt-extraction-allowlist", "");
  write(H, "bin/lib/prompt-extraction/cli.js", stub("prompt-extraction"));
  for (const [, mod, name] of GATES) write(H, mod, stub(name));
  write(H, "tests/lib/harness.js", fs.readFileSync(path.join(REPO, "tests", "lib", "harness.js")));
  write(H, "a.txt", "a\n");
  git(H, ["add", "-A"]);
  git(H, ["commit", "-q", "-m", "template"]);
  const driver = write(tmpRoot, "driver.js", DRIVER);

  // tree(name, { from }) — a linked worktree of H on its own branch.
  const tree = (name, { from = "main" } = {}) => {
    seq += 1;
    const dir = path.join(tmpRoot, `${name}-${seq}`);
    git(H, ["worktree", "add", "-q", "-b", `feature/${name}-${seq}`, dir, from]);
    return dir;
  };
  // envFor({ gates, env }) — the child env: stub answers, a call log, and an own temp directory.
  const envFor = ({ gates = {}, env = {} } = {}) => {
    const t = tmp("t");
    return scrubbedEnv({
      AGENTS_MAIN_ROOT: fwd(H), ENFORCE_WORKTREE: "off", CODE_LANG: "english", TMPDIR: t, TEMP: t, TMP: t,
      F3085_GATES: JSON.stringify(gates), F3085_CALLS: path.join(t, "calls.jsonl"),
      CLAUDE_TRANSCRIPT_BASE_DIR: tmp("transcripts"), CLAUDE_PROJECT_DIR: undefined, ...env,
    });
  };
  const callsOf = (env) => (fs.existsSync(env.F3085_CALLS)
    ? fs.readFileSync(env.F3085_CALLS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const leftovers = (env) => fs.readdirSync(env.TEMP).filter((n) => n.startsWith(PREFIX));

  // main(cwd, args, opts) — H's pre-commit body over the index the env names (the real one by default).
  const main = (cwd, args = [], opts = {}) => {
    const env = envFor(opts);
    const r = spawnSync(process.execPath, [path.join(H, "hooks", "pre-commit.d", "main.js"), ...args],
      { cwd, env, encoding: "utf8", timeout: 90000, windowsHide: true });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, env, calls: callsOf(env) };
  };
  // fullReport(cwd, opts) — main.js --full-report over the staged files; fails the case without a JSON file.
  const fullReport = (cwd, opts = {}) => {
    const file = path.join(tmp("report"), "result.json");
    const r = main(cwd, ["--full-report", file], opts);
    assert.ok(fs.existsSync(file), `main.js --full-report wrote no result file (rc=${r.status}): ${String(r.stderr).slice(-300)}`);
    const text = fs.readFileSync(file, "utf8");
    return { ...r, file, text, json: JSON.parse(text) };
  };
  // early(worktreeRoot, opts) -> { status, violations, setHash, unconfirmed, env, calls } of hooks/lib/early-precommit/run.js.
  const early = (worktreeRoot, opts = {}) => {
    const env = envFor(opts);
    const r = spawnSync(process.execPath, [driver, fwd(H), worktreeRoot, String(opts.timeoutMs || 90000)],
      { cwd: opts.cwd || worktreeRoot, env, encoding: "utf8", timeout: 100000, windowsHide: true });
    return settle(r.stdout, r.stderr, env);
  };
  const settle = (stdout, stderr, env) => {
    let parsed = null;
    try { parsed = JSON.parse(stdout); } catch { /* reported below */ }
    assert.ok(parsed, `early run driver gave no answer: ${String(stderr).slice(-300)}`);
    assert.ok(!parsed.error, `early run failed: ${parsed.error}`);
    return { ...parsed.result, env, calls: callsOf(env) };
  };
  // earlyAsync(...) — the same run, with onTick called every 100 ms while it lasts.
  const earlyAsync = (worktreeRoot, opts, onTick) => new Promise((resolve, reject) => {
    const env = envFor(opts);
    const child = spawn(process.execPath, [driver, fwd(H), worktreeRoot, String(opts.timeoutMs)], { cwd: worktreeRoot, env, windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stderr += c; });
    const timer = setInterval(() => onTick(env), 100);
    child.on("close", () => {
      clearInterval(timer);
      try { resolve(settle(stdout, stderr, env)); } catch (e) { reject(e); }
    });
  });
  // commit(cwd, opts) — a real `git commit` of what is staged, through H's pre-commit hook.
  const commit = (cwd, opts = {}) => {
    const env = envFor(opts);
    const r = spawnSync("git", ["-c", `core.hooksPath=${fwd(path.join(H, "hooks"))}`, "commit", "-q", "-m", "f3085"],
      { cwd, env, encoding: "utf8", timeout: 90000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const text = `${r.stdout || ""}${r.stderr || ""}`;
    const lines = text.split(/\r?\n/);
    const markers = lines.filter((l) => l.startsWith("pre-commit-section: ")).map((l) => l.slice(20));
    return { status: r.status, text, lines, markers, env, calls: callsOf(env) };
  };
  return { H, tmp, git, write, tree, envFor, callsOf, leftovers, main, fullReport, early, earlyAsync, commit };
}

// rowsOf(json, name) — result rows of a check; a tests-frontmatter sub-gate row is `tests-frontmatter/<gate>`.
const rowsOf = (json, name) => (json.checks || []).filter((c) => c.name === name || c.name.startsWith(`${name}/`));
const textOf = (rows) => rows.flatMap((r) => r.messages || []).join("\n");
// positions(text) — the distinct `path:line` positions named in a text, sorted.
const positions = (text) => [...new Set((text.match(/[A-Za-z0-9_./-]+\.[a-z]+:\d+/g) || []))].sort();

module.exports = { makeWorld, rowsOf, textOf, positions, cjk, email, fwd, scrubbedEnv, GATES, HARD_TERM, WARN_TERM, PREFIX, REPO };
