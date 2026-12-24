"use strict";
// Tests: bin/vscode-cc-repair/prune/temp-project-dirs.js, bin/vscode-cc-repair/prune.js, bin/vscode-cc-repair/prune/incremental.js
// Tags: TL2, bin, vscode, prune, scope:issue-specific, temp-dir-exclusion
// #2508: depth-1 session-store dirs derived from the OS temp directory are left out of the full
// and incremental scans, except the one --launch-folder resolves to. CLI cases point the child's
// temp dir at a fixture dir beside the fake home, because a temp root above home is ignored.
// TL3 gap: the real ~/.claude/projects tree after a reboot (timing and names, measured by hand).
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const restoreIsolation = isolate();
const X = require("../lib/vscode-cc-repair-fixture");
const { encodeCwd } = require(path.join(X.REPO, "hooks", "lib", "transcript-paths.js"));
after(() => {
  restoreIsolation();
  X.cleanup();
});

const MODULE = path.join(X.REPO, "bin", "vscode-cc-repair", "prune", "temp-project-dirs.js");
const load = () => require(MODULE);
const same = (p) => p;
const boom = () => { throw new Error("ENOENT: injected"); };

const WH = String.raw`C:\Users\u`;
const WT = String.raw`C:\Users\u\AppData\Local\Temp`;
const WL = String.raw`C:\Users\u\AppData\Local`;
const W = "c--users-u-appdata-local-temp";
const longName = (p) => p.replace("LONGNA~1", "longname-user");
const macReal = (p) => (/^\/(var|tmp)(\/|$)/.test(p) ? `/private${p}` : p);
const MAC_FIXED = ["-tmp", "-private-tmp"];
const NIX_FIXED = ["-tmp", "-var-tmp"];

// rows: [label, options, expected prefixes (order-free)]
const win = (tmpdir, extra) => Object.assign({ platform: "win32", tmpdir, env: {}, home: WH, realpath: same }, extra);
const mac = (tmpdir, extra) => Object.assign({ platform: "darwin", tmpdir, env: {}, home: "/Users/u", realpath: same }, extra);
const nix = (tmpdir, extra) => Object.assign({ platform: "linux", tmpdir, env: {}, home: "/home/u", realpath: same }, extra);
const PREFIX_ROWS = {
  win32: [
    ["tmpdir and LOCALAPPDATA\\Temp dedupe", win(WT, { env: { LOCALAPPDATA: WL } }), [W]],
    ["distinct tmpdir and LOCALAPPDATA", win("D:\\scratch", { env: { LOCALAPPDATA: WL } }), ["d--scratch", W]],
    ["8.3 name expanded by realpath", win(String.raw`C:\Users\LONGNA~1\AppData\Local\Temp`, { env: { LOCALAPPDATA: String.raw`C:\Users\LONGNA~1\AppData\Local` }, home: String.raw`C:\Users\longname-user`, realpath: longName }), ["c--users-longna-1-appdata-local-temp", "c--users-longname-user-appdata-local-temp"]],
    ["trailing separator", win(`${WT}\\`), [W]],
    ["throwing realpath", win(WT, { env: { LOCALAPPDATA: WL }, realpath: boom }), [W]],
    ["empty tmpdir, no LOCALAPPDATA", win(""), []],
    ["empty LOCALAPPDATA", win(WT, { env: { LOCALAPPDATA: "" } }), [W]],
    ["drive root ignored", win("C:\\"), []],
    ["home ignored", win(WH), []],
    ["home ignored case-insensitively", win(WH.toLowerCase()), []],
    ["ancestor of home ignored", win("C:\\Users"), []],
    ["name prefix of home is not an ancestor", win(WH, { home: String.raw`C:\Users\user` }), ["c--users-u"]],
    ["realpath landing on home is dropped", win("C:\\link", { realpath: () => WH }), ["c--link"]],
  ],
  darwin: [
    ["tmpdir, /tmp, /private/tmp and realpaths", mac("/var/folders/ab/T/", { realpath: macReal }), ["-var-folders-ab-t", "-private-var-folders-ab-t", ...MAC_FIXED]],
    ["throwing realpath", mac("/var/folders/ab/T/", { realpath: boom }), ["-var-folders-ab-t", ...MAC_FIXED]],
    ["empty tmpdir", mac(""), MAC_FIXED],
    ["fs root ignored", mac("/"), MAC_FIXED],
    ["home ignored", mac("/Users/u/"), MAC_FIXED],
    ["ancestor of home ignored", mac("/Users"), MAC_FIXED],
  ],
  linux: [
    ["tmpdir equals /tmp dedupe", nix("/tmp"), NIX_FIXED],
    ["custom tmpdir with trailing slash", nix("/scratch/me/"), ["-scratch-me", ...NIX_FIXED]],
    ["LOCALAPPDATA not used", nix("", { env: { LOCALAPPDATA: "/x" } }), NIX_FIXED],
    ["throwing realpath", nix("/scratch", { realpath: boom }), ["-scratch", ...NIX_FIXED]],
    ["realpath expansion", nix("/scratch", { realpath: (p) => (p === "/scratch" ? "/mnt/scratch" : p) }), ["-scratch", "-mnt-scratch", ...NIX_FIXED]],
    ["fs root ignored", nix("/"), NIX_FIXED],
    ["home ignored", nix("/home/u"), NIX_FIXED],
    ["ancestor of home ignored", nix("/home"), NIX_FIXED],
    ["/tmp above home ignored", nix("", { home: "/tmp/h/home" }), ["-var-tmp"]],
    ["name prefix of home is not an ancestor", nix("/home/u", { home: "/home/user" }), ["-home-u", ...NIX_FIXED]],
    ["posix comparison keeps case", nix("/home/u".toUpperCase()),["-home-u", ...NIX_FIXED]],
  ],
};

