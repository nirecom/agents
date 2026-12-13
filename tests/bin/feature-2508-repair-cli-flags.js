"use strict";
// Tests: bin/vscode-cc-repair/cli.js, bin/vscode-cc-repair/launch-config.js
// Tags: TL2, bin, vscode, prune, config-block, cli-flags, scope:issue-specific
// #2508 S4/S5: --config-var (repeatable) writes the config block first, before the patch and
// prune reports; a bad spec, --prune-incremental without --prune-stub-sessions, and
// --launch-folder without --prune-incremental (or with a bad path) exit 2 touching nothing;
// incremental runs add one prune-mode line before the summary; a run without the new flags
// writes no block, no prune-mode line and no stamp. With --config-var given, a missing
// config-flag.js fails closed (exit 2, one stderr line, no block, no patch, no prune).
// TL3 gap: the real VS Code extension bundle and the real ~/.claude tree (fixture-approximated).
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const restoreIsolation = isolate();
const X = require("../lib/vscode-cc-repair-fixture");
after(() => {
  restoreIsolation();
  X.cleanup();
});

const extBytes = (env) => fs.readFileSync(path.join(env.ext, X.EXT_DIR, "extension.js"), "utf8");

caseBegin("bad-flag-combinations-exit-2-touching-nothing", "bin/vscode-cc-repair/cli.js");
test("bad-flag-combinations-exit-2-touching-nothing", () => {
  const env = X.mkEnv("exit2", X.BODY_FALSY);
  const folder = path.join(env.dir, "launch");
  fs.mkdirSync(folder);
  const before = extBytes(env);
  const good = X.run(env, X.incArgs(env).concat(["--launch-folder", folder, "--config-var", "CF_A"]));
  assert.notStrictEqual(good.code, 2, `the valid combination is accepted: ${good.err}`);
  fs.writeFileSync(path.join(env.ext, X.EXT_DIR, "extension.js"), before);
  fs.rmSync(path.dirname(X.stampPath(env)), { recursive: true, force: true });
  const rows = [
    ["--prune-incremental without --prune-stub-sessions", ["--prune-incremental"]],
    ["--launch-folder without --prune-incremental", X.pruneArgs(env).concat(["--launch-folder", folder])],
    ["--launch-folder relative", X.incArgs(env).concat(["--launch-folder", "launch"])],
    ["--launch-folder with ..", X.incArgs(env).concat(["--launch-folder", [folder, "..", "launch"].join(path.sep)])],
    ["--launch-folder missing dir", X.incArgs(env).concat(["--launch-folder", path.join(env.dir, "nope")])],
    ["--config-var bad default", ["--config-var", "CF_A=x;y"]],
    ["--config-var bad name", ["--config-var", "1CF"]],
    ["--config-var bad escape", ["--config-var", "CF_A=%G1"]],
  ];
  for (const [label, args] of rows) {
    const r = X.run(env, args);
    assert.strictEqual(r.code, 2, `${label}: exit 2 (got ${r.code})`);
    assert.doesNotMatch(r.out, /^@@config-block/m, `${label}: no block written`);
    assert.strictEqual(extBytes(env), before, `${label}: extension untouched`);
    assert.strictEqual(X.stampText(env), null, `${label}: no stamp written`);
  }
});
caseEnd();

caseBegin("config-var-block-comes-first", "bin/vscode-cc-repair/launch-config.js");
test("config-var-block-comes-first", () => {
  const env = X.mkEnv("block-first");
  fs.writeFileSync(path.join(env.cfg, ".env"), "CF_B=off\n");
  const r = X.run(env, X.pruneArgs(env).concat(["--config-var", "CF_A=%27v%0A", "--config-var", "CF_B", "--config-var", "CF_C"]), { CF_A: undefined, CF_B: undefined, CF_C: "on" });
  assert.strictEqual(r.code, 0, r.err);
  const ls = X.lines(r.out);
  assert.deepStrictEqual(ls.slice(0, 5), [
    "@@config-block v1 begin",
    "var CF_A unrecognized =%27v%0A",
    "var CF_B off =off",
    "var CF_C on =on",
    "@@config-block v1 end 3",
  ]);
  assert.ok(ls.slice(5).some((l) => /^prune-summary: /.test(l)), "the prune report follows the block");
  assert.strictEqual(ls.filter((l) => l.startsWith("@@config-block")).length, 2, "exactly one block");
  assert.doesNotMatch(r.err, /\[get-config-var\] WARNING/, "the repair path never writes the provenance warning");
});
caseEnd();

