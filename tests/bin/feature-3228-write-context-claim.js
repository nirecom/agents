"use strict";
// Tests: bin/workflow/lib/workflow-init/phases/write-context.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3228, session-reservations, workflow-init, fail-open
// #3228: writeContext(state, plansDir, sessionId) writes <sid>-context.md, then claims the session's QCD fixer
// reservations (claimed_by = sessionId) through claimFor(sessionId, refsOf(state)); the claim is fail-open.
// The single-issue claim and the held-lock cases live in tests/hooks/feature-3228-session-census/claim-cases.js; this
// file covers several issues, an already-claimed record, no match, an invalid file, no issue, and a failed context write.
// HOME / USERPROFILE point at tmp, so the host-wide <home>/.agents/session-reservations is the fixture's; cwd is a
// non-git tmp dir during each call, so refsOf resolves no real repo.
// TL3 gap: a real /workflow-init run started by a QCD fixer order on a host with a live PML2 session.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, beforeEach, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-wc-claim-"));
const HOME = path.join(TMP, "home");
const NON_GIT = path.join(TMP, "non-git");
for (const d of [HOME, NON_GIT]) fs.mkdirSync(d);
const PINS = { HOME, USERPROFILE: HOME, AGENTS_STATE_DIR: path.join(TMP, "agents-state"), CLAUDE_CONFIG_DIR: path.join(TMP, "cfg") };
const SAVED = Object.keys(PINS).map((k) => [k, process.env[k]]);
Object.assign(process.env, PINS);
const RES_DIR = path.join(HOME, ".agents", "session-reservations");
const RES_FILE = path.join(RES_DIR, "reservations.json");
after(() => {
  for (const [k, v] of SAVED) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  fs.rmSync(TMP, { recursive: true, force: true });
  restore();
});
beforeEach(() => { fs.rmSync(RES_DIR, { recursive: true, force: true }); });

const WC = P.load("bin/workflow/lib/workflow-init/phases/write-context.js");
let nSid = 0;
let nRec = 0;
let nDir = 0;
// sid() -> a fresh session id with a seeded, initialized workflow state.
const sid = () => { const s = P.uuid(0x3228b000 + ++nSid); P.seedState(s, { wfInit: "complete" }); return s; };
const plansDir = () => path.join(TMP, `plans-${++nDir}`);
// rec(issue, o) -> one valid, unclaimed reservation record for 12 h unless o says otherwise.
function rec(issue, o) {
  const now = Date.now();
  return Object.assign({ id: `${process.pid}.w${++nRec}`, purpose: "qcd-fixer", issue, holder_session: P.uuid(0x3228bf00 + nRec), reserved_at: new Date(now).toISOString(), expires_at: new Date(now + 12 * 3600e3).toISOString(), claimed_by: null }, o || {});
}
function seed(list) { fs.mkdirSync(RES_DIR, { recursive: true }); fs.writeFileSync(RES_FILE, typeof list === "string" ? list : JSON.stringify({ version: 1, reservations: list })); }
const records = () => JSON.parse(fs.readFileSync(RES_FILE, "utf8")).reservations;
// run(state, dir, s) -> writeContext's result, called with cwd in the non-git dir.
function run(state, dir, s) {
  const prev = process.cwd();
  process.chdir(NON_GIT);
  try { return WC.writeContext(state, dir, s); } finally { process.chdir(prev); }
}

caseBegin("write-context-claim-match", "bin/workflow/lib/workflow-init/phases/write-context.js");
test("a session with two issues claims both of its reservations and leaves another repo's record alone", () => {
  const s = sid();
  const other = rec("o/other#7601");
  seed([rec("o/wc#7601"), rec("o/wc#7602"), other]);
  const dir = plansDir();
  assert.deepStrictEqual(run({ issues: [7601, 7602], repo_map: { 0: "o/wc", 1: "o/wc" } }, dir, s), { done: false });
  assert.ok(fs.existsSync(path.join(dir, `${s}-context.md`)), "no context.md");
  const all = records();
  assert.deepStrictEqual(all.filter((r) => r.issue.startsWith("o/wc#")).map((r) => r.claimed_by), [s, s], JSON.stringify(all));
  assert.deepStrictEqual(all.find((r) => r.id === other.id), other);
});
test("a record another session already claimed keeps its claimer", () => {
  const s = sid();
  const first = P.uuid(0x3228bfff);
  const taken = rec("o/wc#7603", { claimed_by: first });
  seed([taken]);
  assert.deepStrictEqual(run({ issues: [7603], repo_map: { 0: "o/wc" } }, plansDir(), s), { done: false });
  assert.deepStrictEqual(records(), [taken]);
});
caseEnd();

caseBegin("write-context-claim-no-op", "bin/workflow/lib/workflow-init/phases/write-context.js");
test("no matching reservation -> {done: false} and the file is left byte for byte", () => {
  seed([rec("o/wc#7699")]);
  const before = fs.readFileSync(RES_FILE, "utf8");
  assert.deepStrictEqual(run({ issues: [7604], repo_map: { 0: "o/wc" } }, plansDir(), sid()), { done: false });
  assert.strictEqual(fs.readFileSync(RES_FILE, "utf8"), before);
});
test("an invalid reservations file fails open: {done: false}, context.md written, the file untouched", () => {
  seed("{not json");
  const s = sid();
  const dir = plansDir();
  assert.deepStrictEqual(run({ issues: [7605], repo_map: { 0: "o/wc" } }, dir, s), { done: false });
  assert.ok(fs.existsSync(path.join(dir, `${s}-context.md`)), "no context.md");
  assert.strictEqual(fs.readFileSync(RES_FILE, "utf8"), "{not json");
});
test("a session with no issue claims nothing and creates no reservations dir", () => {
  assert.deepStrictEqual(run({ issues: [] }, plansDir(), sid()), { done: false });
  assert.ok(!fs.existsSync(RES_DIR), "the reservations dir was created");
});
caseEnd();

caseBegin("write-context-claim-after-write", "bin/workflow/lib/workflow-init/phases/write-context.js");
test("a failed context write -> blocked context_write_failed, and the reservation stays unclaimed", () => {
  seed([rec("o/wc#7606")]);
  const blocker = path.join(TMP, `plans-file-${++nDir}`);
  fs.writeFileSync(blocker, "a file, not a dir");
  const r = run({ issues: [7606], repo_map: { 0: "o/wc" } }, blocker, sid());
  assert.strictEqual(r.blocked, true, JSON.stringify(r));
  assert.strictEqual(r.reason, "context_write_failed");
  assert.strictEqual(records()[0].claimed_by, null);
});
caseEnd();
