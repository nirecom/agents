#!/usr/bin/env node
"use strict";
// Tests: bin/check-plans-dir-isolation/main.js, bin/check-plans-dir-isolation/fixture-baseline.js
// Tags: TL2, bin, plans-dir-isolation, fixture-git-guard, baseline, workflow-off, scope:issue-specific
// #2450: the fixture git baseline — tree-mode counts, staged NEW lines, BASELINE-GROWN and the
// bootstrap, --write-baseline, and the WORKFLOW_OFF exit. The module set is copied into a throwaway
// repo per case, because main.js judges its own checkout; the copy's main.js is the CLI under test.
// TL3 gap (what this test does NOT catch):
// - the real WORKFLOW_OFF marker probe of a live session (the probe is injected here).
// Closest-to-action mitigation: the pre-commit hook runs the same main.js on every commit.
const { caseBegin, caseEnd, gitInit, isolate } = require("../lib/harness");

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
const SRC = path.join(ROOT, "bin", "check-plans-dir-isolation");
const MOD = "bin/check-plans-dir-isolation";
const BASE = "tests/fixture-git-baseline.tsv";
const F = "tests/bin/f.sh";
const UNG = "G-unguarded-git-C";
const restoreEnv = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2450-base-"));
after(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
  restoreEnv();
});

const SH = "#!/usr/bin/env bash";
const W1 = 'git -C "$R" add -A';
const W2 = 'git -C "$R" commit -m one';
const W3 = 'git -C "$R" tag v1';
// Fixture vocabulary from tests/bin/feat-2512-isolation-guard.sh: a hook run with no pin.
const EXEC_RO = 'node "$SCRIPT_CHECKOUT_ROOT/hooks/block-history-direct.js" </dev/null';