caseBegin("no-new-flags-no-block-no-mode-line-no-stamp", "bin/vscode-cc-repair/cli.js");
test("no-new-flags-no-block-no-mode-line-no-stamp", () => {
  const env = X.mkEnv("plain");
  const r = X.run(env, X.pruneArgs(env));
  assert.strictEqual(r.code, 0, r.err);
  assert.doesNotMatch(r.out, /^@@config-block/m);
  assert.doesNotMatch(r.out, /^prune-mode:/m);
  assert.strictEqual(X.stampText(env), null, "an explicit prune run never writes the stamp");
  const inc = X.run(env, X.incArgs(env));
  assert.strictEqual(inc.code, 0, inc.err);
  const ls = X.lines(inc.out);
  const mode = ls.findIndex((l) => l.startsWith("prune-mode: "));
  const summary = ls.findIndex((l) => l.startsWith("prune-summary: "));
  assert.ok(X.modeLine(inc.out), `prune-mode line has the S5 shape: ${inc.out}`);
  assert.strictEqual(mode, summary - 1, "prune-mode sits right before the summary line");
});
caseEnd();

// The existing modes keep their stdout byte for byte: a patch-only run and a
// --prune-stub-sessions run without the new flags, against a baseline built from the fixture.
caseBegin("existing-modes-stdout-byte-identical", "bin/vscode-cc-repair/cli.js");
test("existing-modes-stdout-byte-identical", () => {
  const env = X.mkEnv("baseline", X.BODY_FALSY);
  const id = "11111111-2222-4333-8444-555555555555";
  const lone = "aaaaaaaa-2222-4333-8444-555555555555";
  X.session(path.join(env.projects, "r"), id, "real");
  X.session(path.join(env.projects, "s"), id, "stub");
  X.session(path.join(env.projects, "s"), lone, "stub"); // a lone stub (group of one) is not reported
  const counts = (v) => `literal=1 falsy=${v === "falsy" ? 1 : 0} truthy=${v === "truthy" ? 1 : 0} dynamic=1 unsupported=0 unknown=0 key=2 anchor=1 anchor-value=${v}`;
  const patch = X.run(env, []);
  assert.strictEqual(patch.code, 0, patch.err);
  assert.strictEqual(patch.out, [
    `root: ${env.ext}`,
    `patched  ${X.EXT_DIR}  ${counts("falsy")} backup=created`,
    "summary: roots=1 dirs=1 patched=1 already=0 absent=0 would-patch=0 refused=0 failed=0",
    "",
  ].join("\n"));
  const prune = X.run(env, X.pruneArgs(env));
  assert.strictEqual(prune.code, 0, prune.err);
  const f = (dir, sid) => path.join(dir, `${sid}.jsonl`);
  assert.strictEqual(prune.out, [
    `root: ${env.ext}`,
    `already  ${X.EXT_DIR}  ${counts("truthy")}`,
    "summary: roots=1 dirs=1 patched=0 already=1 absent=0 would-patch=0 refused=0 failed=0",
    `prune-root: ${env.projects}`,
    `pruned  ${f("s", id)}  via=${f("r", id)} backup=${id}.jsonl.bak real-copies=1`,
    "prune-summary: prune-roots=1 scanned=3 groups=1 pruned=1 would-prune=0 kept=0 changed=0 unreadable=0 unclassified=0 scan-errors=0 failed=0",
    "",
  ].join("\n"));
});
caseEnd();

caseBegin("missing-config-flag-fails-closed-exit-2", "bin/vscode-cc-repair/launch-config.js");
test("missing-config-flag-fails-closed-exit-2", () => {
  const env = X.mkEnv("no-lib", X.BODY_FALSY);
  const before = extBytes(env);
  const copy = path.join(env.dir, "checkout", "bin", "vscode-cc-repair");
  fs.cpSync(path.join(X.REPO, "bin", "vscode-cc-repair"), copy, { recursive: true });
  assert.ok(fs.existsSync(path.join(copy, "launch-config.js")), "launch-config.js exists in the checkout");
  const id = "11111111-2222-4333-8444-555555555555";
  X.session(path.join(env.projects, "r"), id, "real");
  const stub = X.session(path.join(env.projects, "s"), id, "stub");
  const r = require("node:child_process").spawnSync(process.execPath, [path.join(copy, "index.js"), "--extensions-dir", env.ext, "--config-var", "CF_A"].concat(X.incArgs(env)), {
    cwd: X.NEUTRAL, encoding: "utf8", timeout: 60000,
    env: Object.assign({}, process.env, { HOME: env.home, USERPROFILE: env.home, AGENTS_MAIN_ROOT: env.cfg }),
  });
  assert.strictEqual(r.status, 2, `specs cannot be validated: exit 2 (got ${r.status}) ${r.stderr}`);
  assert.doesNotMatch(r.stdout, /^@@config-block/m, "no block without config-flag.js");
  assert.doesNotMatch(r.stdout, /^(root|summary|patched|prune-root|prune-mode|prune-summary):? /m, `no patch or prune output: ${r.stdout}`);
  assert.strictEqual(extBytes(env), before, "extension untouched");
  assert.ok(fs.existsSync(stub), "no prune");
  assert.strictEqual(X.stampText(env), null, "no stamp written");
  assert.strictEqual(r.stderr.split(/\r?\n/).filter(Boolean).length, 1, `one stderr line: ${r.stderr}`);
});
caseEnd();
