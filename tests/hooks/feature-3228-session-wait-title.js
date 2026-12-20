"use strict";
// Tests: hooks/user-prompt-submit-issue-title/wait-name.js, hooks/user-prompt-submit-issue-title/title.js
// Tags: TL1, TL2, scope:issue-specific, issue-3228, session-title, session-wait, user-prompt-submit
// #3228 detail S8: a waiting work session's name is `-#A wait #B <rest>` (`-wait <refs> <name>` without a leading number,
// ` +K` past 2 refs, suffix kept, NAME_MAX 200); stripWait removes one decoration; workUserName records the user's own
// /rename; title.run restores the saved base (wait_base) on clear. Run cases reuse the #299 fixtures (Title<N>, home
// unknown, so a wait ref may show as #N or o/r#N).
// Shown refs are joined by ", " in set order (outline). Assumed: workUserName updates rec in place; decorateWait
// strips an existing decoration first.
// TL3 gap: the real client showing the sessionTitle and Claude Code writing the custom-title record are not observed.

const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "session-wait-title-"));
const F = require("./feat-user-prompt-submit-issue-title/fixtures.js").makeFixtures(tmp);
after(() => { F.restoreEnv(); fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const WN = () => P.load("hooks/user-prompt-submit-issue-title/wait-name.js");
const SFX = " sid-abcdef01";
const R = (number, repo) => ({ repo: repo || "o/r", number });
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ref = (num) => `(?:o/r)?#${num}`;

caseBegin("wait-name-decorate-strip", "hooks/user-prompt-submit-issue-title/wait-name.js");
test("decorateWait puts `-` and `wait <ref>` after the leading refs and keeps the suffix", () => {
  assert.strictEqual(WN().decorateWait(`#12 Title12${SFX}`, [R(7600)], "o/r"), `-#12 wait #7600 Title12${SFX}`);
});
test("decorateWait shows two refs, then +K for the rest", () => {
  assert.strictEqual(WN().decorateWait(`#12 Title12${SFX}`, [R(7600), R(7601), R(7602)], "o/r"), `-#12 wait #7600, #7601 +1 Title12${SFX}`);
});
test("decorateWait without a leading number -> `-wait <refs> <name>`; another repo's ref in full", () => {
  assert.strictEqual(WN().decorateWait(`my work${SFX}`, [R(5, "o/x")], "o/r"), `-wait o/x#5 my work${SFX}`);
});
test("decorateWait never decorates twice", () => {
  const once = WN().decorateWait(`#12 Title12${SFX}`, [R(7600)], "o/r");
  assert.strictEqual(WN().decorateWait(once, [R(7600)], "o/r"), once);
});
test("decorateWait cuts the body to NAME_MAX 200, keeping the decoration head and the suffix", () => {
  const out = WN().decorateWait(`#12 ${"x".repeat(300)}${SFX}`, [R(7600)], "o/r");
  assert.ok(out.length <= 200, `${out.length}`);
  assert.ok(out.startsWith("-#12 wait #7600 x"), out);
  assert.ok(out.endsWith(SFX), out);
});
for (const [label, decorated, base] of [
  ["one ref", `-#12 wait #7600 Title12${SFX}`, `#12 Title12${SFX}`],
  ["two refs and +K, no leading number", `-wait #7600, #7601 +1 my work${SFX}`, `my work${SFX}`],
  ["a hand-made decoration", "-#9 wait #3 mine", "#9 mine"],
  ["an undecorated name (unchanged)", `#12 Title12${SFX}`, `#12 Title12${SFX}`],
]) {
  test(`stripWait removes one decoration: ${label}`, () => assert.strictEqual(WN().stripWait(decorated), base));
}
caseEnd();

caseBegin("wait-name-work-user-name", "hooks/user-prompt-submit-issue-title/wait-name.js");
const transcript = (...titles) => {
  const p = path.join(tmp, `t-${crypto.randomUUID()}.jsonl`);
  fs.writeFileSync(p, titles.map((t) => JSON.stringify({ type: "custom-title", customTitle: t, sessionId: "x" })).join("\n") + "\n");
  return p;
};
test("workUserName records the latest custom-title as the user's name (decoration stripped)", () => {
  const rec = { last_emitted: `#12 Title12${SFX}` };
  WN().workUserName(rec, transcript(`#12 Title12${SFX}`, "-#9 wait #3 mine"), false);
  assert.strictEqual(rec.work_user_name, "#9 mine");
});
test("workUserName ignores the hook's own last_emitted and a copied (session-upstream) title", () => {
  const own = { last_emitted: `-#12 wait #7600 Title12${SFX}` };
  WN().workUserName(own, transcript(`-#12 wait #7600 Title12${SFX}`), false);
  assert.strictEqual(own.work_user_name, undefined);
  const copied = { last_emitted: `#12 Title12${SFX}` };
  WN().workUserName(copied, transcript("my name"), true);
  assert.strictEqual(copied.work_user_name, undefined);
});
caseEnd();

caseBegin("title-run-wait-decoration", "hooks/user-prompt-submit-issue-title/title.js");
const sfx = (sid) => ` sid-${sid.slice(0, 8)}`;
// working() -> {sid, tp}: a session named by /wf-init #12, workflow_init complete, reading its own transcript tp.
function working() {
  const sid = crypto.randomUUID();
  const tp = path.join(tmp, `t-${sid}.jsonl`);
  fs.writeFileSync(tp, "");
  F.seed(sid, { transcript: tp });
  assert.strictEqual(F.call(sid, "/wf-init #12", F.deps()), `#12 Title12${sfx(sid)}`);
  F.WS.markStep(sid, "workflow_init", "complete");
  return { sid, tp };
}
const shownAs = (tp, sid, name) => fs.appendFileSync(tp, JSON.stringify({ type: "custom-title", customTitle: name, sessionId: sid }) + "\n");
const W = () => P.load("hooks/lib/session-wait/write.js");
test("a wait decorates the work name on the next prompt; clearing it restores the same name", () => {
  const { sid, tp } = working();
  shownAs(tp, sid, `#12 Title12${sfx(sid)}`);
  W().setWait(sid, [R(7600)], "pm-cli");
  const decorated = F.call(sid, "hello", F.deps());
  assert.match(String(decorated), new RegExp(`^-#12 wait ${ref(7600)} Title12${esc(sfx(sid))}$`));
  assert.strictEqual(F.readRecord(sid).wait_base, `#12 Title12${sfx(sid)}`);
  shownAs(tp, sid, decorated);
  W().clearWait(sid, "pm-cli");
  assert.strictEqual(F.call(sid, "hello", F.deps()), `#12 Title12${sfx(sid)}`);
  assert.ok(!("wait_base" in F.readRecord(sid)), JSON.stringify(F.readRecord(sid)));
});
test("a /rename during the wait is the name the clear restores", () => {
  const { sid, tp } = working();
  shownAs(tp, sid, `#12 Title12${sfx(sid)}`);
  W().setWait(sid, [R(7601)], "pm-cli");
  shownAs(tp, sid, String(F.call(sid, "hello", F.deps())));
  shownAs(tp, sid, "my own name");
  const during = F.call(sid, "hello", F.deps());
  assert.match(String(during), new RegExp(`^-wait ${ref(7601)} my own name$`), JSON.stringify(during));
  shownAs(tp, sid, during);
  W().clearWait(sid, "pm-cli");
  assert.strictEqual(F.call(sid, "hello", F.deps()), "my own name");
});
// detail S8-5: no wait, no wait_base and a work_user_name -> name null (the user's name is not rewritten).
test("no wait and a user name: the hook emits no name and records the user's name", () => {
  const { sid, tp } = working();
  shownAs(tp, sid, `#12 Title12${sfx(sid)}`);
  shownAs(tp, sid, "user picked");
  W().setWait(sid, [R(7602)], "pm-cli");
  W().clearWait(sid, "pm-cli");
  const r = F.call(sid, "hello", F.deps());
  assert.ok(F.quiet(r), JSON.stringify(r));
  assert.strictEqual(F.readRecord(sid).work_user_name, "user picked", JSON.stringify(F.readRecord(sid)));
});
caseEnd();

caseBegin("title-run-wait-home-unresolved", "hooks/user-prompt-submit-issue-title/title.js");
// A real repo whose origin names o/r; realGit() runs git, failGit() times every git call out (#3283).
const originRepo = () => {
  const dir = path.join(tmp, `repo-${crypto.randomUUID()}`);
  gitInit(dir);
  const r = cp.spawnSync("git", ["-C", dir, "remote", "add", "origin", "https://github.com/o/r.git"], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  return dir;
};
const gitDeps = (git) => {
  const d = F.deps();
  d.spawnSync = (cmd, args, opts) => (cmd === "git" ? git(cmd, args, opts) : { status: 1, stdout: "", stderr: "stub" });
  return d;
};
const realGit = () => gitDeps(cp.spawnSync);
const failGit = () => gitDeps(() => ({ status: null, signal: null, stdout: "", stderr: "", error: Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" }) }));
test("a clear prompt with the home unresolved emits nothing and keeps wait_base; the next read restores the name", () => {
  const { sid, tp } = working();
  F.writeIntent(sid, ["- o/r#12"]);
  const dir = originRepo();
  const original = `#12 Title12${sfx(sid)}`;
  shownAs(tp, sid, original);
  W().setWait(sid, [R(7600)], "pm-cli");
  const decorated = F.call(sid, "hello", realGit(), dir);
  assert.strictEqual(decorated, `-#12 wait #7600 Title12${sfx(sid)}`);
  assert.strictEqual(F.readRecord(sid).wait_base, original);
  shownAs(tp, sid, decorated);
  W().clearWait(sid, "pm-cli");
  // Another cwd: the recorded home does not stand in for the failed read.
  const sub = path.join(dir, "sub");
  fs.mkdirSync(sub);
  const r = F.call(sid, "hello", failGit(), sub);
  assert.strictEqual(r, null, JSON.stringify(r));
  assert.strictEqual(F.readRecord(sid).wait_base, original);
  assert.strictEqual(F.readRecord(sid).last_emitted, decorated);
  assert.strictEqual(F.call(sid, "hello", realGit(), sub), original);
  assert.ok(!("wait_base" in F.readRecord(sid)), JSON.stringify(F.readRecord(sid)));
});
// The work refs name no repo here, so only the wait's refs ask for the home.
test("during a wait, an unresolved home of the wait refs emits nothing; the next read decorates", () => {
  const { sid, tp } = working();
  const dir = originRepo();
  const original = `#12 Title12${sfx(sid)}`;
  shownAs(tp, sid, original);
  W().setWait(sid, [R(7600)], "pm-cli");
  const r = F.call(sid, "hello", failGit(), dir);
  assert.strictEqual(r, null, JSON.stringify(r));
  assert.ok(!("wait_base" in F.readRecord(sid)), JSON.stringify(F.readRecord(sid)));
  assert.strictEqual(F.readRecord(sid).last_emitted, original);
  assert.strictEqual(F.call(sid, "hello", realGit(), dir), `-#12 wait #7600 Title12${sfx(sid)}`);
});
caseEnd();