caseBegin("temp-dir-prefixes-per-platform", "bin/vscode-cc-repair/prune/temp-project-dirs.js");
for (const [platform, rows] of Object.entries(PREFIX_ROWS)) {
  for (const [label, options, expected] of rows) {
    test(`temp-dir-prefixes ${platform}: ${label}`, () => {
      const got = load().tempDirPrefixes(options);
      assert.deepStrictEqual([...got].sort(), [...expected].sort());
    });
  }
}
test("temp-dir-prefixes: no options and undefined tmpdir do not throw", () => {
  const { tempDirPrefixes } = load();
  assert.ok(Array.isArray(tempDirPrefixes()));
  assert.ok(Array.isArray(tempDirPrefixes({ platform: "linux", tmpdir: undefined, env: {}, home: "/home/u" })));
});
caseEnd();

// rows: [name, prefixes, expected]
const NAME_ROWS = [
  [`${W}-tl3-x`, [W], true],
  ["C--Users-u-AppData-Local-Temp-tl3-x", [W], true],
  [W, [W], true],
  ["-private-tmp-x", ["-tmp", "-private-tmp"], true],
  ["c--work-proj", [W], false],
  ["-home-u-tmp-tool", ["-tmp"], false],
  ["-tmpfoo-x", ["-tmp"], false],
  ["c--users-u-appdata-local-temporary-x", [W], false],
  [`${W}-tl3-x`, [], false],
];

caseBegin("is-temp-project-name-table", "bin/vscode-cc-repair/prune/temp-project-dirs.js");
for (const [name, prefixes, expected] of NAME_ROWS) {
  test(`is-temp-project-name ${name} against [${prefixes}] -> ${expected}`, () => {
    assert.strictEqual(load().isTempProjectName(name, prefixes), expected);
  });
}
caseEnd();

