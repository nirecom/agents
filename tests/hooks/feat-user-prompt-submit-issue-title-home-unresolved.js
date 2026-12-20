"use strict";
// tests/hooks/feat-user-prompt-submit-issue-title-home-unresolved.js
// Tests: hooks/user-prompt-submit-issue-title/title.js, hooks/lib/home-repo.js, hooks/pm-session/writer-common.js
// Tags: TL2, scope:common, user-prompt-submit, session-title, pm-session, issue-3283
// #3283 (detail plan S8): a failed origin read is not "no origin". The home is {repo} / no origin / unresolved:
// a failure keeps the record's home of the same cwd; with none (or another cwd) the prompt emits nothing, unless the
// cwd is surely outside git (checkoutAbsentByFs). An origin-less repo caches home.repo null. HOME_UNRESOLVED stops
// every emit of the prompt, the resume fallback included. Real git repos; failGit() makes every git call time out.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");
const crypto = require("node:crypto");

// TL3 gap: a real git timeout under load (the hook's ORIGIN_TIMEOUT_MS firing) is not produced; the failure is a
// spawnSync stand-in returning error ETIMEDOUT. Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED
// preflight via bin/check-verification-gate.sh category: hook-registration.

const restore = isolate();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "issue-title-home-unresolved-"));
const DIR = path.join(__dirname, "feat-user-prompt-submit-issue-title");
const { makeFixtures } = require(path.join(DIR, "fixtures.js"));
const PS = require("../lib/pm-state-fixture");
const { gitInit } = require("../lib/harness");
const F = makeFixtures(tmp);
after(() => { F.restoreEnv(); fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const sfx = (sid) => ` sid-${sid.slice(0, 8)}`;
const git = (args) => {
  const r = cp.spawnSync("git", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr || r.error}`);
  return r.stdout;
};
let n = 0;
const repo = (origin) => {
  const dir = path.join(tmp, `repo-${++n}`);
  gitInit(dir);
  if (origin) git(["-C", dir, "remote", "add", "origin", origin]);
  return dir;
};
const plain = () => { const dir = path.join(tmp, `plain-${++n}`); fs.mkdirSync(dir); return dir; };
// realGit() -> deps whose git calls run the real git; failGit() -> deps whose git calls all time out.
const realGit = () => {
  const d = F.deps();
  d.spawnSync = (cmd, args, opts) => { d.spawnCalls.push({ cmd, args, opts }); return cmd === "git" ? cp.spawnSync(cmd, args, opts) : { status: 1, stdout: "", stderr: "stub" }; };
  return d;
};
const TIMEOUT = () => ({ status: null, signal: null, stdout: "", stderr: "", error: Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" }) });
const failGit = () => {
  const d = F.deps();
  d.spawnSync = (cmd, args, opts) => { d.spawnCalls.push({ cmd, args, opts }); return cmd === "git" ? TIMEOUT() : { status: 1, stdout: "", stderr: "stub" }; };
  return d;
};
// seedPm(pmValue, rec) -> a fresh PM sid (UUID) with an optional chain record.
function seedPm(pmValue, rec) {
  const sid = crypto.randomUUID();
  F.seed(sid);
  const p = F.WS.getStatePath(sid);
  const st = JSON.parse(fs.readFileSync(p, "utf8"));
  st.pm = pmValue;
  fs.writeFileSync(p, JSON.stringify(st));
  if (rec) {
    fs.mkdirSync(path.dirname(F.recordPath(sid)), { recursive: true });
    fs.writeFileSync(F.recordPath(sid), JSON.stringify(Object.assign({ v: 1, last_emitted: null, titles: {}, failures: {} }, rec)));
  }
  return sid;
}
const ISSUES = [{ number: 123, repo: "o/r" }, { number: 7, repo: "a/b" }];
const pmSid = (rec) => seedPm(PS.pm({ issues: ISSUES }), rec);
const patchIssues = (sid, issues) => { const p = F.WS.getStatePath(sid); const st = JSON.parse(fs.readFileSync(p, "utf8")); st.pm.issues = issues; fs.writeFileSync(p, JSON.stringify(st)); };
const prompt = (sid, cwd, d, extra) => require(F.ENTRY).run(Object.assign(F.input(sid, "hello", cwd), extra || {}), d);
const HOME_NAME = (sid) => `[PM] PM-infra: #123 a/b#7 Title123${sfx(sid)}`;
const FULL_NAME = (sid) => `[PM] PM-infra: o/r#123 a/b#7 Title123${sfx(sid)}`;
// homeOf(cwd) -> a well-formed record home for cwd (the cache never hits it: its config is not cwd's).
const homeOf = (cwd) => ({ cwd, config: path.join(tmp, "elsewhere", "config"), mtime_ms: 1, size: 1, repo: "o/r" });

caseBegin("HC7-HC9 a failed read keeps the same cwd's home, else emits nothing; no origin is cached", "hooks/lib/home-repo.js");
test("HC7 a failed read with the same cwd's home shows that repo as #N and keeps rec.home", () => {
  const dir = repo("https://github.com/o/r.git");
  const sid = pmSid();
  assert.strictEqual(prompt(sid, dir, realGit()), HOME_NAME(sid));
  git(["-C", dir, "config", "x.y", "changed-to-miss-the-cache"]);
  patchIssues(sid, ISSUES.concat([{ number: 8, repo: "a/b" }]));
  assert.strictEqual(prompt(sid, dir, failGit()), `[PM] PM-infra: #123 a/b#7 a/b#8 Title123${sfx(sid)}`);
  const home = (F.readRecord(sid) || {}).home;
  assert.ok(home && home.repo === "o/r", `rec.home was dropped: ${JSON.stringify(F.readRecord(sid))}`);
});
test("HC8 a failed read with no home emits nothing; the next successful read names the session", () => {
  const dir = repo("https://github.com/o/r.git");
  const sid = pmSid();
  assert.strictEqual(prompt(sid, dir, failGit()), null);
  assert.strictEqual(prompt(sid, dir, realGit()), HOME_NAME(sid));
});
test("HC9 a repo without origin (exit 2) gives the full-ref name, caches home.repo null and spawns no git next time", () => {
  const dir = repo(null);
  const sid = pmSid();
  assert.strictEqual(prompt(sid, dir, realGit()), FULL_NAME(sid));
  const home = (F.readRecord(sid) || {}).home;
  assert.ok(home && home.repo === null, `no home with repo null: ${JSON.stringify(F.readRecord(sid))}`);
  const d = realGit();
  prompt(sid, dir, d);
  assert.strictEqual(F.spawned(d, "git").length, 0, `the origin was read again: ${F.cmds(d)}`);
});
caseEnd();

caseBegin("HC10 the writer's failed read is passed as __originFailed and spawns no git", "hooks/pm-session/writer-common.js");
test("HC10 input __origin null with __originFailed true is a failure: nothing emitted, no git spawned", () => {
  const dir = repo("https://github.com/o/r.git");
  const sid = pmSid();
  const d = realGit();
  assert.strictEqual(prompt(sid, dir, d, { __origin: null, __originFailed: true }), null);
  assert.strictEqual(F.spawned(d, "git").length, 0, F.cmds(d));
});
const ORIGIN = "https://github.com/o/r.git";
// The failure last: the exit 0 / exit 2 checks run before the row today's code fails on.
const ANSWERS = [
  ["exit 0", () => ({ status: 0, stdout: `${ORIGIN}\n`, stderr: "" }), ORIGIN, false],
  ["exit 2", () => ({ status: 2, stdout: "", stderr: "" }), null, false],
  ["timeout", TIMEOUT, null, true],
];
test("HC10 homeOriginOf sets __origin (the URL on exit 0, null otherwise) and a non-enumerable __originFailed (true only on a failure)", () => {
  const C = PS.load("hooks/pm-session/writer-common.js");
  const dir = plain();
  const inputs = ANSWERS.map(([label, answer, url]) => {
    const input = { session_id: "x", cwd: dir };
    C.homeOriginOf(input, { spawnSync: answer });
    assert.ok(Object.prototype.hasOwnProperty.call(input, "__origin"), `${label}: __origin not set`);
    assert.strictEqual(input.__origin, url, `${label}: __origin ${input.__origin}`);
    return input;
  });
  for (const [i, [label, , , failed]] of ANSWERS.entries()) {
    const input = inputs[i];
    assert.strictEqual(input.__originFailed, failed, `${label}: __originFailed ${input.__originFailed}`);
    assert.ok(!Object.keys(input).includes("__originFailed"), `${label}: __originFailed is enumerable`);
  }
});
// The writer's input itself (non-enumerable keys and all) goes to the title hook, as respond() hands it; failGit()
// proves the hook reads no origin of its own.
test("HC10 the input the writer read is named by the title hook: exit 0 -> #N, exit 2 -> full refs, a failure -> nothing", () => {
  const C = PS.load("hooks/pm-session/writer-common.js");
  const dir = repo(ORIGIN);
  const NAMED = { timeout: () => null, "exit 0": HOME_NAME, "exit 2": FULL_NAME };
  for (const [label, answer] of ANSWERS) {
    const sid = pmSid();
    const input = F.input(sid, "hello", dir);
    C.homeOriginOf(input, { spawnSync: answer });
    const d = failGit();
    assert.strictEqual(require(F.ENTRY).run(input, d), NAMED[label](sid), label);
    assert.strictEqual(F.spawned(d, "git").length, 0, `${label}: the hook read the origin again: ${F.cmds(d)}`);
  }
});
caseEnd();

caseBegin("HC11-HC13 the cwd decides: another cwd or a doubtful layout is unresolved, a cwd surely outside git has no origin", "hooks/lib/home-repo.js");
test("HC11 a failed read whose home is for another cwd emits nothing", () => {
  const dir = repo("https://github.com/o/r.git");
  const sid = pmSid();
  assert.strictEqual(prompt(sid, dir, realGit()), HOME_NAME(sid));
  const sub = path.join(dir, "sub");
  fs.mkdirSync(sub);
  assert.strictEqual(prompt(sid, sub, failGit()), null);
});
test("HC12 a failed read in a dir surely outside git gives the full-ref name (no origin)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "home-unresolved-plain-"));
  try {
    const sid = pmSid();
    assert.strictEqual(prompt(sid, dir, failGit()), FULL_NAME(sid));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test("HC13 an unreadable gitlink: no home -> nothing; the same cwd's home -> that repo", () => {
  const dir = plain();
  fs.writeFileSync(path.join(dir, ".git"), "not a gitlink\n");
  assert.strictEqual(prompt(pmSid(), dir, failGit()), null);
  const sid = pmSid({ home: homeOf(dir) });
  assert.strictEqual(prompt(sid, dir, failGit()), HOME_NAME(sid));
});
test("HC13 GIT_DIR set: a dir outside git is not surely outside; no home -> nothing, the same cwd's home -> that repo", () => {
  const dir = plain();
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = path.join(tmp, "no-such-git-dir");
  try {
    assert.strictEqual(prompt(pmSid(), dir, failGit()), null);
    const sid = pmSid({ home: homeOf(dir) });
    assert.strictEqual(prompt(sid, dir, failGit()), HOME_NAME(sid));
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = saved;
  }
});
caseEnd();

caseBegin("HC14 a resume prompt with the home unresolved emits nothing; the next one recovers through the previous session", "hooks/user-prompt-submit-issue-title/title.js");
test("HC14 resume mark + failed read: no candidate, no resumeName; the next read names it as the previous session's name", () => {
  const dir = repo("https://github.com/o/r.git");
  const prev = pmSid();
  const last = HOME_NAME(prev);
  fs.mkdirSync(path.dirname(F.recordPath(prev)), { recursive: true });
  fs.writeFileSync(F.recordPath(prev), JSON.stringify({ v: 1, last_emitted: last, titles: {}, failures: {} }));
  fs.writeFileSync(path.join(path.dirname(F.recordPath(prev)), "issue-title-own.json"), JSON.stringify({ v: 1, last_emitted: last, copied: null, retired_done: false }));
  const sid = pmSid();
  const p = F.WS.getStatePath(sid);
  const st = JSON.parse(fs.readFileSync(p, "utf8"));
  st.first_session_id = prev;
  st.previous_session_ids = [prev];
  fs.writeFileSync(p, JSON.stringify(st));
  const transcript = path.join(tmp, `t-${sid}.jsonl`);
  fs.writeFileSync(transcript, JSON.stringify({ type: "custom-title", customTitle: last, sessionId: prev }) + "\n");
  require(path.join(F.ROOT, "hooks", "lib", "session-name.js")).armResumeMark(sid, "resume");
  assert.strictEqual(prompt(sid, dir, failGit(), { transcript_path: transcript }), null);
  assert.strictEqual(prompt(sid, dir, realGit(), { transcript_path: transcript }), HOME_NAME(sid));
});
caseEnd();
