"use strict";
// tests/skills/feature-3331-drivers-upkeep.js
// Tests: skills/save-research/scripts/save-research-driver.js, skills/supervisor-report/scripts/supervisor-report-driver.js, skills/update-infrastructure/scripts/update-infrastructure-driver.js
// Tags: TL2, save-research, supervisor-report, update-infrastructure, skill-driver, directive-output, scope:issue-specific, issue-3331
// #3331: the single-call upkeep skills as driver output. The other six are in feature-3331-drivers-upkeep-*.js.
// TL3 gap (what this test does NOT catch): a live session writing the texts, and the real sibling repositories.
// Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("./feature-3331-drivers/harness");
const { makeParts, assertNoGo, assertBadInput, all, val } = require("./feature-3331-drivers-upkeep/parts");

// Assumed API.
//   save-research:         --at approved --input <json {slug, mode: new|update}>  -> write (TARGET=, RUN=) | judge (EXISTING=) | stop | blocked
//   supervisor-report:     --at record --input <json {categories, severity, detail, reporter}>  -> done | stop | blocked
//   update-infrastructure: --at start  -> judge (LOG=<repo>\t<file>, INFRA_FILE=, DESIGN_DOC=) | blocked | stop
const W = H.makeWorld();
after(W.cleanup);
const P = makeParts(W, ["save-research", "supervisor-report", "update-infrastructure"]);
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

const RESULTS = "projects/engineering/research-results";
// research() -> a project directory beside a my-specs-repo that holds old-topic.md.
function research() {
  const specs = W.repo("my-specs-repo");
  write(path.join(specs, RESULTS, "old-topic.md"), "# Old\n");
  W.git(specs, "add", ".");
  W.git(specs, "commit", "-q", "-m", "old");
  const cwd = path.join(path.dirname(specs), "it's a project");
  fs.mkdirSync(cwd);
  return { specs, cwd, file: (slug) => path.join(specs, RESULTS, `${slug}.md`), head: () => W.git(specs, "rev-parse", "HEAD") };
}
const save = (cwd, input, o) => P.drive("save-research", ["--at", "approved", "--session", "sid-save", "--input", P.input(input)], Object.assign({ cwd }, o));

caseBegin("SR-save", "skills/save-research/scripts/save-research-driver.js");
for (const [mode, slug] of [["new", "new-topic"], ["update", "old-topic"]]) {
  test(`SR-6-7: ${mode}: the written file alone is committed`, () => {
    const { specs, cwd, file, head } = research();
    write(path.join(specs, "other.txt"), "someone else's staged work\n");
    W.git(specs, "add", "other.txt");
    const before = head();
    const r = save(cwd, { slug, mode });
    H.assertAction(r, "write");
    assert.strictEqual(H.norm(path.resolve(cwd, val(r, "TARGET"))), H.norm(file(slug)));
    assert.strictEqual(head(), before, "the driver itself committed");
    fs.appendFileSync(file(slug), "finding\n");
    P.play(r, { cwd });
    assert.strictEqual(W.git(specs, "show", "--name-only", "--format=", "HEAD").trim(), `${RESULTS}/${slug}.md`);
    assert.strictEqual(W.git(specs, "rev-parse", "HEAD~1"), before);
  });
}
test("SR-3: a new document never replaces an existing one; an update needs one", () => {
  const { cwd, file } = research();
  const r = save(cwd, { slug: "old-topic", mode: "new" });
  H.assertAction(r, "judge");
  assert.strictEqual(H.norm(path.resolve(cwd, val(r, "EXISTING"))), H.norm(file("old-topic")));
  assert.deepStrictEqual(r.cmds, []);
  assertNoGo(save(cwd, { slug: "absent", mode: "update" }));
});
test("SR-7: a failed add commits nothing", () => {
  const { cwd, file, head } = research();
  const before = head();
  // A tracked file: its commit would work without the add.
  const r = save(cwd, { slug: "old-topic", mode: "update" });
  fs.appendFileSync(file("old-topic"), "finding\n");
  P.play(r, { cwd, gitFail: " add( |$)" });
  assert.strictEqual(head(), before);
  P.play(r, { cwd });
  assert.notStrictEqual(head(), before, "the same commands commit when git works");
});
test("SR-common: a bad slug, no specs repo, a git failure and a bad input print no command", () => {
  const { cwd } = research();
  for (const slug of ["../x", "a b", "A-Topic", "a/b", "", "-a", "a\nb", "$(id)"]) H.assertHalt(save(cwd, { slug, mode: "new" }), "blocked");
  assertNoGo(save(W.neutral, { slug: "a", mode: "new" }));
  assertNoGo(save(cwd, { slug: "a", mode: "new" }, { gitFail: "." }));
  const base = ["--at", "approved", "--session", "sid-save"];
  assertBadInput(P, (f) => P.drive("save-research", [...base, "--input", f], { cwd }), [[], {}, { slug: "a", mode: "other" }, { slug: 1, mode: "new" }]);
  H.assertUsage(P.runner("save-research"), [...base, "--input", P.input({ slug: "a", mode: "new" })], [base]);
});
caseEnd();

