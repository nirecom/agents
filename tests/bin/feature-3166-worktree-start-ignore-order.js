"use strict";
// Tests: bin/worktree-ignore-ensure, skills/worktree-start/SKILL.md
// Tags: feature-3166, worktree-start, ws-6, exclude, gitlink, step-order, contract, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap (what this test does NOT catch):
// - a live /worktree-start run by the model: this is a text contract on WS-6 plus a fixture run of the CLI.
// Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
// via bin/check-verification-gate.sh category: skill-orchestration.
//
// #3166: WS-6 registers the in-repo base in the target repo's exclude before `git worktree add`,
// so a plain `git add -A` in that repo never stages the new worktree as a gitlink.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SB = F.makeBase("f3166ws-");
const HOME = path.join(SB, "home");
const XDG = path.join(SB, "xdg");
const GLOBAL_CFG = path.join(SB, "global.gitconfig");
const SYSTEM_CFG = path.join(SB, "system.gitconfig");
const CONF = path.join(SB, "conf");
for (const d of [HOME, XDG, CONF]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(GLOBAL_CFG, "");
fs.writeFileSync(SYSTEM_CFG, "");
const PINS = { HOME, USERPROFILE: HOME, XDG_CONFIG_HOME: XDG, GIT_CONFIG_GLOBAL: GLOBAL_CFG, GIT_CONFIG_SYSTEM: SYSTEM_CFG,
  AGENTS_MAIN_ROOT: CONF };
const SAVED = Object.fromEntries(Object.keys(PINS).concat("WORKTREE_BASE_DIR").map((k) => [k, process.env[k]]));
Object.assign(process.env, PINS);
delete process.env.WORKTREE_BASE_DIR;
after(() => {
  for (const [k, v] of Object.entries(SAVED)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const CLI = F.rel("bin/worktree-ignore-ensure");
const SKILL = fs.readFileSync(F.rel("skills/worktree-start/SKILL.md"), "utf8");
const ENSURE_RE = /node "\$AGENTS_MAIN_ROOT\/bin\/worktree-ignore-ensure"((?: [^`\n]+)?)`/;

// The WS-6 range: from the `WS-6.` line up to the next `WS-<n>.` step line.
function ws6() {
  const lines = SKILL.split(/\r?\n/);
  const start = lines.findIndex((l) => /^WS-6\./.test(l));
  assert.ok(start !== -1, "SKILL.md has a WS-6 step");
  const rest = lines.slice(start + 1).findIndex((l) => /^WS-\d+[a-z]?\./.test(l));
  return lines.slice(start, rest === -1 ? undefined : start + 1 + rest).join("\n");
}

caseBegin("ws6-registers-target-repo-before-worktree-add", "skills/worktree-start/SKILL.md");
test("ws6-registers-target-repo-before-worktree-add", () => {
  const body = ws6();
  const m = ENSURE_RE.exec(body);
  assert.ok(m, `WS-6 calls bin/worktree-ignore-ensure: ${body}`);
  assert.equal(m[1].trim(), "--repo <repo>", `the call names the repo: ${m[0]}`);
  const add = body.indexOf("git worktree add");
  assert.ok(add !== -1, "WS-6 holds the git worktree add");
  assert.ok(m.index < add, "registration comes before git worktree add");
  assert.match(SKILL, /`<repo>\/\.claude\/worktrees`/, "<repo> is the repo whose in-repo base receives the worktree");
});
caseEnd();

caseBegin("ws6-cli-options-register-so-add-all-stages-no-gitlink", "bin/worktree-ignore-ensure");
test("ws6-cli-options-register-so-add-all-stages-no-gitlink", () => {
  assert.ok(fs.existsSync(CLI), "bin/worktree-ignore-ensure exists");
  const m = ENSURE_RE.exec(ws6());
  assert.ok(m, "fixture: WS-6 call found");
  const main = F.makeRepo(path.join(SB, "repo"));
  const args = m[1].trim().split(/\s+/).map((a) => (a === "<repo>" ? main : a));
  const r = F.runNode([CLI, ...args], { cwd: SB });
  assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
  const excl = path.join(main, ".git", "info", "exclude");
  assert.ok(fs.readFileSync(excl, "utf8").split(/\r?\n/).includes(".claude/worktrees/"), `registered: ${r.out}${r.err}`);
  F.git(["-C", main, "worktree", "add", "-q", "-b", "feature/x", path.join(main, ".claude", "worktrees", "x")]);
  F.git(["-C", main, "add", "-A"]);
  const staged = F.git(["-C", main, "ls-files", "-s"]).split(/\r?\n/).filter((l) => l.startsWith("160000"));
  assert.deepEqual(staged, [], "no gitlink staged by git add -A");
});
caseEnd();

// S8: the CLI also re-applies the global layer. Each fixture has its own XDG dir, global config,
// state root (the record) and plans dir, so no case sees another's files.
const { BLOCK_LINES, BEGIN } = require(F.rel("hooks/lib/repo-ignore/managed-block.js"));
const OLD_BLOCK = BLOCK_LINES.filter((l) => !l.includes(".claude/worktrees")).join("\n") + "\n";
const CURRENT_BLOCK = BLOCK_LINES.join("\n") + "\n";
const fwd = (p) => p.replace(/\\/g, "/");
let n = 0;
function layerFx(name) {
  const root = path.join(SB, `${name}-${++n}`);
  const fx = { root, xdg: path.join(root, "xdg"), state: path.join(root, "state"), plans: path.join(root, "plans"),
    cfg: path.join(root, "global.gitconfig") };
  for (const d of [path.join(fx.xdg, "git"), fx.state, fx.plans]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(fx.cfg, "");
  fx.def = path.join(fx.xdg, "git", "ignore");
  fx.record = path.join(fx.state, "global-ignore", "excludes-target.txt");
  fx.setTarget = (v) => fs.writeFileSync(fx.cfg, `[core]\n\texcludesFile = ${fwd(v)}\n`);
  const env = Object.assign({}, process.env, { XDG_CONFIG_HOME: fx.xdg, GIT_CONFIG_GLOBAL: fx.cfg, WORKFLOW_STATE_DIR: fx.state,
    WORKFLOW_PLANS_DIR: fx.plans });
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.WORKTREE_BASE_DIR;
  fx.run = (dir, nodeArgs = []) => F.runNode([...nodeArgs, CLI, "--repo", fwd(dir)], { cwd: root, env });
  return fx;
}
const writeStale = (f) => fs.writeFileSync(f, `user-line\n\n${OLD_BLOCK}`);
const isCurrent = (f) => {
  const body = fs.readFileSync(f, "utf8");
  return body.includes(CURRENT_BLOCK) && body.includes("user-line");
};
const readRec = (fx) => (fs.existsSync(fx.record) ? fs.readFileSync(fx.record, "utf8").trim() : null);
const REAPPLIED = /^worktree-ignore-ensure: re-applied agents-managed block to (.+) \((created|updated|appended)\)$/;
const notices = (out) => out.split(/\r?\n/).map((l) => REAPPLIED.exec(l)).filter(Boolean);
const warns = (err) => err.split(/\r?\n/).filter((l) => l.startsWith("WARN:"));
const resolveWarns = (err) => warns(err).filter((l) => /core\.excludesFile/.test(l));
const registered = (main) => fs.readFileSync(path.join(main, ".git", "info", "exclude"), "utf8").split(/\r?\n/).includes(".claude/worktrees/");
const FILE_WARN = /^WARN: worktree-ignore-ensure: (\S+) (.+): (corrupt|error) \(/;
const fileWarns = (err, role, file, status) => warns(err).map((l) => FILE_WARN.exec(l))
  .filter((m) => m && m[1] === role && F.samePath(m[2], file) && m[3] === status);

caseBegin("ws6-cli-reapplies-stale-global-layer-without-session-start", "bin/worktree-ignore-ensure");
test("ws6-cli-reapplies-stale-global-layer-without-session-start", () => {
  const fx = layerFx("stale");
  const target = path.join(fx.root, "conf-ignore");
  writeStale(fx.def);
  writeStale(target);
  fx.setTarget(target);
  const main = F.makeRepo(path.join(fx.root, "repo"));
  const r = fx.run(main);
  assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
  assert.ok(isCurrent(fx.def), `default file re-applied: ${r.out}${r.err}`);
  assert.ok(isCurrent(target), `core.excludesFile target re-applied: ${r.out}${r.err}`);
  const got = notices(r.out);
  assert.equal(got.length, 2, `one notice per file: ${r.out}`);
  for (const f of [fx.def, target]) assert.equal(got.filter((m) => F.samePath(m[1], f)).length, 1, `${f} named once: ${r.out}`);
  assert.ok(F.samePath(readRec(fx), target), `record updated: ${readRec(fx)}`);
  assert.deepEqual(resolveWarns(r.err), [], "a resolved value prints no resolve WARN");
  assert.equal(notices(fx.run(main).out).length, 0, "a second run over a current layer prints no notice");
});
caseEnd();

caseBegin("ws6-cli-none-resolve-silent", "bin/worktree-ignore-ensure");
test("ws6-cli-none-resolve-silent", () => {
  const fx = layerFx("none");
  writeStale(fx.def);
  const r = fx.run(F.makeRepo(path.join(fx.root, "repo")));
  assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
  assert.ok(isCurrent(fx.def), `default file re-applied: ${r.out}${r.err}`);
  assert.deepEqual(resolveWarns(r.err), [], "an unset core.excludesFile prints no resolve WARN");
});
caseEnd();

caseBegin("ws6-cli-skipped-resolve-silent", "bin/worktree-ignore-ensure");
test("ws6-cli-skipped-resolve-silent", () => {
  const fx = layerFx("skipped");
  const rec = path.join(fx.root, "rec-ignore");
  const other = path.join(fx.root, "other-ignore");
  writeStale(fx.def);
  writeStale(rec);
  writeStale(other);
  const before = fs.readFileSync(other, "utf8");
  fs.mkdirSync(path.dirname(fx.record), { recursive: true });
  fs.writeFileSync(fx.record, `${rec}\n`);
  fx.setTarget(other);
  const stub = path.join(fx.root, "zero-slice.js");
  fs.writeFileSync(stub, [
    `const d = require(${JSON.stringify(F.rel("hooks/lib/hook-deadline.js"))});`,
    "const orig = d.createDeadline;",
    "d.createDeadline = (o) => Object.assign({}, orig(o), { sliceMs: () => 0 });",
    "",
  ].join("\n"));
  const r = fx.run(F.makeRepo(path.join(fx.root, "repo")), ["-r", stub]);
  assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
  assert.equal(fs.readFileSync(other, "utf8"), before, "fixture: no resolve ran, so the target is untouched");
  assert.ok(isCurrent(fx.def), `the default file is re-applied: ${r.out}${r.err}`);
  assert.ok(isCurrent(rec), `the recorded target is re-applied: ${r.out}${r.err}`);
  assert.ok(F.samePath(readRec(fx), rec), "a skipped resolve keeps the record");
  assert.deepEqual(resolveWarns(r.err), [], "a skipped resolve prints no resolve line");
});
caseEnd();

caseBegin("ws6-cli-layers-fail-independently", "bin/worktree-ignore-ensure");
test("ws6-cli-layers-fail-independently", () => {
  const fx = layerFx("corrupt");
  const bad = `${BEGIN}\nno-end\n`;
  fs.writeFileSync(fx.def, bad);
  const target = path.join(fx.root, "conf-ignore");
  writeStale(target);
  fx.setTarget(target);
  const main = F.makeRepo(path.join(fx.root, "repo"));
  const r = fx.run(main);
  assert.equal(r.rc, 0, `corrupt default file: rc=${r.rc} err=${r.err}`);
  assert.equal(fs.readFileSync(fx.def, "utf8"), bad, "the corrupt file is left as it was");
  assert.equal(fileWarns(r.err, "default", fx.def, "corrupt").length, 1, `a WARN names the corrupt default file: ${r.err}`);
  assert.ok(isCurrent(target), `the core.excludesFile target is still re-applied: ${r.out}${r.err}`);
  assert.ok(registered(main), `the per-repo layer still registers: ${r.out}${r.err}`);
  const fx2 = layerFx("norepo");
  writeStale(fx2.def);
  const plain = path.join(fx2.root, "plain-dir");
  fs.mkdirSync(plain);
  const r2 = fx2.run(plain);
  assert.equal(r2.rc, 0, `non-repo: rc=${r2.rc} err=${r2.err}`);
  assert.ok(warns(r2.err).length >= 1, `a WARN for the non-repo: ${r2.err}`);
  assert.ok(isCurrent(fx2.def), `the global layer still runs for a non-repo: ${r2.out}${r2.err}`);
  assert.ok(!fs.existsSync(path.join(plain, ".git")), "nothing created in the non-repo dir");
});
caseEnd();

caseBegin("ws6-cli-relative-and-failed-resolve-warn", "bin/worktree-ignore-ensure");
test("ws6-cli-relative-and-failed-resolve-warn", () => {
  const fx = layerFx("relative");
  const relRec = path.join(fx.root, "rec-ignore");
  writeStale(fx.def);
  writeStale(relRec);
  fs.mkdirSync(path.dirname(fx.record), { recursive: true });
  fs.writeFileSync(fx.record, `${relRec}\n`);
  fs.writeFileSync(fx.cfg, "[core]\n\texcludesFile = rel-ignore\n");
  const r = fx.run(F.makeRepo(path.join(fx.root, "repo")));
  assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
  const rel = warns(r.err).filter((l) => /relative/.test(l));
  assert.equal(rel.length, 1, `one relative WARN: ${r.err}`);
  assert.ok(rel[0].includes("rel-ignore"), `the WARN carries the value: ${rel[0]}`);
  assert.ok(isCurrent(fx.def), `a relative value still re-applies the default file: ${r.out}${r.err}`);
  assert.ok(isCurrent(relRec), `a relative value still re-applies the recorded target: ${r.out}${r.err}`);
  assert.equal(readRec(fx), "", "a relative value empties the record");
  for (const d of [fx.root, fx.state]) assert.ok(!fs.existsSync(path.join(d, "rel-ignore")), `rel-ignore not created in ${d}`);
  const fx2 = layerFx("failed");
  const rec = path.join(fx2.root, "rec-ignore");
  const other = path.join(fx2.root, "other-ignore");
  writeStale(fx2.def);
  writeStale(rec);
  fs.writeFileSync(other, "user\n");
  fs.mkdirSync(path.join(fx2.state, "global-ignore", ".git"), { recursive: true });
  fs.writeFileSync(fx2.record, `${rec}\n`);
  fx2.setTarget(other);
  const r2 = fx2.run(F.makeRepo(path.join(fx2.root, "repo")));
  assert.equal(r2.rc, 0, `rc=${r2.rc} err=${r2.err}`);
  assert.ok(warns(r2.err).some((l) => l.includes("holds a .git entry")), `a WARN with the failed detail: ${r2.err}`);
  assert.ok(isCurrent(fx2.def), `the default file is applied before the failed resolve: ${r2.out}${r2.err}`);
  assert.ok(isCurrent(rec), `the recorded target is applied before the failed resolve: ${r2.out}${r2.err}`);
  assert.equal(fs.readFileSync(other, "utf8"), "user\n", "the unresolved target is untouched");
  assert.ok(F.samePath(readRec(fx2), rec), "a failed resolve keeps the record");
});
caseEnd();

caseBegin("ws6-cli-unwritable-file-warns-and-continues", "bin/worktree-ignore-ensure");
test("ws6-cli-unwritable-file-warns-and-continues", () => {
  const fx = layerFx("unwritable-default");
  fs.mkdirSync(fx.def);
  const target = path.join(fx.root, "conf-ignore");
  writeStale(target);
  fx.setTarget(target);
  const main = F.makeRepo(path.join(fx.root, "repo"));
  const r = fx.run(main);
  assert.equal(r.rc, 0, `rc=${r.rc} err=${r.err}`);
  assert.equal(fileWarns(r.err, "default", fx.def, "error").length, 1, `a WARN names the unwritable default file: ${r.err}`);
  assert.ok(fs.statSync(fx.def).isDirectory(), "the default path is left a directory");
  assert.ok(isCurrent(target), `the core.excludesFile target is still re-applied: ${r.out}${r.err}`);
  assert.ok(registered(main), `the per-repo layer still registers: ${r.out}${r.err}`);
  const dirTarget = (fx2) => {
    const t = path.join(fx2.root, "dir-ignore");
    fs.mkdirSync(t);
    return { t, intact: () => fs.statSync(t).isDirectory() && fs.readdirSync(t).length === 0 };
  };
  const orphanTarget = (fx2) => {
    const t = path.join(fx2.root, "missing", "ignore");
    return { t, intact: () => !fs.existsSync(path.dirname(t)) };
  };
  for (const [name, make] of [["dir", dirTarget], ["orphan", orphanTarget]]) {
    const fx2 = layerFx(`unwritable-${name}`);
    writeStale(fx2.def);
    const { t, intact } = make(fx2);
    fx2.setTarget(t);
    const main2 = F.makeRepo(path.join(fx2.root, "repo"));
    const r2 = fx2.run(main2);
    assert.equal(r2.rc, 0, `${name}: rc=${r2.rc} err=${r2.err}`);
    assert.equal(fileWarns(r2.err, "excludesFile", t, "error").length, 1, `${name}: a WARN names the unwritable target: ${r2.err}`);
    assert.ok(intact(), `${name}: nothing is made at or above the unwritable target`);
    assert.ok(isCurrent(fx2.def), `${name}: the default file is still re-applied: ${r2.out}${r2.err}`);
    assert.ok(registered(main2), `${name}: the per-repo layer still registers: ${r2.out}${r2.err}`);
  }
});
caseEnd();
