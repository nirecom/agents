"use strict";
// Shared fixture of the #2708 survey-flow tests: the fixture repo, one fake GitHub plus candidate
// store per scenario, the pipeline.js runner, and the in-process io for the module tests.
// The dispatcher pins WORKFLOW_STATE_DIR / WORKFLOW_PLANS_DIR before it loads this file.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { gitInit } = require("../../lib/harness");
const { answer } = require("./gh-model");
const { batchedGraphql } = require("../../../bin/lib/forge-issue-links");

const REPO = "Acme/Widgets";
const STORE_NAME = "acme__widgets";
const QUOTE = "placeholder entry used to try the tracker";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "f2708-flow-"));
// The code under test runs from a copy outside any git repository: there the outbound scanner reads the
// lists of its own tree, so the main worktree's private lists are neither needed nor read.
const ROOT = path.join(tmp, "agents");
for (const dir of ["bin", "hooks"]) fs.cpSync(path.resolve(__dirname, "../../..", dir), path.join(ROOT, dir), { recursive: true });
fs.writeFileSync(path.join(ROOT, ".private-info-blocklist"), "synthetic-blocked-token\n");
fs.writeFileSync(path.join(ROOT, ".private-info-allowlist"), "");
// `wip-state.sh check N` of the copy answers from wip.txt of the scenario ("N state"; "fail" is an exit 1) and logs N.
fs.writeFileSync(path.join(ROOT, "bin", "github-issues", "wip-state.sh"), [
  "#!/bin/bash", "echo \"$2\" >>\"$F2708_WORLD/wip-checked.txt\"", "state=$(sed -n \"s/^$2 //p\" \"$F2708_WORLD/wip.txt\")",
  "[ \"$state\" = fail ] && { echo \"no answer for $2\" >&2; exit 1; }", "echo \"${state:-none}\"", "",
].join("\n"));
const SWEEP = path.join(ROOT, "bin", "sweep-issues");
const slash = (p) => p.replace(/\\/g, "/");
const daysAgo = (d) => new Date(Date.now() - d * 86400000).toISOString();
const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const writeJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };

// The one place that turns a missing module into the failure of the case that needs it.
function modulePath(file) {
  const p = path.join(SWEEP, file);
  assert.ok(fs.existsSync(p), `module missing: bin/sweep-issues/${file}`);
  return p;
}
const load = (file) => require(modulePath(file));

function git(dir, ...args) {
  assert.ok(dir, "git: empty directory");
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr || r.error}`);
  return r.stdout.trim();
}

let sharedRepo = null;
// repo() -> {root, head}: main branch, a github.com origin, two commits; the second refers to #70.
function repo() {
  if (sharedRepo) return sharedRepo;
  const root = path.join(tmp, "repo");
  fs.mkdirSync(path.join(root, "bin"), { recursive: true });
  gitInit(root);
  git(root, "symbolic-ref", "HEAD", "refs/heads/main");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.com");
  git(root, "remote", "add", "origin", `https://github.com/${REPO}.git`);
  fs.writeFileSync(path.join(root, "bin", "alpha.js"), "one\ntwo\nthree\n");
  git(root, "add", "bin/alpha.js");
  git(root, "commit", "-q", "-m", "feat: add alpha");
  fs.writeFileSync(path.join(root, "bin", "alpha.js"), "one\ntwo\nthree\nfour\n");
  git(root, "commit", "-q", "-am", "fix: repair alpha (#70)");
  sharedRepo = { root: slash(root), head: git(root, "rev-parse", "HEAD") };
  return sharedRepo;
}

const issue = (n, over) => Object.assign({
  title: `Issue ${n}`, body: `Body of issue ${n}.`, state: "OPEN", labels: [], comments: [], createdAt: daysAgo(30 + (n % 50)),
}, over);