function git(repo, args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 60000 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

function put(repo, rel, lines) {
  const abs = path.join(repo, ...rel.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, lines.join("\n") + "\n");
}

const read = (repo, rel) => fs.readFileSync(path.join(repo, ...rel.split("/")), "utf8").replace(/\r\n/g, "\n");

// repo(tag, fLines) — a fixture repo carrying a copy of the classifier modules (never the baseline).
function repo(tag, fLines) {
  const d = path.join(TMP, tag);
  fs.mkdirSync(d);
  gitInit(d);
  for (const [k, v] of [["core.autocrlf", "false"], ["user.email", "t@example.com"], ["user.name", "t"]]) git(d, ["config", k, v]);
  fs.mkdirSync(path.join(d, MOD), { recursive: true });
  for (const name of fs.readdirSync(SRC)) {
    if (name.endsWith(".js")) fs.copyFileSync(path.join(SRC, name), path.join(d, MOD, name));
  }
  // residual-token.js requires this dependency-free module by a relative path.
  fs.mkdirSync(path.join(d, "hooks", "lib"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "hooks", "lib", "append-only-record-path.js"), path.join(d, "hooks", "lib", "append-only-record-path.js"));
  put(d, "README.md", ["fixture"]);
  if (fLines) put(d, F, [SH, ...fLines]);
  return d;
}

function commitAll(d) {
  git(d, ["add", "-A"]);
  git(d, ["commit", "-q", "-m", "fixture"]);
}

function cli(d, args) {
  const r = spawnSync(process.execPath, [path.join(d, MOD, "main.js"), ...args], { cwd: d, encoding: "utf8", timeout: 120000, env: process.env });
  if (r.error) throw r.error;
  return { rc: r.status, stdout: r.stdout || "", out: `${r.stdout}\n${r.stderr}` };
}

const has = (res, prefix, ...parts) =>
  res.stdout.split("\n").some((l) => l.startsWith(prefix) && parts.every((p) => l.includes(p)));

// baselined(tag, fLines) — repo whose baseline was written by --write-baseline and committed.
function baselined(tag, fLines) {
  const d = repo(tag, fLines);
  const w = cli(d, ["--write-baseline"]);
  assert.equal(w.rc, 0, `--write-baseline setup\n${w.out}`);
  commitAll(d);
  return d;
}

caseBegin("tree-mode-count-verdicts", "bin/check-plans-dir-isolation/fixture-baseline.js");
test("tree mode: within the baseline passes, one more fails, fewer or a gone path is stale info", () => {
  const d = baselined("tree", [W1, W2]);
  const same = cli(d, []);
  assert.equal(same.rc, 0, same.out);
  put(d, F, [SH, W1, W2, W3]);
  const over = cli(d, []);
  assert.equal(over.rc, 1, over.out);
  assert.ok(has(over, "G-over-baseline:", F, UNG, "3/2"), over.out);
  put(d, F, [SH, W1]);
  const fewer = cli(d, []);
  assert.equal(fewer.rc, 0, fewer.out);
  assert.ok(has(fewer, "N-baseline-stale", F), fewer.out);
  fs.rmSync(path.join(d, ...F.split("/")));
  const gone = cli(d, []);
  assert.equal(gone.rc, 0, gone.out);
  assert.ok(has(gone, "N-baseline-stale", F), gone.out);
});
caseEnd();

caseBegin("staged-new-line-verdicts", "bin/check-plans-dir-isolation/fixture-baseline.js");
test("staged: fix one and add one is a NEW line; a reorder passes; a new path fails", () => {
  const swap = baselined("staged-swap", [W1, W2]);
  put(swap, F, [SH, W3, W2]);
  git(swap, ["add", F]);
  const res = cli(swap, ["--staged"]);
  assert.equal(res.rc, 1, res.out);
  assert.ok(has(res, "G-new-line:", F, "tag v1"), res.out);

  const order = baselined("staged-order", [W1, W2]);
  put(order, F, [SH, W2, W1]);
  git(order, ["add", F]);
  const reordered = cli(order, ["--staged"]);
  assert.equal(reordered.rc, 0, reordered.out);

  const fresh = baselined("staged-path", [W1]);
  put(fresh, "tests/bin/g.sh", [SH, W2]);
  git(fresh, ["add", "tests/bin/g.sh"]);
  const added = cli(fresh, ["--staged"]);
  assert.equal(added.rc, 1, added.out);
  assert.ok(has(added, "G-", "tests/bin/g.sh"), added.out);
});
caseEnd();

caseBegin("baseline-grown-and-bootstrap", "bin/check-plans-dir-isolation/fixture-baseline.js");
test("staged: a grown baseline fails against HEAD's; with no baseline in HEAD it is the bootstrap", () => {
  const d = baselined("grown", [W1]);
  put(d, F, [SH, W1, W2]);
  const bumped = read(d, BASE).split("\n").map((l) => {
    const [p, axis, n] = l.split("\t");
    return p === F && axis === UNG ? `${p}\t${axis}\t${Number(n) + 1}` : l;
  });
  assert.notEqual(bumped.join("\n"), read(d, BASE), "the baseline row for f.sh must exist to be bumped");
  fs.writeFileSync(path.join(d, ...BASE.split("/")), bumped.join("\n"));
  git(d, ["add", F, BASE]);
  const grown = cli(d, ["--staged"]);
  assert.equal(grown.rc, 1, grown.out);
  assert.ok(has(grown, "G-baseline-grown", F), grown.out);

  const b = repo("bootstrap", [W1, W2]);
  commitAll(b);
  const w = cli(b, ["--write-baseline"]);
  assert.equal(w.rc, 0, w.out);
  put(b, F, [SH, "# touched", W1, W2]);
  git(b, ["add", F, BASE]);
  const boot = cli(b, ["--staged"]);
  assert.equal(boot.rc, 0, boot.out);
  assert.ok(has(boot, "N-baseline-bootstrap"), boot.out);
});
caseEnd();

caseBegin("write-baseline-shrink-only", "bin/check-plans-dir-isolation/main.js");
test("--write-baseline writes once, refuses growth, accepts a shrink", () => {
  const d = repo("write", [W1, W2]);
  const first = cli(d, ["--write-baseline"]);
  assert.equal(first.rc, 0, first.out);
  const written = read(d, BASE);
  assert.ok(written.split("\n").includes(`${F}\t${UNG}\t2`), written);
  put(d, F, [SH, W1, W2, W3]);
  const grow = cli(d, ["--write-baseline"]);
  assert.equal(grow.rc, 1, grow.out);
  assert.equal(read(d, BASE), written, "a refused growth leaves the baseline as it was");
  put(d, F, [SH, W1]);
  const shrink = cli(d, ["--write-baseline"]);
  assert.equal(shrink.rc, 0, shrink.out);
  assert.ok(read(d, BASE).split("\n").includes(`${F}\t${UNG}\t1`), read(d, BASE));
});
caseEnd();

caseBegin("write-baseline-usage-errors", "bin/check-plans-dir-isolation/main.js");
test("--write-baseline with --staged, --root or a file argument is a usage error", () => {
  const d = repo("usage", [W1]);
  const cases = [
    { name: "with --staged", args: ["--write-baseline", "--staged"] },
    { name: "with --root", args: ["--write-baseline", "--root", d] },
    { name: "with a file argument", args: ["--write-baseline", path.join(d, ...F.split("/"))] },
  ];
  for (const { name, args } of cases) {
    const res = cli(d, args);
    assert.equal(res.rc, 2, `${name}\n${res.out}`);
  }
  assert.equal(fs.existsSync(path.join(d, ...BASE.split("/"))), false, "no baseline is written on a usage error");
  const alone = cli(d, ["--write-baseline"]);
  assert.equal(alone.rc, 0, `the flag alone is accepted, so rc 2 above came from the combination\n${alone.out}`);
});
caseEnd();

// inproc(d, probe) — run() of the copy's main.js with an injected WORKFLOW_OFF probe.
function inproc(d, probe) {
  const { run } = require(path.join(d, MOD, "main.js"));
  let calls = 0;
  const chunks = { out: [], err: [] };
  const sink = (k) => ({ write: (c) => (chunks[k].push(String(c)), true) });
  const rc = run({ argv: [], probeWorkflowOff: () => (calls++, probe), stdout: sink("out"), stderr: sink("err") });
  return { rc, calls, stdout: chunks.out.join(""), stderr: chunks.err.join(""), out: chunks.out.join("") + chunks.err.join("") };
}

// overBaseline(tag) — tree mode with one fixture git violation over the baseline.
function overBaseline(tag) {
  const d = baselined(tag, [W1]);
  put(d, F, [SH, W1, W2]);
  return d;
}

const PROBE_CASES = [
  { name: "probe 0 bypasses the fixture git axes", probe: 0, rc: 0, err: /WORKFLOW_OFF session marker — fixture git guard bypassed/ },
  { name: "probe 2 keeps the violation", probe: 2, rc: 1, err: null },
  { name: "probe 3 keeps the violation and says so", probe: 3, rc: 1, err: /probe failed \(rc=3\) — fixture git guard still applied/ },
];

caseBegin("workflow-off-exit", "bin/check-plans-dir-isolation/main.js");
test("the WORKFLOW_OFF exit follows the probe result for the G- axes only", () => {
  PROBE_CASES.forEach(({ name, probe, rc, err }, i) => {
    const res = inproc(overBaseline(`probe-${i}`), probe);
    assert.equal(res.rc, rc, `${name}\n${res.out}`);
    assert.ok(res.calls >= 1, `${name}: the probe is consulted\n${res.out}`);
    if (err) assert.match(res.stderr, err, name);
  });

  const mixed = overBaseline("probe-mixed");
  put(mixed, "tests/hooks/bad.sh", [SH, EXEC_RO]);
  const keep = inproc(mixed, 0);
  assert.equal(keep.rc, 1, `the plans-dir axis is never bypassed\n${keep.out}`);
  assert.ok(keep.stdout.includes("STATE-UNPINNED"), keep.out);

  const clean = baselined("probe-clean", [W1]);
  const quiet = inproc(clean, 0);
  assert.equal(quiet.rc, 0, quiet.out);
  assert.equal(quiet.calls, 0, "no G- violation, no probe call");
});
caseEnd();