// tmpEnv(tag) -> env whose child temp dir is <dir>/tmp; the projects root sits inside it, so
// every CLI case also shows that the root itself is never excluded.
function tmpEnv(tag) {
  const env = X.mkEnv(tag);
  env.tmp = path.join(fs.realpathSync.native(env.dir), "tmp");
  env.projects = path.join(env.tmp, "projects");
  fs.mkdirSync(env.projects, { recursive: true });
  env.vars = { TMPDIR: env.tmp, TMP: env.tmp, TEMP: env.tmp, LOCALAPPDATA: path.join(env.dir, "localappdata") };
  return env;
}
const sid = () => crypto.randomUUID();
const inStore = (env, dirName, id, kind) => X.session(path.join(env.projects, dirName), id, kind);
const tempName = (env, leaf) => encodeCwd(path.join(env.tmp, leaf || "tl3-x"));
function ageTree(dir, ms) {
  for (const n of fs.readdirSync(dir)) X.age(path.join(dir, n), ms);
  X.age(dir, ms);
}
const old = () => Date.now() - 2 * X.HOUR;
function run(env, args, vars) {
  const r = X.run(env, args, vars || env.vars);
  assert.strictEqual(r.code, 0, r.err);
  return r.out;
}
function primed(tag) {
  const env = tmpEnv(tag);
  run(env, X.incArgs(env));
  assert.ok(X.rootEntry(env), "the priming run writes the stamp");
  return env;
}
function incRun(env, mode, extra) {
  const out = run(env, X.incArgs(env).concat(extra || []));
  const m = X.modeLine(out);
  assert.ok(m && m.mode === mode, `expected a ${mode} run: ${out}`);
  return Object.assign(m, { out });
}
const scannedOf = (out) => Number((/^prune-summary: .* scanned=(\d+) /m.exec(out) || [])[1]);
// trio(env) -> a real copy, an ordinary stub and a temp-derived stub of one session.
function trio(env) {
  const id = sid();
  inStore(env, "real-home", id, "real");
  return { ordinary: inStore(env, "ordinary-proj", id, "stub"), temp: inStore(env, tempName(env), id, "stub") };
}
function assertExcluded(t, out) {
  assert.ok(fs.existsSync(t.temp), `the temp-derived dir's stub is kept: ${out}`);
  assert.ok(X.displaced(t.ordinary), `the ordinary dir's stub is still displaced: ${out}`);
  assert.strictEqual(scannedOf(out), 2, `temp-derived files are not counted: ${out}`);
  assert.match(out, / scan-errors=0 /);
}

caseBegin("full-prune-skips-temp-derived-dirs", "bin/vscode-cc-repair/prune.js");
test("full-prune-skips-temp-derived-dirs", () => {
  const env = tmpEnv("full");
  const t = trio(env);
  assertExcluded(t, run(env, X.pruneArgs(env)));
});
caseEnd();

caseBegin("incremental-full-fallback-skips-temp-derived-dirs", "bin/vscode-cc-repair/prune/incremental.js");
test("incremental-full-fallback-skips-temp-derived-dirs", () => {
  const env = tmpEnv("fallback");
  const t = trio(env);
  const m = incRun(env, "full");
  assertExcluded(t, m.out);
  assert.ok(X.rootEntry(env), "the stamp is written");
});
caseEnd();

caseBegin("incremental-skips-temp-derived-dirs", "bin/vscode-cc-repair/prune/incremental.js");
test("incremental-skips-temp-derived-dirs", () => {
  const env = primed("incremental");
  const [a, b] = [sid(), sid()];
  inStore(env, "real-home", a, "real");
  inStore(env, "real-home", b, "real");
  ageTree(path.join(env.projects, "real-home"), old());
  const temp = inStore(env, tempName(env), a, "stub");
  const ordinary = inStore(env, "ordinary-proj", b, "stub");
  const m = incRun(env, "incremental");
  assert.ok(fs.existsSync(temp), `the temp-derived dir's new stub is kept: ${m.out}`);
  assert.ok(X.displaced(ordinary), `the ordinary dir's new stub is displaced: ${m.out}`);
  assert.strictEqual(m.changedDirs, 1, `only the ordinary dir counts as changed: ${m.out}`);
  assert.strictEqual(scannedOf(m.out), 2, `the ordinary stub and its real copy only: ${m.out}`);
});
caseEnd();

// launchSetup(env) -> a plain folder under the child's temp dir and its session-store dir name.
function launchSetup(env) {
  const folder = path.join(env.tmp, "launch-proj");
  fs.mkdirSync(folder);
  return { folder, name: encodeCwd(fs.realpathSync.native(folder)) };
}

