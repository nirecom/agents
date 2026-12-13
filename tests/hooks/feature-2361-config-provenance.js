"use strict";
// Tests: hooks/lib/config-provenance.js, hooks/lib/config-flag.js
// Tags: TL1, hooks, config-flag, config-provenance, get-config-var, linked-worktree, stderr, scope:issue-specific
// lang-check: ignore -- the expected Japanese warning text is functional test data
// #2361: a variable resolved from its default while the config .env is missing in a linked
// worktree gets one stderr warning (no path, no value). No warning for export / env-file, in a
// main worktree, outside git, or when the .env exists (then git never runs). The worktree
// judgment is cached per process. runCli warns in value / kind / block, never in verdict, and
// provenance:false silences it; stdout is byte-identical either way.
// Each probe runs in a fresh node child, so the per-process cache never crosses cases.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const REPO = path.resolve(__dirname, "..", "..");
const PROV = path.join(REPO, "hooks", "lib", "config-provenance.js");
const CFLAG = path.join(REPO, "hooks", "lib", "config-flag.js");

const restoreIsolation = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f2361-prov-"));
const NEUTRAL = path.join(ROOT, "cwd");
const MAIN = path.join(ROOT, "main");
// Names must not occur in the warning text itself ("linked worktree"), or the no-path check
// below would match the wording instead of a leaked path.
const LINKED = path.join(ROOT, "wt-noenv-q7");
const LINKED_ENV = path.join(ROOT, "wt-withenv-q7");
const PLAIN = path.join(ROOT, "plain");
for (const d of [NEUTRAL, MAIN, PLAIN]) fs.mkdirSync(d);
after(() => {
  restoreIsolation();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

function git(args) {
  const r = cp.spawnSync("git", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
}
gitInit(MAIN);
git(["-C", MAIN, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "init"]);
git(["-C", MAIN, "worktree", "add", "-q", "-b", "wt-a", LINKED]);
git(["-C", MAIN, "worktree", "add", "-q", "-b", "wt-b", LINKED_ENV]);
fs.writeFileSync(path.join(LINKED_ENV, ".env"), "CF_OTHER=1\n");

const WARN = (name) => `[get-config-var] WARNING: config の場所は linked worktree で .env が不在です; ${name} は default 値で解決されました\n`;

// Counts every child_process call made after the wrapper is installed (before the module loads).
const COUNTER = 'const cp=require("child_process");let n=0;' +
  'for(const f of ["spawn","spawnSync","exec","execSync","execFile","execFileSync","fork"]){const o=cp[f];cp[f]=function(...a){n++;return o.apply(this,a);};}';
const PROBE = COUNTER + 'const m=require(process.env.PV_MOD);const c=[];' +
  'for(const [k,s] of JSON.parse(process.env.PV_CALLS)){m.provenanceWarning(k,s);c.push(n);}' +
  'process.stdout.write(JSON.stringify(c));';
const CLI = 'const m=require(process.env.PV_MOD);m.runCli(JSON.parse(process.env.PV_ARGS));';

function child(code, root, extra) {
  const env = Object.assign({}, process.env, extra, { AGENTS_MAIN_ROOT: root });
  for (const k of ["CLAUDE_CODE_SESSION_ID", "CLAUDE_PROJECT_DIR", "GIT_DIR", "GIT_WORK_TREE", "CF_A", "CF_B", "CF_E"]) delete env[k];
  const r = cp.spawnSync(process.execPath, ["-e", code], { cwd: NEUTRAL, env, encoding: "utf8", timeout: 30000 });
  return { out: r.stdout, err: r.stderr, code: r.status };
}
const probe = (root, calls) => {
  const r = child(PROBE, root, { PV_MOD: PROV, PV_CALLS: JSON.stringify(calls) });
  let counts = null;
  try { counts = JSON.parse(r.out); } catch (_e) { /* counts stays null */ }
  return Object.assign(r, { counts });
};
const cli = (root, args, extra) => child(CLI, root, Object.assign({ PV_MOD: CFLAG, PV_ARGS: JSON.stringify(args) }, extra));
const loaded = (r) => assert.ok(Array.isArray(r.counts), `probe did not run: exit=${r.code} ${r.err.split("\n")[0]}`);

caseBegin("linked-worktree-without-env-warns-once-per-variable", "hooks/lib/config-provenance.js");
test("linked-worktree-without-env-warns-once-per-variable", () => {
  const r = probe(LINKED, [["CF_A", "default"]]);
  loaded(r);
  assert.strictEqual(r.err, WARN("CF_A"));
  assert.ok(!r.err.includes(ROOT) && !r.err.includes(path.basename(LINKED)), "the warning carries no path");
});
caseEnd();

caseBegin("judgment-cached-per-process", "hooks/lib/config-provenance.js");
test("judgment-cached-per-process", () => {
  const r = probe(LINKED, [["CF_A", "default"], ["CF_B", "default"]]);
  loaded(r);
  assert.strictEqual(r.err, WARN("CF_A") + WARN("CF_B"));
  assert.ok(r.counts[0] > 0, "the first call asks git");
  assert.strictEqual(r.counts[1], r.counts[0], "the second call reuses the cached judgment");
});
caseEnd();

caseBegin("no-warning-unless-default-source", "hooks/lib/config-provenance.js");
test("no-warning-unless-default-source", () => {
  const r = probe(LINKED, [["CF_A", "export"], ["CF_B", "env-file"]]);
  loaded(r);
  assert.strictEqual(r.err, "");
  assert.deepStrictEqual(r.counts, [0, 0], "no git call for a non-default source");
});
caseEnd();

caseBegin("no-warning-in-main-worktree-or-outside-git", "hooks/lib/config-provenance.js");
test("no-warning-in-main-worktree-or-outside-git", () => {
  for (const [label, root] of [["main worktree", MAIN], ["non-git dir", PLAIN]]) {
    const r = probe(root, [["CF_A", "default"]]);
    loaded(r);
    assert.strictEqual(r.err, "", `${label}: no warning`);
  }
});
caseEnd();

caseBegin("env-present-no-warning-no-git", "hooks/lib/config-provenance.js");
test("env-present-no-warning-no-git", () => {
  const r = probe(LINKED_ENV, [["CF_A", "default"]]);
  loaded(r);
  assert.strictEqual(r.err, "");
  assert.deepStrictEqual(r.counts, [0], "an existing .env decides without git");
  const noGit = child(PROBE, LINKED_ENV, { PV_MOD: PROV, PV_CALLS: '[["CF_A","default"]]', PATH: path.dirname(process.execPath) });
  assert.strictEqual(noGit.code, 0, noGit.err);
  assert.strictEqual(noGit.err, "");
});
caseEnd();

caseBegin("run-cli-warns-in-value-kind-block-not-verdict", "hooks/lib/config-flag.js");
test("run-cli-warns-in-value-kind-block-not-verdict", () => {
  const rows = [
    ["value", { mode: "value", name: "CF_A", defaultValue: "dflt", repoRoot: "" }, WARN("CF_A")],
    ["kind", { mode: "kind", name: "CF_A", defaultValue: "off", repoRoot: "" }, WARN("CF_A")],
    ["block", { mode: "block", name: "CF_A=on CF_E", repoRoot: "" }, WARN("CF_A") + WARN("CF_E")],
  ];
  for (const [label, args, want] of rows) {
    const on = cli(LINKED, args);
    const off = cli(LINKED, Object.assign({}, args, { provenance: false }));
    const ctl = cli(LINKED_ENV, args);
    assert.strictEqual(on.err, want, `${label}: one warning line per default-resolved variable`);
    assert.strictEqual(off.err, "", `${label}: provenance:false is silent`);
    assert.strictEqual(on.out, ctl.out, `${label}: stdout byte-identical with and without the warning`);
    assert.strictEqual(on.code, ctl.code, `${label}: exit code unchanged`);
  }
  const block = cli(LINKED, rows[2][1]);
  assert.match(block.out, /^@@config-block v1 begin\n/, "block mode writes the block");
  const verdict = cli(LINKED, { mode: "verdict", name: "CF_A", defaultValue: "off", repoRoot: "" });
  assert.strictEqual(verdict.out, "OFF");
  assert.strictEqual(verdict.err, "", "verdict mode (bin/confirm-off) never warns");
});
caseEnd();