const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") || "PATH";
let realGit = null;
const posix = (p) => slash(p).replace(/^([A-Za-z]):\//, (_, d) => `/${d.toLowerCase()}/`);

function writeStubs(dir, head) {
  if (!realGit) realGit = spawnSync("bash", ["-c", "command -v git"], { encoding: "utf8", windowsHide: true }).stdout.trim();
  const bin = path.join(dir, "stub-bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(dir, "ls-remote.txt"), `ref: refs/heads/main\tHEAD\n${head}\tHEAD\n`);
  fs.writeFileSync(path.join(bin, "gh"), `#!/bin/bash\nexec "${posix(process.execPath)}" "${slash(path.join(__dirname, "fake-gh.js"))}" "${slash(dir)}" "$@"\n`);
  fs.writeFileSync(path.join(bin, "git"), [
    "#!/bin/bash",
    "args=(\"$@\")",
    "i=0",
    "while [ \"$i\" -lt \"$#\" ]; do",
    "  case \"${args[$i]}\" in -C|-c|--git-dir|--work-tree) i=$((i+2)) ;; -*) i=$((i+1)) ;; *) break ;; esac",
    "done",
    `if [ "\${args[$i]:-}" = "ls-remote" ]; then cat "${posix(dir)}/ls-remote.txt"; exit 0; fi`,
    `exec "${realGit}" "$@"`,
    "",
  ].join("\n"));
  for (const name of ["gh", "git"]) fs.chmodSync(path.join(bin, name), 0o755);
  return bin;
}

let serial = 0;
const nextSid = () => `27080000-0000-4000-8000-${String(++serial).padStart(12, "0")}`;

// world({issues, prs, head, wip}) -> one scenario. `data` is what GitHub holds; save() publishes a change.
// wip {N: state} gives the repo a project board; without it no issue is checked for work in progress.
function world({ issues, prs = {}, head, wip } = {}) {
  const r = repo();
  const dir = path.join(tmp, `w${++serial}`);
  fs.mkdirSync(dir);
  const w = { dir, sid: nextSid(), storeDir: slash(path.join(dir, "store")), repoRoot: r.root, head: head || r.head, data: { repo: REPO, issues, prs, fail: [] } };
  w.save = () => writeJson(path.join(w.dir, "world.json"), w.data);
  w.save();
  w.stubBin = writeStubs(dir, w.head);
  if (wip) {
    fs.writeFileSync(path.join(dir, "wip.txt"), Object.entries(wip).map(([n, s]) => `${n} ${s}\n`).join(""));
    w.env = { F2708_WORLD: slash(dir), _ISSUE_CREATE_INTERNAL_OWNER: "Acme", _ISSUE_CREATE_INTERNAL_PROJECT_NUM: "1", _ISSUE_CREATE_INTERNAL_PROJECT_ID: "PVT_1" };
  }
  return w;
}

// fork(w) -> the same store contents, GitHub and session, free to diverge from w. The batch and result
// files are named by session, so a fork that begins a survey of its own takes a new session.
function fork(w, { newSession = false } = {}) {
  const f = world({ issues: structuredClone(w.data.issues), prs: structuredClone(w.data.prs), head: w.head });
  if (!newSession) f.sid = w.sid;
  if (fs.existsSync(w.storeDir)) fs.cpSync(w.storeDir, f.storeDir, { recursive: true });
  return f;
}

const planFiles = (sid) => fs.readdirSync(process.env.WORKFLOW_PLANS_DIR).filter((f) => f.startsWith(sid));
const setHead = (w, head) => fs.writeFileSync(path.join(w.dir, "ls-remote.txt"), `ref: refs/heads/main\tHEAD\n${head}\tHEAD\n`);
const storePath = (w, ...rest) => path.join(w.storeDir, STORE_NAME, ...rest);
const state = (w) => readJson(storePath(w, "state.json"));
const candidate = (w, n) => (fs.existsSync(storePath(w, "candidates", `${n}.json`)) ? readJson(storePath(w, "candidates", `${n}.json`)) : null);
const candidateNumbers = (w) => (fs.existsSync(storePath(w, "candidates"))
  ? fs.readdirSync(storePath(w, "candidates")).filter((f) => f.endsWith(".json")).map((f) => parseInt(f, 10)).sort((a, b) => a - b) : []);

// seedMissed(w, numbers) — a store in which each issue missed a valid deep twice in a row, before any survey of the scenario.
function seedMissed(w, numbers) {
  const row = (n) => ({ revision: `seed-${n}`, last_deep: null, previous_deep_at: null, missed: { count: 2, reason: "screened" } });
  writeJson(storePath(w, "state.json"), {
    schema_version: 1, repo: REPO.toLowerCase(), created_at: daysAgo(10), issues: Object.fromEntries(numbers.map((n) => [n, row(n)])), round: null, surveys: {}, presentations: {},
  });
}

// files(dir) -> {relative path: bytes as base64}, for "not one byte changed".
function files(dir) {
  if (!fs.existsSync(dir)) return {};
  return Object.fromEntries(fs.readdirSync(dir, { recursive: true }).map(String).sort()
    .filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => [slash(f), fs.readFileSync(path.join(dir, f)).toString("base64")]));
}

const calls = (w) => {
  const p = path.join(w.dir, "calls.jsonl");
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
};

const childEnv = (w) => Object.assign({}, process.env, w.env, { AGENTS_MAIN_ROOT: slash(ROOT), [pathKey]: `${w.stubBin}${path.delimiter}${process.env[pathKey]}` });

// At most four children at a time: enough to keep the file inside its time budget.
let running = 0;
const waiting = [];
const acquire = () => (running < 4 ? Promise.resolve(void running++) : new Promise((go) => waiting.push(go)));
const release = () => (waiting.length ? waiting.shift()() : void running--);

async function exec(w, cmd, args) {
  await acquire();
  try {
    return await new Promise((resolve) => {
      const child = spawn(cmd, args, { cwd: w.dir, env: childEnv(w), windowsHide: true, timeout: 60000, stdio: ["ignore", "pipe", "pipe"] });
      const out = { stdout: "", stderr: "" };
      for (const s of ["stdout", "stderr"]) child[s].setEncoding("utf8").on("data", (d) => { out[s] += d; });
      child.on("error", (e) => resolve(Object.assign(out, { status: null, stderr: String(e) })));
      child.on("close", (status) => resolve(Object.assign(out, { status })));
    });
  } finally { release(); }
}

const history = [];
// pipeline(w, sub, extra, {sid}) -> {status, stdout, stderr, lines, kv(key), all(prefix), why}
async function pipeline(w, sub, extra = [], over = {}) {
  const script = modulePath("pipeline.js");
  const args = [script, sub, ...extra.map(String), "--repo", REPO, "--repo-root", w.repoRoot, "--session", over.sid || w.sid, "--store-dir", w.storeDir];
  const r = await exec(w, process.execPath, args);
  r.sub = sub;
  r.world = w;
  r.lines = r.stdout.split(/\r?\n/).filter((l) => l !== "");
  r.all = (prefix) => r.lines.filter((l) => l.startsWith(prefix));
  r.kv = (key) => { const l = r.all(`${key}=`); return l.length ? l[0].slice(key.length + 1) : undefined; };
  const lost = calls(w).filter((c) => c.unanswered).map((c) => c.stderr);
  r.why = `${sub} exit=${r.status}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}${lost.length ? `\nfake gh could not answer:\n${lost.join("\n")}` : ""}`;
  history.push(r);
  return r;
}
async function ok(w, sub, extra, over) {
  const r = await pipeline(w, sub, extra, over);
  assert.equal(r.status, 0, r.why);
  return r;
}

// begin(w, {tier1:[N], flags:[]}) — writes the four input files the way bin/sweep-issues.sh does.
function beginArgs(w, { tier1 = [], flags = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(w.dir, "in-"));
  const open = Object.keys(w.data.issues).map(Number).sort((a, b) => a - b).filter((n) => w.data.issues[n].state === "OPEN");
  const put = (name, text) => { fs.writeFileSync(path.join(dir, name), text); return slash(path.join(dir, name)); };
  const list = open.map((n) => ({ number: n, title: w.data.issues[n].title, body: w.data.issues[n].body, labels: w.data.issues[n].labels.map((name) => ({ name })), createdAt: w.data.issues[n].createdAt }));
  return [
    "--issues", put("issues.json", JSON.stringify(list)),
    "--moves", put("moves.tsv", `# moved-paths/1 head=${repo().head} history=complete reason=-\n`),
    "--tier1", put("tier1.tsv", tier1.map((n) => `${n}\tall-closed\t-\t${w.data.issues[n].title}\n`).join("")),
    "--tier2", put("tier2.tsv", ""), ...flags,
  ];
}
const begin = (w, spec, over) => ok(w, "begin", beginArgs(w, spec), over);

// dispatched(r) -> {survey, parts:[{k, batch, result}], numbers} of an ACTION=dispatch output.
function dispatched(r) {
  assert.equal(r.kv("ACTION"), "dispatch", r.why);
  const parts = r.all("DISPATCH=").map((l) => { const [k, batch, result] = l.slice(9).split("\t"); return { k: Number(k), batch, result, body: readJson(batch) }; });
  assert.ok(parts.length > 0, r.why);
  return { survey: r.kv("SURVEY"), parts, numbers: parts.flatMap((p) => p.body.issues.map((i) => i.number)).sort((a, b) => a - b) };
}

const noEvidence = { prs: [], issues: [], commits: [], files: [], tests: [], body_quote: "" };
const resultRow = (number, over) => Object.assign({
  number, verification_level: "deep", verdict: "candidate", category: null, confidence: "high", operation: null, evidence: noEvidence,
  merge_into: null, reason: "Reason recorded by the fixture.", done: [], remaining: [], records: { a: "read", b: "read", c: "read", d: "read" },
}, over);
const result = {
  dummy: (n, over) => resultRow(n, Object.assign({ category: "7", operation: "cancelled", evidence: { ...noEvidence, body_quote: QUOTE } }, over)),
  duplicate: (n, into, over) => resultRow(n, Object.assign({
    category: "4", operation: "migrated", evidence: { ...noEvidence, issues: [into] }, merge_into: { number: into, overlap: "full", explanation: "The whole issue is one item of the target." },
  }, over)),
  valid: (n, over) => resultRow(n, Object.assign({ verdict: "valid", evidence: { ...noEvidence, files: [{ path: "bin/alpha.js", line: 1 }] } }, over)),
  level: (n, level) => resultRow(n, { verification_level: level, verdict: null, confidence: null }),
};
const writeResult = (d, rows, over) => writeJson(d.parts[0].result, Object.assign({ schema_version: 1, survey_id: d.survey, k: d.parts[0].k, results: rows }, over));

const counts = (r) => {
  const line = r.all("COUNTS:");
  assert.equal(line.length, 1, r.why);
  return Object.fromEntries([...line[0].matchAll(/([a-z-]+)=(\d+)/g)].map((m) => [m[1], Number(m[2])]));
};
// fields("REPORT: issue=1 note=x") -> {issue:"1", note:"x"}; space-separated values keep the last key's tail.
const fields = (line) => Object.fromEntries([...line.matchAll(/([a-z_]+)=(.*?)(?= [a-z_]+=|$)/g)].map((m) => [m[1], m[2]]));
const questions = (r) => r.all("QUESTION:").map(fields).map((q) => [q.category, q.numbers.split(" ").map(Number)]);
// Any way a row could show a verification level, a missing one included.
const LEVEL = /\b(deep|screened|skipped|machine|undefined|null)\b|verification.level/i;
// shownRow(r, n, all) -> the screen from the row of #n ("#N ... Issue N") to the row of the next candidate in `all`, without the comment to post.
function shownRow(r, n, all) {
  const isRow = (l, k) => new RegExp(`#${k}\\b.*\\bIssue ${k}\\b`).test(l);
  const from = r.lines.findIndex((l) => isRow(l, n));
  assert.ok(from >= 0, `#${n}: a row with its number and title\n${r.why}`);
  const size = r.lines.slice(from + 1).findIndex((l) => /^(QUESTION:|[A-Z]+=)/.test(l) || all.some((k) => k !== n && isRow(l, k)));
  const row = r.lines.slice(from, size < 0 ? undefined : from + 1 + size).join("\n");
  return load("approval-view.js").buildComment(candidate(r.world, n)).split(/\r?\n/).filter((l) => l.trim() !== "").reduce((text, l) => text.replaceAll(l, ""), row);
}

// scenario(fn) — starts at load, so the scenarios overlap; every case that awaits it sees the same run.
const started = [];
function scenario(fn) {
  const p = Promise.resolve().then(fn);
  p.catch(() => {});
  started.push(p);
  return () => p;
}
const settled = () => Promise.allSettled(started);

// unitIo(data, {bash, git}) — the contract's io over the fake GitHub, without a process per gh call.
function unitIo(data, over = {}) {
  const w = Object.assign({ repo: REPO, issues: {}, prs: {} }, data);
  const seen = [];
  const reply = (r) => ({ status: r.status, stdout: r.stdout || "", stderr: r.stderr || "", error: undefined, signal: null });
  const gh = (args, input) => { const r = answer(w, args, input); seen.push({ cmd: "gh", args, unanswered: r.unanswered, stderr: r.stderr }); return reply(r); };
  return {
    seen,
    why: () => JSON.stringify(seen.slice(0, 20), null, 1),
    now: () => Date.now(),
    newId: () => `id-${++serial}`,
    run(cmd, args, opts = {}) {
      if (cmd === "gh") return gh(args, opts.input);
      seen.push({ cmd, args });
      if (over[cmd]) return reply(over[cmd](args));
      return reply(spawnSync(cmd, args, { encoding: "utf8", input: opts.input, windowsHide: true }));
    },
    graphql: (refs, spec, opts) => batchedGraphql(refs, spec, Object.assign({}, opts, { spawnSync: (c, args, o) => gh(args.slice(3), o.input) })),
  };
}

const cleanup = () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });

module.exports = {
  ROOT, REPO, QUOTE, tmp, nextSid, planFiles, setHead, slash, daysAgo, readJson, writeJson, modulePath, load, repo, issue, world, fork, storePath, state, candidate,
  candidateNumbers, seedMissed, files, calls, childEnv, exec, history, pipeline, ok, beginArgs, begin, dispatched, result, writeResult, counts, fields,
  questions, LEVEL, shownRow, scenario, settled, unitIo, cleanup,
};
