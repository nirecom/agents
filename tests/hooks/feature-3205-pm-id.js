"use strict";
// tests/hooks/feature-3205-pm-id.js
// Tests: hooks/pm-session/pm-id.js, hooks/pm-session/scan.js, hooks/pm-session/schema.js, hooks/pm-session/writer.js, hooks/pm-session/rename.js, hooks/pm-session/inherit.js
// Tags: TL2, scope:issue-specific, issue-3205, pm-session, pm-id, user-prompt-submit
// #3205: the PM id (shape, what it must not collide with in every state root, regeneration on a collision), the PM
// name rules of /pm-init (case-insensitive duplicates, reuse after the end, reuse before the migration is done, an
// id-shaped name), the name kept with the id by /pm-rename and /resume-session --from, resolvePmRef and pmKeyOf. The id is drawn under a crypto.randomBytes stub; the forge is the fake gh.
// TL3 gap: the warning for an id-shaped name is checked in the writer's result, not as the user sees it in a live session.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-id-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const W = require("./feature-2941-pm-writer/fixture");
const { P } = W;
const PM_ID_RE = /^pm-[a-z2-7]{10}$/;
const DONE = { version: 1, local_done_at: "2026-12-01T00:00:00.000Z", notes_done_at: "2026-12-01T00:00:00.000Z", done_at: "2026-12-01T00:00:00.000Z" };
const markDone = () => fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, "pm-id-migration.json"), JSON.stringify(DONE));
const idOf = (x) => (x && (x.id || (x.pm && x.pm.id))) || null;
const fresh = () => { const sid = W.nextSid(); P.seedState(sid); return sid; };
const accepted = (r) => !W.blocked(r) && !r.threw;
const init = (args) => { const sid = fresh(); return { sid, r: W.write(sid, P.wrapped("pm-init", args)) }; };
const seedId = (o) => { const sid = W.nextSid(); P.seedPm(sid, P.pm(Object.assign({ issues: [] }, o))); return sid; };

// withBytes(pick, fn) — crypto.randomBytes answers pick(callIndex) filled to the asked size while fn runs.
function withBytes(pick, fn) {
  const real = crypto.randomBytes;
  let i = 0;
  crypto.randomBytes = (size) => Buffer.alloc(size, pick(i++));
  try { return fn(); } finally { crypto.randomBytes = real; }
}
// inLegacyHome(fn) — the state dir is unpinned under a temp HOME, so listStateRoots() is [cur, old]:
// <home>/.workflow-state and the legacy <home>/.claude/projects/workflow. The plans dir stays pinned in the temp home.
function inLegacyHome(fn) {
  const keys = ["WORKFLOW_STATE_DIR", "WORKFLOW_PLANS_DIR", "HOME", "USERPROFILE"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pm-id-home-"));
  const roots = [path.join(home, ".workflow-state"), path.join(home, ".claude", "projects", "workflow")].map((r) => path.resolve(r));
  for (const d of [...roots, path.join(home, ".workflow-plans")]) fs.mkdirSync(d, { recursive: true });
  Object.assign(process.env, { HOME: home, USERPROFILE: home, WORKFLOW_PLANS_DIR: path.join(home, ".workflow-plans") });
  delete process.env.WORKFLOW_STATE_DIR;
  try { return fn(roots); } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    fs.rmSync(home, { recursive: true, force: true });
  }
}
// at(root, fn) — fn runs with the state dir pinned to root, so the seeding and reading helpers write and read there.
function at(root, fn) {
  const saved = process.env.WORKFLOW_STATE_DIR;
  process.env.WORKFLOW_STATE_DIR = root;
  try { return fn(); } finally { if (saved === undefined) delete process.env.WORKFLOW_STATE_DIR; else process.env.WORKFLOW_STATE_DIR = saved; }
}
// idOfBytes(b) -> the id /pm-init draws when every random byte is b (read back from a throwaway state dir).
function idOfBytes(b) {
  return W.alone(() => {
    markDone();
    const { sid, r } = withBytes(() => b, () => init("PM-probe theme"));
    assert.ok(accepted(r), W.brief(r));
    return P.readPm(sid).id;
  });
}

