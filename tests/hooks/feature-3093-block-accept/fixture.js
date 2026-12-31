"use strict";
// Tests: hooks/workflow-mark/run-tests-accept-handler.js
// Tags: TL2, run-tests, baseline, accept-sentinel, fixture, scope:issue-specific, issue-3093
// Shared fixture of tests/hooks/feature-3093-block-accept.js and the feature-3115-accept-* tests. Call harness isolate() before requiring it.
// repo(): a git repo on `main` (C0) with a `feature` branch whose C1 changes lib/in.js and docs/notes.md, so
// tests/t-in.js is inside the diff, tests/t-out.js outside it, and tests/t-und.js (require(<variable>))
// undeterminable. Scope and digest always come from the test-diff-scope CLI (#3093 S5), never recomputed here.
// Assumed (the plan fixes names only): the CLI is `bin/workflow/test-diff-scope --repo --base --paths-file` and
// prints `<path>\t<scope>\t<digest>\t<reason>`; the entry keys are `scope` / `scope_digest`; the checker is
// `checkBlockAcceptDigest(stepState, {repoDir, docsOnly, sessionId})`, reached here through collectIncompleteSteps.

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { gitInit } = require("../../lib/harness");

if (!process.env.WORKFLOW_STATE_DIR) throw new Error("feature-3093-block-accept fixture: call isolate() before requiring it");
const F = require("../feature-2852-reset-allowance/fixture");
const A = require("../../lib/accept-sentinel-fixture");

const ROOT = F.ROOT;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3093ba-"));
fs.mkdirSync(path.join(TMP, "transcripts"));
fs.mkdirSync(path.join(TMP, "cache"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
process.env.RUN_ALL_CACHE_DIR = path.join(TMP, "cache");
const cleanup = () => fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

const SCOPE_CLI = path.join(ROOT, "bin", "workflow", "test-diff-scope");
const EVIDENCE_CLI = path.join(ROOT, "bin", "workflow", "run-tests-baseline-evidence");
const HANDLER = "hooks/workflow-mark/run-tests-accept-handler.js";
const NAME = "WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED";
const KIND = "run-tests-unrunnable";
const BLOCK_BASIS = "baseline-block-accepted";
const TEXT = "the base never observed these tests and the user accepts them";
const T_IN = "tests/t-in.js";
const T_OUT = "tests/t-out.js";
const T_UND = "tests/t-und.js";

const git = (dir, ...args) => {
  const r = spawnSync("git", ["-C", dir, "-c", "user.email=f3093@example.invalid", "-c", "user.name=f3093", ...args],
    { encoding: "utf8", timeout: 30000 });
  assert.strictEqual(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return String(r.stdout || "").trim();
};
const put = (dir, rel, body) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), body);
};
const commit = (dir, msg, files) => {
  for (const [rel, body] of Object.entries(files || {})) put(dir, rel, body);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", msg);
  return git(dir, "rev-parse", "HEAD");
};

const C0_FILES = {
  "package.json": "{\"name\":\"f3093\",\"private\":true}\n",
  "bin/lib/test-wrappers/node.js": "\"use strict\";\nmodule.exports = {};\n",
  "lib/in.js": "module.exports = 1;\n",
  "lib/out.js": "module.exports = 2;\n",
  "lib/und.js": "module.exports = 3;\n",
  "docs/in-spec.md": "# in spec\n",
  "docs/spec.md": "# spec\n",
  "docs/other.md": "# other\n",
  "docs/notes.md": "# notes\n",
  [T_IN]: "\"use strict\";\n// Tests: lib/in.js\nconst fs = require(\"fs\");\nconst path = require(\"path\");\nrequire(\"../lib/in.js\");\n" +
    "fs.readFileSync(path.join(__dirname, \"..\", \"docs\", \"in-spec.md\"), \"utf8\");\n",
  [T_OUT]: "\"use strict\";\n// Tests: lib/out.js\nconst fs = require(\"fs\");\nconst path = require(\"path\");\nrequire(\"../lib/out.js\");\n" +
    "fs.readFileSync(path.join(__dirname, \"..\", \"docs\", \"spec.md\"), \"utf8\");\n",
  [T_UND]: "\"use strict\";\n// Tests: lib/und.js\nrequire(process.env.LIB);\n",
};

let repoN = 0;
// repo({outOnFeature}) -> {dir, c0, cx, c1}. outOnFeature adds Cx (lib/out.js changed) on feature before C1.
// Each kind is built once and copied per call: under run-all.sh every git call also pays for the command guard.
const templates = {};
function repo(opts) {
  const kind = (opts || {}).outOnFeature ? "out-on-feature" : "plain";
  if (!templates[kind]) templates[kind] = buildRepo(path.join(TMP, `template-${kind}`), kind === "out-on-feature");
  const t = templates[kind];
  const dir = path.join(TMP, `repo-${++repoN}`);
  fs.cpSync(t.dir, dir, { recursive: true });
  return { dir, c0: t.c0, cx: t.cx, c1: t.c1 };
}
function buildRepo(dir, outOnFeature) {
  fs.mkdirSync(dir);
  gitInit(dir);
  // A developer's global core.fsmonitor would start one daemon per fixture repo.
  git(dir, "config", "core.fsmonitor", "false");
  git(dir, "symbolic-ref", "HEAD", "refs/heads/main");
  const c0 = commit(dir, "C0", C0_FILES);
  git(dir, "checkout", "-q", "-b", "feature");
  const cx = outOnFeature ? commit(dir, "Cx", { "lib/out.js": "module.exports = 20;\n" }) : null;
  const c1 = commit(dir, "C1", { "lib/in.js": "module.exports = 10;\n", "docs/notes.md": "# notes v2\n" });
  return { dir, c0, cx, c1 };
}
const mergeBase = (dir) => git(dir, "merge-base", "main", "HEAD");

