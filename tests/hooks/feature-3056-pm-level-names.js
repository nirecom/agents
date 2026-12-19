"use strict";
// tests/hooks/feature-3056-pm-level-names.js
// Tests: hooks/user-prompt-submit-issue-title/title.js, hooks/user-prompt-submit-issue-title/level.js, hooks/pm-session/inherit.js, bin/session-name
// Tags: TL2, scope:issue-specific, pm-session, pm-level, session-name, issue-3056
// #3056 T7: the session name heads "[PML2]" while the PM is PML2 of some repo and "[PM]" otherwise, and follows every
// operation that changes the level on the next prompt: promote / demote, the removed side of a promote, /pm-rename,
// resume (new generation PML2, old generation [PML2-retired] via successor_session_id), /pm-remove that archives the
// PM ([PML2-retired], S3 of p3); and
// `bin/session-name --kind pm` prints the name the hook gives.
// TL3 gap: a real Claude Code host applying sessionTitle is not exercised; title.run's return value is the name.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-names-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const F = require(path.join(__dirname, "feature-3056-pm-level", "fixture.js"));
const { W, P, rec, seed, world, promote, demote, run, ok, pmOf } = F;
const T = () => P.load("hooks/user-prompt-submit-issue-title/title.js");
const ORIGIN = "https://github.com/o/r.git";
const TRANSCRIPT = path.join(neutral, "transcript.jsonl");
fs.writeFileSync(TRANSCRIPT, "");

// root(sid) — makes sid a confirmed root (record.js recordSid needs a SessionStart transcript and no ancestry).
function root(sid) {
  const st = P.raw(sid);
  st.session_start_context = Object.assign({}, st.session_start_context, { transcript_path: TRANSCRIPT });
  P.writeRaw(sid, st);
}
// pm(name, pml2) -> a seeded PM that is a confirmed root.
const pm = (name, pml2) => { const s = seed(name, pml2); root(s.sid); return s; };
// nameNow(sid) -> the name title.run gives on the next ordinary prompt (null: unchanged or none).
const nameNow = (sid) => T().run({ session_id: sid, hook_event_name: "UserPromptSubmit", prompt: "next", cwd: W.home, __origin: ORIGIN },
  { fetchTitle: () => "Fixture title", now: () => Date.now() });
const head = (name) => (typeof name === "string" ? name.split(" ")[0] : name);
const PML2 = "[PML2]";
const PML1 = "[PM]";
const PML2_RETIRED = "[PML2-retired]";

caseBegin("pm-level-name-promote-demote", "hooks/user-prompt-submit-issue-title/title.js");
test("T7-1 promote gives [PML2] on the next prompt; demote gives [PM] back", () => world(() => {
  const a = pm("PM-a");
  assert.strictEqual(head(nameNow(a.sid)), PML1);
  ok(promote(a.sid, "--repo x"));
  const up = nameNow(a.sid);
  assert.strictEqual(head(up), PML2, String(up));
  assert.ok(up.startsWith("[PML2] PM-a:"), up);
  ok(demote(a.sid, "--repo x"));
  assert.strictEqual(head(nameNow(a.sid)), PML1);
}));
test("T7-2 the removed side of a promote goes back to [PM] on its next prompt", () => world(() => {
  const a = pm("PM-a", rec({ "o/x": 1 }));
  const c = pm("PM-c");
  assert.strictEqual(head(nameNow(a.sid)), PML2);
  ok(promote(c.sid, "--repo x"));
  assert.strictEqual(head(nameNow(a.sid)), PML1);
  assert.strictEqual(head(nameNow(c.sid)), PML2);
}));
test("T7-2b a removed side that keeps another PML2 repo keeps [PML2]", () => world(() => {
  const a = pm("PM-a", rec({ "o/x": 1, "o/y": 2 }));
  const c = pm("PM-c");
  assert.strictEqual(head(nameNow(a.sid)), PML2);
  ok(promote(c.sid, "--repo x"));
  const again = nameNow(a.sid);
  assert.ok(again === null || head(again) === PML2, String(again));
}));
caseEnd();

caseBegin("pm-level-name-rename", "hooks/user-prompt-submit-issue-title/title.js");
test("T7-3 /pm-rename on a PML2 keeps the [PML2] head with the new name", () => world(() => {
  const a = pm("PM-a", rec({ "o/x": 1 }));
  ok(run(a.sid, "pm-rename", "PM-renamed"));
  const n = nameNow(a.sid);
  assert.ok(typeof n === "string" && n.startsWith("[PML2] PM-renamed:"), String(n));
}));
caseEnd();

caseBegin("pm-level-name-resume", "hooks/pm-session/inherit.js");
// S3 (#3056 p3): the old generation is retired{pml2} (its own pm.pml2 still names o/x), so it heads [PML2-retired], not [PM].
test("T7-4 resume: the new generation heads [PML2], the old one [PML2-retired], and the upstream records successor_session_id", () => world(() => {
  const a = pm("PM-a", rec({ "o/x": 1 }));
  assert.strictEqual(head(nameNow(a.sid)), PML2);
  const d = W.nextSid();
  P.seedState(d);
  root(d);
  ok(run(d, "resume-session", `--from ${a.sid}`));
  assert.strictEqual(pmOf(a.sid).successor_session_id, d, JSON.stringify(pmOf(a.sid)));
  assert.strictEqual(head(nameNow(d)), PML2);
  assert.strictEqual(head(nameNow(a.sid)), PML2_RETIRED);
}));
caseEnd();

caseBegin("pm-level-name-archived", "hooks/user-prompt-submit-issue-title/level.js");
// S3 (#3056 p3): the archived PM is retired{pml2} (it keeps its pml2 key), so it heads [PML2-retired], not [PM].
test("T7-5 /pm-remove that archives a PML2 PM gives [PML2-retired] (the archived PM keeps its pml2 key)", () => world(() => {
  const a = pm("PM-a", rec({ "o/x": 1 }));
  assert.strictEqual(head(nameNow(a.sid)), PML2);
  const issue = pmOf(a.sid).issues[0].number;
  ok(run(a.sid, "pm-remove", `#${issue} done`));
  assert.ok(pmOf(a.sid).archived_at, "the PM was not archived");
  assert.strictEqual(head(nameNow(a.sid)), PML2_RETIRED);
}));
caseEnd();

caseBegin("pm-level-name-cli", "bin/session-name");
test("T7-6 bin/session-name --kind pm prints the [PML2] name the hook gives", () => world(() => {
  const a = pm("PM-a", rec({ "o/x": 1 }));
  const hook = nameNow(a.sid);
  const r = cp.spawnSync(process.execPath, [path.join(P.ROOT, "bin", "session-name"), "--kind", "pm", "--session", a.sid],
    { cwd: W.home, env: Object.assign({}, process.env, { CLAUDE_CODE_SESSION_ID: "" }), encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.strictEqual(head(r.stdout.trim()), PML2, r.stdout);
  assert.strictEqual(r.stdout.trim(), hook, `cli ${r.stdout.trim()} != hook ${hook}`);
}));
caseEnd();