caseBegin("pm-id-shape-and-collision", "hooks/pm-session/pm-id.js");
test("I1 PM_ID_RE is pm- plus 10 base32 lower-case characters, and /pm-init stores id and name without a tag", () => {
  const re = P.load("hooks/pm-session/pm-id.js").PM_ID_RE;
  assert.ok(re instanceof RegExp, "pm-id.js does not export PM_ID_RE");
  for (const ok of ["pm-abcdefghij", "pm-a2b3c4d5e7"]) assert.ok(re.test(ok), ok);
  for (const bad of ["pm-abcdefghi", "pm-abcdefghijk", "PM-abcdefghij", "pm-abcdefgh01", "pm-abcdefgh8z"]) assert.ok(!re.test(bad), bad);
  W.alone(() => {
    markDone();
    const { sid, r } = init("PM-shape theme");
    assert.ok(accepted(r), W.brief(r));
    const pm = P.readPm(sid);
    assert.match(String(pm.id), PM_ID_RE);
    assert.strictEqual(pm.name, "PM-shape");
    assert.ok(!("tag" in pm), JSON.stringify(pm));
  });
});
const SOURCES = [
  ["another PM's id", (x) => seedId({ id: x, name: "PM-src1" })],
  ["a name (case-insensitive)", (x) => seedId({ id: "pm-zzzzzzzzzz", name: x.toUpperCase() })],
  ["a legacy tag", (x) => seedId({ id: "pm-yyyyyyyyyy", name: "PM-src3", legacy_tags: [x] })],
];
for (const [label, seed] of SOURCES) {
  test(`I2 a drawn id equal to ${label} is drawn again`, () => {
    const x = idOfBytes(0);
    W.alone(() => {
      markDone();
      seed(x);
      const { sid, r } = withBytes((i) => (i === 0 ? 0 : 7), () => init("PM-redraw theme"));
      assert.ok(accepted(r), W.brief(r));
      const id = P.readPm(sid).id;
      assert.match(String(id), PM_ID_RE);
      assert.notStrictEqual(id.toLowerCase(), x.toLowerCase());
    });
  });
}
test("I2 a drawn id equal to an ended PM's id kept in the legacy state root (listStateRoots()[1]) is drawn again", () => {
  const x = idOfBytes(0);
  inLegacyHome(([cur, old]) => {
    const roots = P.load("hooks/workflow-state/state-io/state-root.js").listStateRoots();
    assert.deepStrictEqual(roots.map((r) => path.resolve(r)), [cur, old], "the case does not run with a legacy root listed");
    fs.writeFileSync(path.join(cur, "pm-id-migration.json"), JSON.stringify(DONE));
    const ended = W.nextSid();
    at(old, () => P.seedPm(ended, P.pm({ id: x, name: "PM-src4", issues: [], archived_at: "2026-11-02T00:00:00.000Z" })));
    assert.ok(fs.existsSync(path.join(old, `${ended}.json`)) && !fs.existsSync(path.join(cur, `${ended}.json`)));
    const sid = W.nextSid();
    at(cur, () => P.seedState(sid));
    const r = withBytes((i) => (i === 0 ? 0 : 7), () => W.write(sid, P.wrapped("pm-init", "PM-redraw theme")));
    assert.ok(accepted(r), W.brief(r));
    const id = at(cur, () => (P.readPm(sid) || {}).id);
    assert.match(String(id), PM_ID_RE);
    assert.notStrictEqual(id.toLowerCase(), x.toLowerCase(), "the id of the PM in the legacy root was reused");
  });
});
// The legacy holder is migrated before the stub is armed: the migration draws ids of its own (an id-shaped old
// tag is an ordinary name since #3205), which would otherwise consume the stubbed draws meant for /pm-init.
test("I3 an old tag, retired tag or rename_pending equal to the drawn id is a collision too (kept as a legacy value)", () => {
  const x = idOfBytes(0);
  for (const extra of [{ tag: x }, { tag: "PM-rt", retired_tags: [x] }, { tag: "PM-rp", rename_pending: { from: "PM-rp", to: x } }]) {
    W.alone(() => {
      const holder = W.nextSid();
      P.seedPm(holder, Object.assign(P.pm({ tag: extra.tag, issues: [] }), extra));
      P.load("hooks/pm-session/scan.js").listPmFiles();
      assert.match(String(P.readPm(holder).id), PM_ID_RE, JSON.stringify(P.readPm(holder)));
      assert.ok(P.load("hooks/pm-session/scan.js").idInUse(x), `${x} is not reserved after the migration: ${JSON.stringify(P.readPm(holder))}`);
      const { sid, r } = withBytes((i) => (i === 0 ? 0 : 7), () => init("PM-unmig theme"));
      assert.ok(accepted(r), W.brief(r));
      assert.notStrictEqual(String(P.readPm(sid).id).toLowerCase(), x.toLowerCase(), JSON.stringify(extra));
    });
  }
});
test("I4 16 collisions in a row refuse /pm-init and write nothing", () => {
  const x = idOfBytes(0);
  W.alone(() => {
    markDone();
    seedId({ id: x, name: "PM-full" });
    const { sid, r } = withBytes(() => 0, () => init("PM-never theme"));
    W.assertBlocked(r);
    assert.strictEqual(P.readPm(sid), undefined);
  });
});
caseEnd();