// scopes(dir, paths) -> {path: {scope, digest, reason}} from the CLI at the current merge base.
function scopes(dir, paths) {
  const f = path.join(TMP, `paths-${++repoN}.txt`);
  fs.writeFileSync(f, paths.join("\n") + "\n");
  const r = spawnSync(process.execPath, [SCOPE_CLI, "--repo", dir, "--base", mergeBase(dir), "--paths-file", f],
    { encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, `test-diff-scope CLI (${SCOPE_CLI}) must run: rc=${r.status} ${r.error || ""} ${r.stderr}`);
  const out = {};
  for (const l of String(r.stdout).split(/\r?\n/).filter(Boolean)) {
    const [p, scope, digest, reason] = l.split("\t");
    out[p] = { scope, digest, reason };
  }
  for (const p of paths) assert.ok(out[p], `test-diff-scope printed a row for ${p}: ${r.stdout}`);
  return out;
}

// A 9-column classification line (#3093 S7). row: {path, cls, detail, obs, scope, digest}.
const tsvLine = (x) => [x.path, x.cls || "undetermined", x.detail || "unrunnable-at-base", "0", "[]",
  x.obs || "not-observed", "1", x.scope || "-", x.digest || "-"].join("\t");

const evidence = (args) => {
  const r = spawnSync(process.execPath, [EVIDENCE_CLI, ...args], { cwd: TMP, encoding: "utf8", timeout: 30000 });
  return { rc: r.status, out: String(r.stdout || ""), err: String(r.stderr || "") };
};
const ann = (key, value) => ({ kind: "step_annotation", step: "run_tests", key, value, provenance: "observed", origin: "run-tests-hook" });

let sidN = 0;
// failingRun(rows, opts) -> {sid, rc, err}: run_tests pending on a failing run of rows' paths, classified by
// `record` with the rows as 9-column lines (opts.head: the HEAD recorded; opts.extra: events before the run).
function failingRun(rows, opts) {
  const o = opts || {};
  const sid = `f3093ba-${++sidN}-${process.pid}`;
  F.seed(sid, [...F.completeRange("workflow_init", "run_tests"), ...(o.extra || []),
    { kind: "step_status", step: "run_tests", status: "pending", provenance: "observed", origin: "run-tests-hook" },
    ann("run_outcome", "fail"), ann("failing_tests", rows.map((x) => x.path)), ann("unrunnable_count", 0)]);
  const f = evidence(["failing", "--session", sid]);
  const m = /^SEQ=(\S+)/m.exec(f.out);
  assert.ok(m, `failing printed SEQ=: ${f.out} ${f.err}`);
  const file = path.join(TMP, `${sid}.tsv`);
  fs.writeFileSync(file, rows.map(tsvLine).join("\n") + "\n");
  const r = evidence(["record", "--session", sid, "--seq", m[1], "--classification", file, "--head", o.head || "c".repeat(40)]);
  return { sid, rc: r.rc, err: r.err };
}

// classified(dir, specs) -> rows with scope / digest from the CLI. specs: [{path, cls?, detail?, obs?}].
function classified(dir, specs) {
  const s = scopes(dir, specs.map((x) => x.path));
  return specs.map((x) => Object.assign({}, x, { scope: s[x.path].scope, digest: s[x.path].digest }));
}

function handle(sid, cmd, cwd) {
  const out = { info: [], unapplied: [] };
  const handled = F.need(HANDLER, "handle")({ cmd, sessionId: sid, repoCwd: cwd || TMP, toolCwd: cwd || TMP,
    pushMessage: (m) => out.info.push(String(m)), pushUnapplied: (m) => out.unapplied.push(String(m)),
    signalFatal: (m) => out.unapplied.push(String(m)) });
  return { handled, info: out.info.join("\n"), unapplied: out.unapplied.join("\n") };
}
const acceptLine = (o) => A.sentinelLine(NAME, "run_tests", KIND, Object.assign({ text: TEXT }, o || {}));
const accept = (sid, cwd) => handle(sid, acceptLine(), cwd);
const rt = (sid) => F.read(sid).steps.run_tests || {};

// gate(sid, dir, docsOnly) -> {blocked, reason} of run_tests in the commit gate's step scan.
function gate(sid, dir, docsOnly) {
  const ws = F.mod("hooks/workflow-state");
  const io = F.mod("hooks/workflow-state/state-io");
  const getSkippable = ws.getSkippableSteps || io.getSkippableSteps;
  const state = F.read(sid);
  const { collectIncompleteSteps } = F.mod("hooks/workflow-gate/commit-gate-steps.js");
  const r = collectIncompleteSteps({ state, commitSnapshot: null, sessionId: sid, repoDir: dir, docsOnly: docsOnly === true,
    isWip: false, skippable: getSkippable ? getSkippable(sid) : [] });
  return { blocked: r.incomplete.includes("run_tests"), reason: r.incompleteReasons.run_tests || "" };
}

module.exports = {
  F, A, ROOT, TMP, cleanup, BLOCK_BASIS, KIND, NAME, TEXT, T_IN, T_OUT, T_UND,
  git, put, commit, repo, mergeBase, scopes, classified, tsvLine, failingRun, ann, handle, acceptLine, accept, rt, gate,
};