const GOOD = { categories: "workflow,test", severity: "warning", detail: "step was retried", reporter: "run-tests" };
const stateFile = (sid) => path.join(W.controlDir(sid), "supervisor-state.json");
const findings = (sid) => (fs.existsSync(stateFile(sid)) ? JSON.parse(fs.readFileSync(stateFile(sid), "utf8")).layer1.findings : []);
// report(input, {sid, notes, env}): notes is the text of the WORKTREE_NOTES.md beside the call.
let place = 0;
function report(input, o = {}) {
  const cwd = path.join(W.tmp, "report places", String(++place));
  fs.mkdirSync(cwd, { recursive: true });
  if (o.notes) fs.writeFileSync(path.join(cwd, "WORKTREE_NOTES.md"), o.notes);
  const args = ["--at", "record", ...(o.sid ? ["--session", o.sid] : []), "--input", P.input(input)];
  return P.drive("supervisor-report", args, { cwd, env: Object.assign({ CLAUDE_CODE_SESSION_ID: null }, o.env) });
}

caseBegin("SVR-record", "skills/supervisor-report/scripts/supervisor-report-driver.js");
test("SVR-3: the driver itself writes the one record", () => {
  const sid = W.session("workflow_init");
  const r = report(GOOD, { sid });
  H.assertAction(r, "done");
  assert.deepStrictEqual(r.cmds, []);
  const [f, ...rest] = findings(sid);
  assert.deepStrictEqual(rest, []);
  assert.deepStrictEqual([f.categories, f.severity, f.detail, f.reporter], [["workflow", "test"], "warning", "step was retried", "run-tests"]);
});
test("SVR-1: the session of WORKTREE_NOTES.md comes before the caller's; with neither nothing is recorded", () => {
  const [noted, given] = [W.session("workflow_init"), W.session("workflow_init")];
  const notes = `# Notes\nSession-ID: ${noted}\n`;
  report(GOOD, { sid: given, notes });
  report(Object.assign({}, GOOD, { detail: "another one" }), { notes, env: { CLAUDE_CODE_SESSION_ID: given } });
  assert.deepStrictEqual([findings(noted).length, findings(given).length], [2, 0]);
  report(GOOD, { notes: "# Notes without the field\n", env: { CLAUDE_CODE_SESSION_ID: given } });
  assert.strictEqual(findings(given).length, 1);
  const before = fs.readdirSync(W.stateDir).sort();
  H.assertHalt(report(GOOD), "blocked");
  assert.deepStrictEqual(fs.readdirSync(W.stateDir).sort(), before);
});
test("SVR-2: a hostile text is reduced to one harmless line", () => {
  const sid = W.session("workflow_init");
  const r = report(Object.assign({}, GOOD, { detail: "a `id`\r\n$(rm) \"q\" \\ \u0007\u001b[31m\u0085 end\nRUN=echo injected" }), { sid });
  H.assertAction(r, "done");
  assert.deepStrictEqual(r.cmds, []);
  const [{ detail }] = findings(sid);
  // eslint-disable-next-line no-control-regex -- the absence of control characters is the point
  assert.ok(!/[`$\\"\u0000-\u001f\u007f-\u009f]/.test(detail), JSON.stringify(detail));
  assert.ok(detail.startsWith("a id") && detail.includes("end"), detail);
});
test("SVR-2: an unknown class, an empty text and a bad input record nothing", () => {
  const sid = W.session("workflow_init");
  for (const bad of [{ categories: "bogus" }, { categories: "workflow,bogus" }, { categories: "" }, { severity: "fatal" }, { detail: "`$\n\"" }, { detail: "" }, { reporter: "" }]) {
    H.assertHalt(report(Object.assign({}, GOOD, bad), { sid }), "blocked");
  }
  const base = ["--at", "record", "--session", sid];
  assertBadInput(P, (f) => P.drive("supervisor-report", [...base, "--input", f]), [[], {}, Object.assign({}, GOOD, { detail: 1 })]);
  assert.deepStrictEqual(findings(sid), []);
  H.assertUsage(P.runner("supervisor-report"), [...base, "--input", P.input(GOOD)], [base]);
});
test("SVR-4: a failed write is reported, not taken for done", () => {
  const sid = W.session("workflow_init");
  fs.mkdirSync(stateFile(sid), { recursive: true });
  H.assertHalt(report(GOOD, { sid }), "stop");
});
caseEnd();