caseBegin("pm-name-rules", "hooks/pm-session/writer.js");
test("N1 a name that differs only in case from a live PM's name is refused", () => W.alone(() => {
  markDone();
  seedId({ id: "pm-aaaaaaaaaa", name: "PM-dup" });
  const { sid, r } = init("pm-DUP theme");
  W.assertBlocked(r);
  assert.ok(r.block.includes("PM-dup"), r.block);
  assert.strictEqual(P.readPm(sid), undefined);
}));
test("N2 the name of an ended PM is free again once the migration is done, under a new id", () => W.alone(() => {
  markDone();
  seedId({ id: "pm-aaaaaaaaaa", name: "PM-end", archived_at: "2026-11-02T00:00:00.000Z" });
  const { sid, r } = init("PM-end theme");
  assert.ok(accepted(r), W.brief(r));
  assert.strictEqual(P.readPm(sid).name, "PM-end");
  assert.notStrictEqual(P.readPm(sid).id, "pm-aaaaaaaaaa");
}));
for (const [label, o] of [["an ended PM's name", { name: "PM-pre" }], ["a legacy tag", { name: "PM-other", legacy_tags: ["PM-pre"] }]]) {
  test(`N3 before done_at, reusing ${label} is refused with the migrate-ids and another-name exits`, () => W.alone(() => {
    seedId(Object.assign({ id: "pm-aaaaaaaaaa", archived_at: "2026-11-02T00:00:00.000Z" }, o));
    const { sid, r } = init("PM-pre theme");
    W.assertBlocked(r);
    assert.ok(r.block.includes("node bin/pm-state migrate-ids"), r.block);
    assert.match(r.block, /another name|different name/i);
    assert.strictEqual(P.readPm(sid), undefined);
  }));
}
test("N4 a name shaped like a PM id is accepted with a warning naming the clash", () => W.alone(() => {
  markDone();
  seedId({ id: "pm-abcdefghij", name: "PM-real" });
  const { sid, r } = init("pm-abcdefghij theme");
  assert.ok(accepted(r), W.brief(r));
  assert.strictEqual(P.readPm(sid).name, "pm-abcdefghij");
  assert.notStrictEqual(P.readPm(sid).id, "pm-abcdefghij");
  assert.match(`${r.notice || ""}\n${r.context || ""}`, /warn/i, W.brief(r));
}));
test("N5 /pm-rename changes the PM name and keeps the PM id", () => W.alone(() => {
  markDone();
  const sid = seedId({ id: "pm-rrrrrrrrrr", name: "PM-before", issues: [8500] });
  const r = W.write(sid, P.wrapped("pm-rename", "PM-after"));
  assert.ok(accepted(r), W.brief(r));
  const pm = P.readPm(sid);
  assert.strictEqual(pm.id, "pm-rrrrrrrrrr", JSON.stringify(pm));
  assert.strictEqual(pm.name, "PM-after", JSON.stringify(pm));
  assert.ok(!("tag" in pm) && !("retired_tags" in pm) && !("rename_pending" in pm), JSON.stringify(pm));
  assert.deepStrictEqual(W.nums(pm), [8500]);
}));
test("N7 /pm-rename to a name that differs only in case from another live PM's name is refused", () => W.alone(() => {
  markDone();
  seedId({ id: "pm-tttttttttt", name: "PM-taken" });
  const sid = seedId({ id: "pm-ssssssssss", name: "PM-mine" });
  const r = W.write(sid, P.wrapped("pm-rename", "pm-TAKEN"));
  W.assertBlocked(r);
  assert.ok(r.block.includes("PM-taken"), r.block);
  assert.deepStrictEqual([P.readPm(sid).id, P.readPm(sid).name], ["pm-ssssssssss", "PM-mine"]);
}));
test("N7 /pm-rename may change only the case of its own name", () => W.alone(() => {
  markDone();
  const sid = seedId({ id: "pm-cccccccccc", name: "PM-case" });
  const r = W.write(sid, P.wrapped("pm-rename", "pm-CASE"));
  assert.ok(accepted(r), W.brief(r));
  assert.deepStrictEqual([P.readPm(sid).id, P.readPm(sid).name], ["pm-cccccccccc", "pm-CASE"]);
}));
test("N6 /resume-session --from carries the PM id and the PM name over to the new session unchanged", () => W.alone(() => {
  markDone();
  const up = seedId({ id: "pm-iiiiiiiiii", name: "PM-carried", issues: [8500] });
  const down = fresh();
  const r = W.write(down, P.wrapped("resume-session", `--from ${up}`));
  assert.ok(accepted(r), W.brief(r));
  const pm = P.readPm(down);
  assert.ok(pm, `the inherit wrote no pm: ${W.brief(r)}`);
  assert.strictEqual(pm.id, "pm-iiiiiiiiii", JSON.stringify(pm));
  assert.strictEqual(pm.name, "PM-carried", JSON.stringify(pm));
  assert.ok(!("tag" in pm), JSON.stringify(pm));
  assert.strictEqual(P.readPm(up).id, "pm-iiiiiiiiii");
}));
caseEnd();

