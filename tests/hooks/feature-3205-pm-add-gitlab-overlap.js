"use strict";
// tests/hooks/feature-3205-pm-add-gitlab-overlap.js
// Tests: hooks/pm-session/writer.js, bin/lib/forge-kind.js
// Tags: TL2, scope:issue-specific, issue-3205, issue-3180, pm-session, user-prompt-submit, forge, gitlab, issue-3056, pm-level, skill-guidance
// #3205 Step 14: on a GitLab home origin the /pm-add and /pm-init overlap check walks no sub-issue parent: the
// forge is never called, an issue whose parent another PM holds is added (the outline's accepted tradeoff), and
// what stays refused is another PM's direct holding, this PM's own issue, and an unreadable PM state.
// The forge is the writer fixture's fake gh, switched to fail so any call it gets would refuse the add.
// TL3 gap: no real GitLab project is read; the GitLab origin is injected as the writer's already-read origin.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-gitlab-overlap-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const W = require("./feature-2941-pm-writer/fixture");
const { P } = W;
const DONE = { version: 1, local_done_at: "2026-12-01T00:00:00.000Z", notes_done_at: "2026-12-01T00:00:00.000Z", done_at: "2026-12-01T00:00:00.000Z" };
// each case: an empty pinned state dir with the PM id migration done, and a fake gh that fails every call.
const isolated = (fn) => () => W.alone(() => {
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, "pm-id-migration.json"), JSON.stringify(DONE));
  W.G.mode("fail");
  try { return fn(); } finally { W.G.mode(null); }
});
// Issues carry their repo and adds are written o/r#N: the writer resolves no owner/repo from a GitLab origin.
const seed = (id, name, issues) => { const sid = W.nextSid(); P.seedPm(sid, P.pm({ id, name, issues: issues.map((number) => ({ number, repo: "o/r" })) })); return sid; };
const mine = (issues) => seed("pm-mmmmmmmmmm", "PM-me", issues);
const theirs = (issues) => seed("pm-oooooooooo", "PM-oth", issues);
const GITLAB = "https://gitlab.com/o/r.git";
const GITHUB = "https://github.com/o/r.git";
// run(sid, prompt, {origin, forgeKindOf}) -> the writer result plus calls (gh calls it made). origin is handed as
// the origin the writer already read (input.__origin); forgeKindOf, when given, is the deps seam of the forge kind.
function run(sid, prompt, opt) {
  const o = opt || {};
  const input = { session_id: sid, hook_event_name: "UserPromptSubmit", prompt, cwd: W.home };
  Object.defineProperty(input, "__origin", { value: o.origin === undefined ? GITLAB : o.origin, enumerable: false });
  const deps = { now: () => Date.now() };
  if (o.forgeKindOf) deps.forgeKindOf = o.forgeKindOf;
  const before = W.G.calls();
  let r;
  try { r = W.writer()(input, deps) || {}; } catch (e) { r = { threw: e.message }; }
  return Object.assign({}, r, { calls: W.G.calls() - before });
}
const full = (args) => args.replace(/(^|\s)#/g, "$1o/r#");
const add = (sid, args, opt) => run(sid, P.wrapped("pm-add", `${full(args)} gitlab overlap`), opt);
const accepted = (r) => !W.blocked(r) && !r.threw;

caseBegin("gitlab-overlap-walks-no-parent", "hooks/pm-session/writer.js");
test("L1 on GitLab an issue whose parent another PM holds is added, and the forge is not called", isolated(() => {
  theirs([8100]);
  const sid = mine([8500]);
  const r = add(sid, "#8101");
  assert.ok(accepted(r), W.brief(r));
  assert.strictEqual(r.calls, 0, `the GitLab overlap check called gh ${r.calls} time(s)`);
  assert.deepStrictEqual(W.nums(P.readPm(sid)).sort(), [8101, 8500]);
}));
test("L2 on GitLab two issues in one /pm-init (parent and child on the forge) are checked without a forge call", isolated(() => {
  const sid = W.nextSid();
  P.seedState(sid);
  const r = run(sid, P.wrapped("pm-init", `PM-new ${full("#8100 #8101")} gitlab overlap`));
  assert.ok(accepted(r), W.brief(r));
  assert.strictEqual(r.calls, 0, `the GitLab overlap check called gh ${r.calls} time(s)`);
}));
test("L3 the forge kind is decided by deps.forgeKindOf: a GitHub origin seen as gitlab walks no parent either", isolated(() => {
  theirs([8100]);
  const sid = mine([8500]);
  const kinds = [];
  const r = add(sid, "#8101", { origin: GITHUB, forgeKindOf: (a) => { kinds.push(a); return "gitlab"; } });
  assert.ok(accepted(r), W.brief(r));
  assert.strictEqual(r.calls, 0, `the overlap check called gh ${r.calls} time(s)`);
  assert.ok(kinds.length >= 1 && kinds.every((a) => a && a.origin === GITHUB), `forgeKindOf got ${JSON.stringify(kinds)}`);
}));
caseEnd();

caseBegin("gitlab-overlap-still-refuses", "hooks/pm-session/writer.js");
test("R1 on GitLab another PM's direct holding is refused, naming that PM, with no forge call", isolated(() => {
  theirs([8101]);
  const sid = mine([8500]);
  const r = add(sid, "#8101");
  W.assertBlocked(r);
  assert.match(r.block, /PM-oth/, r.block);
  assert.strictEqual(r.calls, 0);
  assert.deepStrictEqual(W.nums(P.readPm(sid)), [8500]);
}));
test("R2 on GitLab an issue this PM already holds is refused as already assigned, list unchanged, no forge call", isolated(() => {
  const sid = mine([8101, 8500]);
  const r = add(sid, "#8101");
  W.assertBlocked(r);
  assert.match(r.block, /already assigned/, r.block);
  assert.strictEqual(r.calls, 0);
  assert.deepStrictEqual(W.nums(P.readPm(sid)).sort(), [8101, 8500]);
}));
test("R3 on GitLab a PM state that cannot be read still refuses the add, naming the file", isolated(() => {
  const sid = mine([8500]);
  const bad = W.nextSid();
  fs.writeFileSync(P.statePath(bad), "{ not json");
  const r = add(sid, "#8101");
  W.assertBlocked(r);
  assert.ok(r.block.includes(path.basename(P.statePath(bad))), r.block);
  assert.strictEqual(r.calls, 0);
  assert.deepStrictEqual(W.nums(P.readPm(sid)), [8500]);
}));
test("R4 control: on GitHub the same parent-held add reads the forge (here failing) and is refused", isolated(() => {
  theirs([8100]);
  const sid = mine([8500]);
  const r = add(sid, "#8101", { origin: GITHUB });
  W.assertBlocked(r);
  assert.ok(r.calls > 0, "the GitHub overlap check made no forge call");
  assert.deepStrictEqual(W.nums(P.readPm(sid)), [8500]);
}));
caseEnd();

caseBegin("walks-sub-issue-parents", "bin/lib/forge-kind.js");
test("K1 walksSubIssueParents is false only for gitlab (github and unknown walk the parents)", () => {
  const K = P.load("bin/lib/forge-kind.js");
  assert.strictEqual(typeof K.walksSubIssueParents, "function", "forge-kind.js does not export walksSubIssueParents");
  assert.deepStrictEqual(["github", "gitlab", "unknown"].map((k) => K.walksSubIssueParents(k)), [true, false, true]);
});
caseEnd();

// #3026 decisions 1 and 2: on a nested GitLab home (grp/sub/proj) the writer resolves the home repo, and its
// refusal, result refs and notice show a home ref as #N; another repo's ref stays full and the state keeps repos.
caseBegin("nested-gitlab-home-ref-display", "hooks/pm-session/writer.js");
const NESTED = "https://gitlab.com/grp/sub/proj.git";
const NR = "grp/sub/proj";
const seedIn = (id, name, refs) => { const sid = W.nextSid(); P.seedPm(sid, P.pm({ id, name, issues: refs })); return sid; };
const addRaw = (sid, args) => run(sid, P.wrapped("pm-add", `${args} nested display`), { origin: NESTED });
test("N1 another PM's holding of a home issue is refused as '#8201 is already assigned', never grp/sub/proj#8201", isolated(() => {
  seedIn("pm-oooooooooo", "PM-oth", [{ number: 8201, repo: NR }]);
  const sid = seedIn("pm-mmmmmmmmmm", "PM-me", [{ number: 8500, repo: NR }]);
  const r = addRaw(sid, "#8201");
  W.assertBlocked(r);
  assert.ok(r.block.includes("#8201 is already assigned"), r.block);
  assert.ok(!r.block.includes(`${NR}#8201`), r.block);
  assert.strictEqual(r.calls, 0);
}));
test("N2 adding #8202 and o/r#8203 is accepted: refs=#8202 o/r#8203, and the state keeps grp/sub/proj", isolated(() => {
  const sid = seedIn("pm-mmmmmmmmmm", "PM-me", [{ number: 8500, repo: NR }]);
  const r = addRaw(sid, "#8202 o/r#8203");
  assert.ok(accepted(r), W.brief(r));
  assert.ok(String(r.context).includes("refs=#8202 o/r#8203"), String(r.context));
  assert.ok(!String(r.notice).includes(`${NR}#8202`), String(r.notice));
  const got = P.readPm(sid).issues.map((i) => `${i.repo}#${i.number}`).sort();
  assert.deepStrictEqual(got, [`${NR}#8202`, `${NR}#8500`, "o/r#8203"].sort());
}));
test("N3 on the flat GitLab home o/r the same refusal reads '#8204 is already assigned', never o/r#8204", isolated(() => {
  theirs([8204]);
  const sid = mine([8500]);
  const r = add(sid, "#8204");
  W.assertBlocked(r);
  assert.ok(r.block.includes("#8204 is already assigned") && !r.block.includes("o/r#8204"), r.block);
}));
caseEnd();

// #3056: a PM state skill is refused to the model (disable-model-invocation, then the Skill guard), so a successful
// writer run tells the model to read SKILL.md itself; the first line keeps the op the guard text names.
const F = require("./feature-3056-pm-level/fixture");
const pasted = (body) => `<pasted_content id="ab12">\n${body}\n</pasted_content id="ab12">`;
// runRaw(sid, prompt) -> runPmWriter's result for a raw prompt from the home checkout (GitHub origin).
function runRaw(sid, prompt) {
  try { return W.writer()({ session_id: sid, hook_event_name: "UserPromptSubmit", prompt, cwd: W.home }, { now: () => Date.now() }) || {}; } catch (e) { return { threw: e.message }; }
}
// assertGuided(r, cmd, name) — accepted, first line op=<cmd without pm-> tag=<name>, and the SKILL.md guidance.
function assertGuided(r, cmd, name) {
  W.assertAccepted(r, cmd.replace(/^pm-/, ""), name);
  const c = r.context;
  assert.ok(c.includes("Skill tool"), `${cmd}: no "Skill tool": ${c}`);
  assert.ok(c.includes(`/${cmd}`), `${cmd}: no /${cmd}: ${c}`);
  const m = new RegExp(`([^\\s\`'"()]*skills/${cmd}/SKILL\\.md)`).exec(c);
  assert.ok(m, `${cmd}: no forward-slash path ending skills/${cmd}/SKILL.md: ${c}`);
  assert.ok(!m[1].includes("\\"), `${cmd}: the SKILL.md path carries a backslash: ${m[1]}`);
  assert.ok(fs.existsSync(path.join(P.ROOT, "skills", cmd, "SKILL.md")), `skills/${cmd}/SKILL.md does not exist`);
  if (path.isAbsolute(m[1])) assert.ok(fs.existsSync(m[1]), `${cmd}: the named SKILL.md does not exist: ${m[1]}`);
  assert.match(c, /already recorded/i, `${cmd}: ${c}`);
  assert.match(c, /never ask the user to type/i, `${cmd}: ${c}`);
}
const noGuidance = (r) => {
  assert.ok(!String(r.context || "").includes("SKILL.md"), `the context carries SKILL.md guidance: ${W.brief(r)}`);
  assert.ok(!String(r.block || "").includes("SKILL.md"), `the block carries SKILL.md guidance: ${W.brief(r)}`);
};

caseBegin("pm-writer-skill-guidance", "hooks/pm-session/writer.js");
test("SG1 every successful PM state command names its op on the first line and points the model at its SKILL.md", () => F.world(() => {
  const s = W.nextSid();
  P.seedState(s);
  assertGuided(F.run(s, "pm-init", "PM-sg1 #9811 theme"), "pm-init", "PM-sg1");
  const a = F.seed("PM-sg2", undefined, { issues: [9821, 9822] });
  assertGuided(F.run(a.sid, "pm-add", "#9823 reason"), "pm-add", a.name);
  assertGuided(F.run(a.sid, "pm-remove", "#9823 reason"), "pm-remove", a.name);
  assertGuided(F.run(a.sid, "pm-rename", "PM-sg2new"), "pm-rename", "PM-sg2new");
  assertGuided(F.promote(a.sid, ""), "pm-promote", "PM-sg2new");
  assertGuided(F.demote(a.sid, ""), "pm-demote", "PM-sg2new");
}));
test("SG2 a pasted /pm-promote records the PML2 state and carries the same guidance", () => F.world(() => {
  const a = F.seed("PM-sg3");
  assertGuided(runRaw(a.sid, pasted("/pm-promote")), "pm-promote", a.name);
  assert.ok(F.pml2Raw(a.sid) && F.pml2Raw(a.sid).repos.some((x) => F.lc(x.repo) === "o/r"), JSON.stringify(F.pml2Raw(a.sid)));
}));
caseEnd();

caseBegin("pm-writer-no-guidance-on-refusal", "hooks/pm-session/writer.js");
test("SG3 a refused PM command carries no SKILL.md guidance, in neither its block nor a context", () => F.world(() => {
  const s = W.nextSid();
  P.seedState(s);
  for (const r of [F.promote(s, ""), F.run(s, "pm-init", "bad!name #9831 theme"), runRaw(s, pasted("/pm-demote"))]) {
    W.assertBlocked(r);
    assert.strictEqual(r.context, undefined, W.brief(r));
    noGuidance(r);
  }
}));
test("SG4 /resume-session --from (op=inherit, no PM state skill) carries no SKILL.md guidance", () => F.world(() => {
  const up = F.seed("PM-sg4");
  const d = W.nextSid();
  P.seedState(d);
  const r = F.run(d, "resume-session", `--from ${up.sid}`);
  W.assertAccepted(r, "inherit", up.name);
  noGuidance(r);
}));
caseEnd();