caseBegin("launch-folder-dir-not-excluded-in-full-mode", "bin/vscode-cc-repair/prune/incremental.js");
test("launch-folder-dir-not-excluded-in-full-mode", () => {
  const env = tmpEnv("launch-full");
  const { folder, name } = launchSetup(env);
  const t = trio(env);
  const launchStub = inStore(env, name, path.basename(t.temp, ".jsonl"), "stub");
  const m = incRun(env, "full", ["--launch-folder", folder]);
  assert.ok(X.displaced(launchStub), `the launch folder's dir is scanned: ${m.out}`);
  assert.ok(X.displaced(t.ordinary), m.out);
  assert.ok(fs.existsSync(t.temp), `another temp-derived dir stays excluded: ${m.out}`);
  assert.strictEqual(scannedOf(m.out), 3, `real copy, ordinary stub, launch stub: ${m.out}`);
});
caseEnd();

caseBegin("launch-folder-dir-not-excluded-in-incremental-mode", "bin/vscode-cc-repair/prune/incremental.js");
test("launch-folder-dir-not-excluded-in-incremental-mode", () => {
  const env = primed("launch-inc");
  const { folder, name } = launchSetup(env);
  const id = sid();
  inStore(env, "real-home", id, "real");
  const launchStub = inStore(env, name, id, "stub");
  for (const d of ["real-home", name]) ageTree(path.join(env.projects, d), old());
  const temp = inStore(env, tempName(env), id, "stub");
  const m = incRun(env, "incremental", ["--launch-folder", folder]);
  assert.strictEqual(m.launchDir, "found", m.out);
  assert.ok(X.displaced(launchStub), `the unchanged launch dir's stub is displaced: ${m.out}`);
  assert.ok(fs.existsSync(temp), `another temp-derived dir stays excluded: ${m.out}`);
  assert.strictEqual(scannedOf(m.out), 2, `launch stub and its real copy only: ${m.out}`);
});
caseEnd();

// The control run moves the child's temp dir elsewhere, proving the fixture is a real prune case.
function assertRealOnlyInTemp(env, stub, out) {
  assert.ok(fs.existsSync(stub), `a real copy in an excluded dir justifies no displacement: ${out}`);
  const other = path.join(env.dir, "other-tmp");
  fs.mkdirSync(other);
  run(env, X.pruneArgs(env), Object.assign({}, env.vars, { TMPDIR: other, TMP: other, TEMP: other }));
  assert.ok(X.displaced(stub), "control: once that dir is not temp-derived the stub is displaced");
}

caseBegin("real-copy-in-temp-dir-only-full", "bin/vscode-cc-repair/prune.js");
test("real-copy-in-temp-dir-only-full", () => {
  const env = tmpEnv("real-temp-full");
  const id = sid();
  inStore(env, tempName(env), id, "real");
  const stub = inStore(env, "ordinary-proj", id, "stub");
  assertRealOnlyInTemp(env, stub, run(env, X.pruneArgs(env)));
});
caseEnd();

caseBegin("real-copy-in-temp-dir-only-incremental", "bin/vscode-cc-repair/prune/incremental.js");
test("real-copy-in-temp-dir-only-incremental", () => {
  // 1 stub name takes the lstat lookup, 4 take the readdir index.
  for (const count of [1, 4]) {
    const env = primed(`real-temp-inc-${count}`);
    const ids = Array.from({ length: count }, sid);
    for (const id of ids) inStore(env, tempName(env), id, "real");
    ageTree(path.join(env.projects, tempName(env)), old());
    const stubs = ids.map((id) => inStore(env, "ordinary-proj", id, "stub"));
    const m = incRun(env, "incremental");
    assert.strictEqual(m.searched, count, m.out);
    assert.strictEqual(scannedOf(m.out), count, `excluded copies are not counted: ${m.out}`);
    for (const stub of stubs) assert.ok(fs.existsSync(stub), `M=${count}: kept: ${m.out}`);
    assertRealOnlyInTemp(env, stubs[0], m.out);
  }
});
caseEnd();