// A state file that cannot be parsed may be a PM state: its PM name and holdings are unknown, so /pm-init (with or
// without issues) and /pm-rename refuse, naming the file and the fix-or-delete exit, and write no state.
caseBegin("pm-unreadable-state-refusal", "hooks/pm-session/writer.js");
const brokenFile = () => { const file = P.statePath(W.nextSid()); fs.writeFileSync(file, "{ not json"); return path.basename(file); };
const assertUnreadableRefusal = (r, base) => {
  W.assertBlocked(r);
  assert.ok(r.block.includes(base), r.block);
  assert.match(r.block, /fix/i, r.block);
  assert.match(r.block, /delete/i, r.block);
};
for (const [label, args] of [["with an issue", "PM-ur1 #8500 theme"], ["with no issue", "PM-ur2 theme"]]) {
  test(`U1 /pm-init ${label} is refused while a state file cannot be read, and writes no PM state`, () => W.alone(() => {
    markDone();
    const base = brokenFile();
    const { sid, r } = init(args);
    assertUnreadableRefusal(r, base);
    assert.strictEqual(P.readPm(sid), undefined, JSON.stringify(P.readPm(sid)));
  }));
}
test("U2 /pm-rename is refused while a state file cannot be read, and keeps the PM name", () => W.alone(() => {
  markDone();
  const sid = seedId({ id: "pm-uuuuuuuuuu", name: "PM-keep" });
  const before = P.raw(sid);
  const base = brokenFile();
  const r = W.write(sid, P.wrapped("pm-rename", "PM-moved"));
  assertUnreadableRefusal(r, base);
  assert.deepStrictEqual(P.raw(sid).pm, before.pm);
}));
caseEnd();

caseBegin("pm-ref-resolution-and-key", "hooks/pm-session/scan.js");
const entry = (pm, n) => ({ session_id: P.uuid(0x32051000 + n), file: `f${n}.json`, pm });
const A = entry(P.pm({ id: "pm-aaaaaaaaaa", name: "PM-a" }), 1);
const B = entry(P.pm({ id: "pm-bbbbbbbbbb", name: "pm-aaaaaaaaaa" }), 2);
const C = entry(P.pm({ tag: "PM-leg" }), 3);
const D = entry(P.pm({ id: "pm-dddddddddd", name: "PM-d", legacy_tags: ["PM-dold"] }), 4);
const cands = [A, B, C, D];
test("R1 resolvePmRef takes an id first, then a name (case-insensitive), then a legacy tag", () => {
  const S = P.load("hooks/pm-session/scan.js");
  assert.strictEqual(idOf(S.resolvePmRef("pm-bbbbbbbbbb", cands).pm), "pm-bbbbbbbbbb");
  assert.strictEqual(idOf(S.resolvePmRef("pm-A", cands).pm), "pm-aaaaaaaaaa");
  const leg = S.resolvePmRef("pm-leg", cands).pm;
  assert.strictEqual(leg && (leg.pm || leg).tag, "PM-leg", JSON.stringify(leg));
  assert.strictEqual(idOf(S.resolvePmRef("pm-DOLD", cands).pm), "pm-dddddddddd");
  assert.deepStrictEqual(S.resolvePmRef("PM-none", cands), { pm: null });
});
test("R2 a value that is A's id and B's name goes to A and reports B as shadowed (B stays reachable by its id)", () => {
  const S = P.load("hooks/pm-session/scan.js");
  const r = S.resolvePmRef("pm-aaaaaaaaaa", cands);
  assert.strictEqual(idOf(r.pm), "pm-aaaaaaaaaa");
  assert.ok(JSON.stringify(r.shadowed || null).includes("pm-bbbbbbbbbb"), JSON.stringify(r));
  assert.strictEqual(idOf(S.resolvePmRef("pm-bbbbbbbbbb", cands).pm), "pm-bbbbbbbbbb");
});
test("R3 pmKeyOf is the id, or legacy:<lower tag> before the migration", () => {
  const S = P.load("hooks/pm-session/schema.js");
  assert.strictEqual(S.pmKeyOf({ id: "pm-aaaaaaaaaa", name: "PM-a" }), "pm-aaaaaaaaaa");
  assert.strictEqual(S.pmKeyOf({ tag: "PM-Ab" }), "legacy:pm-ab");
});
caseEnd();