const REPOS = ["langchain-stack", "open-webui-stack", "portable-llm-server"];
// stacks({commits, missing, local}) -> a project beside the three repos, whose CLAUDE.local.md names infra.
function stacks(o = {}) {
  const base = path.join(W.tmp, "stacks", String(++place));
  const cwd = path.join(base, "a project");
  const infra = H.fwd(path.join(base, "infra docs", "infrastructure.md"));
  for (const f of [infra, path.join(base, "infra docs/langchain/architecture.md"), path.join(base, "infra docs/langchain/ops.md")]) write(f, "# x\n");
  for (const name of REPOS.filter((n) => n !== o.missing)) {
    const repo = W.repo(name);
    for (let i = 1; i <= (o.commits || 1); i++) W.git(repo, "commit", "-q", "--allow-empty", "-m", `${name} change ${i}.`);
    fs.renameSync(repo, path.join(base, name));
  }
  fs.mkdirSync(cwd);
  const local = o.local === undefined ? "`infrastructure.md` is authoritative. It lives at `INFRA`.\n" : o.local;
  if (local !== null) fs.writeFileSync(path.join(cwd, "CLAUDE.local.md"), local.replace(/INFRA/g, () => infra));
  return { cwd, infra, base };
}
const infraStart = (cwd, o) => P.drive("update-infrastructure", ["--at", "start", "--session", "sid-infra"], Object.assign({ cwd }, o));

caseBegin("UI-gather", "skills/update-infrastructure/scripts/update-infrastructure-driver.js");
test("UI-1-2: the last 20 commits of each repo and the files to read, with no command left", () => {
  const { cwd, infra, base } = stacks({ commits: 21 });
  const r = infraStart(cwd);
  H.assertAction(r, "judge");
  assert.deepStrictEqual(r.cmds, []);
  const logs = all(r, "LOG").map((l) => l.split("\t"));
  assert.deepStrictEqual(logs.map((l) => l[0]), REPOS);
  for (const [name, file] of logs) {
    const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
    assert.strictEqual(lines.length, 20);
    assert.ok(lines[0].endsWith(`${name} change 21.`) && lines[19].endsWith(`${name} change 2.`), lines.join("\n"));
  }
  assert.strictEqual(H.norm(val(r, "INFRA_FILE")), H.norm(infra));
  assert.deepStrictEqual(all(r, "DESIGN_DOC").map(H.norm).sort(), ["architecture.md", "ops.md"].map((f) => H.norm(path.join(base, "infra docs/langchain", f))));
});
test("UI-1: a missing repo and a git failure name the repo and give no material", () => {
  const { cwd } = stacks({ missing: REPOS[1] });
  const r = infraStart(cwd);
  assertNoGo(r);
  assert.ok(r.kv.REASON.includes(REPOS[1]), r.show);
  assertNoGo(infraStart(stacks().cwd, { gitFail: " log( |$)" }));
});
test("UI-common: the path must be named once in CLAUDE.local.md and exist", () => {
  for (const local of [null, "", "`infrastructure.md` is authoritative.\n", "`INFRA` or `/srv/other/infrastructure.md`\n", "`/srv/absent dir/infrastructure.md`\n"]) {
    H.assertHalt(infraStart(stacks({ local }).cwd), "blocked");
  }
  H.assertAction(infraStart(stacks({ local: "`INFRA`, again `INFRA`\n" }).cwd), "judge");
});
test("UI-common: argument errors exit 2", () => {
  const good = ["--at", "start", "--session", "sid-infra"];
  H.assertUsage(P.runner("update-infrastructure"), good, [[...good, "--result", "ok"]]);
});
caseEnd();
