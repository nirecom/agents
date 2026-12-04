"use strict";
// Tests: hooks/pm-session/pm-lock.js, hooks/pm-session/writer.js, hooks/pm-session/inherit.js, bin/lib/pm-state/cli.js, hooks/pm-session/rename.js, bin/lib/pm-state/owner.js, bin/lib/pm-notify/mailbox.js
// Tags: TL2, scope:common, pm-session, pm-lock, generation, issue-2942, issue-3205, pm-rename, owner, pm-mailbox
// #2942 S7: every PM write path (init, add, remove, inherit, set-sequence, set-reason, rename) runs under the PM lock,
// so a competing inherit or same-name init waits and is refused; an old generation's write is refused.
// TL3 gap (what this test does NOT catch):
// - two real UserPromptSubmit hooks of two Claude Code sessions firing in the same second;
// - lock contention across state roots other than the pinned WORKFLOW_STATE_DIR.
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
const X = require("../lib/pm-s3-fixture");
const { P } = X;
after(() => { restore(); });
// The PM id migration is recorded as done, so the writer takes the #3205 contract (PM id + PM name) only.
fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, "pm-id-migration.json"), JSON.stringify({
  version: 1, local_done_at: "2026-12-01T00:00:00.000Z", notes_done_at: "2026-12-01T00:00:00.000Z", done_at: "2026-12-01T00:00:00.000Z",
}));

const B32 = "abcdefghijklmnopqrstuvwxyz234567";
// idOf(k) -> a PM id (pm- + 10 base32 chars) unique per k.
function idOf(k) {
  let s = "";
  for (let i = 0, v = k; i < 7; i++, v = Math.floor(v / 32)) s = B32[v % 32] + s;
  return `pm-gen${s}`;
}
let n = 0;
const sid = () => P.uuid(0x29420200 + (++n));
const name = () => `PM-gen${++n}`;
const busy = (r) => typeof r.block === "string" && /pm-lock-busy/.test(r.block);
// seed(o) -> sid of an id-shaped PM; o.id pins the id (generations of one PM share it).
const seed = (o) => { const s = sid(); P.seedPm(s, P.pm(Object.assign({ id: idOf(n), name: name() }, o))); return s; };
const noPm = (s) => !P.exists(s) || P.readPm(s) === undefined || P.readPm(s) === null;

// PATHS: each sets up its own PM and returns run() -> {refused, text} plus check() that nothing was written.
const PATHS = {
  init: () => { const s = sid(); const t = name(); return { run: () => X.write(s, P.wrapped("pm-init", `${t} #9701 theme`)), check: () => assert.ok(noPm(s)) }; },
  add: () => { const s = seed({ issues: [9711] }); const b = P.readPm(s); return { run: () => X.write(s, P.wrapped("pm-add", "#9712 reason")), check: () => assert.deepStrictEqual(P.readPm(s), b) }; },
  remove: () => { const s = seed({ issues: [9721, 9722] }); const b = P.readPm(s); return { run: () => X.write(s, P.wrapped("pm-remove", "#9722 reason")), check: () => assert.deepStrictEqual(P.readPm(s), b) }; },
  inherit: () => { const up = seed({ issues: [9731] }); const d = sid(); P.seedState(d); return { run: () => X.write(d, P.wrapped("resume-session", `--from ${up}`)), check: () => assert.ok(noPm(d)) }; },
  "set-sequence": () => { const s = seed({ issues: [9741] }); const b = P.readPm(s); return { run: () => X.cli(["set-sequence", "--file", X.seqFile(X.table([9741]))], s), check: () => assert.deepStrictEqual(P.readPm(s), b) }; },
  "set-reason": () => { const s = seed({ issues: [9751], assignment_log: X.unstatedLog([9751]) }); const b = P.readPm(s); return { run: () => X.cli(["set-reason", "--text", "late reason"], s), check: () => assert.deepStrictEqual(P.readPm(s), b) }; },
  rename: () => { const s = seed({ issues: [9761] }); const b = P.readPm(s); return { run: () => X.write(s, P.wrapped("pm-rename", `PM-ren${n}`)), check: () => assert.deepStrictEqual(P.readPm(s), b) }; },
};
const textOf = (r) => `${r.block || ""}${r.err || ""}${r.threw || ""}`;
const refused = (r) => Boolean(r.block) || (r.code !== undefined && r.code !== 0);

caseBegin("every-pm-path-waits-for-the-lock", "hooks/pm-session/pm-lock.js");
for (const [op, mk] of Object.entries(PATHS)) {
  test(`L-${op}: a live holder makes ${op} wait about 1500 ms, then refuse with pm-lock-busy and write nothing`, () => {
    const p = mk();
    const h = X.holdLock();
    let r;
    try { r = p.run(); } finally { h.release(); }
    assert.ok(refused(r) && /pm-lock-busy/.test(textOf(r)), JSON.stringify(r));
    assert.ok(r.ms >= 1000 && r.ms < 6000, `waited ${r.ms} ms`);
    p.check();
  });
}
caseEnd();

// raced(competitor, fn) -> {r, seen}: competitor (its own process) starts at the first PM scan this process makes
// while it holds pm.lock, so it meets a held lock; r is fn()'s result, seen the competitor's. Both listings count:
// /pm-init and /pm-rename scan through listPmFilesReport (they refuse on an unreadable state file).
function raced(competitor, fn) {
  const scanMod = P.load("hooks/pm-session/scan.js");
  const names = ["listPmFiles", "listPmFilesReport"];
  const orig = Object.fromEntries(names.map((k) => [k, scanMod[k]]));
  let seen = null;
  for (const k of names) {
    scanMod[k] = (...a) => {
      if (!seen && fs.existsSync(X.lockPath())) seen = competitor();
      return orig[k].apply(scanMod, a);
    };
  }
  let r;
  try { r = fn(); } finally { Object.assign(scanMod, orig); }
  return { r, seen };
}

caseBegin("writer-competitors-are-serialized", "hooks/pm-session/writer.js");
test("W1 init vs a same-name init: the competitor is refused with pm-lock-busy; only the first holds the name", () => {
  const a = sid(); const b = sid(); const t = name();
  P.seedState(b);
  const { r, seen } = raced(() => X.childWrite(b, P.wrapped("pm-init", `${t} #9801 theme`)), () => X.write(a, P.wrapped("pm-init", `${t} #9802 theme`)));
  assert.ok(seen && busy(seen), JSON.stringify(seen));
  assert.ok(!r.block && !r.threw, JSON.stringify(r));
  assert.strictEqual(P.readPm(a).name, t);
  assert.ok(noPm(b), JSON.stringify(P.readPm(b)));
});
for (const [op, args, issues] of [["add", "#9812 reason", [9811]], ["remove", "#9822 reason", [9821, 9822]], ["rename", null, [9831]]]) {
  test(`W-${op}: an inherit of the same PM during /pm-${op} is refused with pm-lock-busy; /pm-${op} lands`, () => {
    const s = seed({ issues });
    const d = sid();
    P.seedState(d);
    const { r, seen } = raced(() => X.childWrite(d, P.wrapped("resume-session", `--from ${s}`)), () => X.write(s, P.wrapped(`pm-${op}`, args || `PM-ren${n}`)));
    assert.ok(seen && busy(seen), JSON.stringify(seen));
    assert.ok(!r.block && !r.threw, JSON.stringify(r));
    assert.ok(noPm(d), "the competing inherit wrote a generation");
  });
}
caseEnd();

caseBegin("inherit-competitors-are-serialized", "hooks/pm-session/inherit.js");
test("I1 two inherits from one upstream: the second waits and is refused; one current generation results", () => {
  const up = seed({ issues: [9901], sequence: { updated_at: "2026-11-02T00:00:00.000Z", tables: X.table([9901]).tables } });
  const d1 = sid(); const d2 = sid();
  P.seedState(d1); P.seedState(d2);
  let seen = null;
  const fetchAncestorChains = (refs, o) => {
    if (!seen) seen = X.childWrite(d2, P.wrapped("resume-session", `--from ${up}`));
    return require("../../bin/lib/forge-issue-links").fetchAncestorChains(refs, o);
  };
  const r = X.write(d1, P.wrapped("resume-session", `--from ${up}`), { fetchAncestorChains });
  assert.ok(seen && busy(seen), JSON.stringify(seen));
  assert.ok(!r.block && !r.threw && P.readPm(d1), JSON.stringify(r));
  assert.ok(noPm(d2));
});
caseEnd();

caseBegin("old-generation-writes-are-refused", "bin/lib/pm-state/cli.js");
// generations(o) -> two generations of one PM (same PM id and name); cur is the newer.
function generations(o) {
  const id = idOf(0x4000 + (++n));
  const t = name();
  const old = seed(Object.assign({ id, name: t, current_since: "2026-11-01T00:00:00.000Z" }, o));
  const cur = seed(Object.assign({ id, name: t, current_since: "2026-11-05T00:00:00.000Z" }, o));
  return { t, old, cur };
}
test("G1 set-sequence from an old generation exits non-zero with stale-generation", () => {
  const g = generations({ issues: [9951] });
  const b = P.readPm(g.old);
  const r = X.cli(["set-sequence", "--file", X.seqFile(X.table([9951]))], g.old);
  assert.notStrictEqual(r.code, 0, JSON.stringify(r));
  assert.match(r.err, /stale-generation/);
  assert.deepStrictEqual(P.readPm(g.old), b);
});
test("G2 set-reason from an old generation exits non-zero with stale-generation", () => {
  const g = generations({ issues: [9961], assignment_log: X.unstatedLog([9961]) });
  const b = P.readPm(g.old);
  const r = X.cli(["set-reason", "--text", "late reason"], g.old);
  assert.notStrictEqual(r.code, 0, JSON.stringify(r));
  assert.match(r.err, /stale-generation/);
  assert.deepStrictEqual(P.readPm(g.old), b);
});
test("G3 set-sequence from a competitor-free current generation still writes (no false refusal)", () => {
  const g = generations({ issues: [9971] });
  const r = X.cli(["set-sequence", "--file", X.seqFile(X.table([9971]))], g.cur);
  assert.strictEqual(r.code, 0, JSON.stringify(r));
});
test("G4 an inherit of the PM during set-sequence is refused with pm-lock-busy; the table lands", () => {
  const s = seed({ issues: [9981] });
  const d = sid();
  P.seedState(d);
  let seen = null;
  const fetchAncestorChains = (refs, o) => {
    if (!seen) seen = X.childWrite(d, P.wrapped("resume-session", `--from ${s}`));
    return require("../../bin/lib/forge-issue-links").fetchAncestorChains(refs, o);
  };
  const r = X.cli(["set-sequence", "--file", X.seqFile(X.table([9981]))], s, { fetchAncestorChains });
  assert.ok(seen && busy(seen), JSON.stringify(seen));
  assert.strictEqual(r.code, 0, JSON.stringify(r));
  assert.ok(noPm(d));
});
caseEnd();

caseBegin("set-reason-vs-inherit-race", "bin/lib/pm-state/cli.js");
test("G5 an inherit of the PM during set-reason is refused with pm-lock-busy; the reason lands", () => {
  const s = seed({ issues: [9985], assignment_log: X.unstatedLog([9985]) });
  const d = sid();
  P.seedState(d);
  // set-reason has no forge call to hook, so the competitor starts from the first PM scan made while pm.lock is held.
  const { r, seen } = raced(() => X.childWrite(d, P.wrapped("resume-session", `--from ${s}`)), () => X.cli(["set-reason", "--text", "raced reason"], s));
  assert.ok(seen && busy(seen), JSON.stringify(seen));
  assert.strictEqual(r.code, 0, JSON.stringify(r));
  assert.strictEqual(P.readPm(s).assignment_log.slice(-1)[0].reason, "raced reason");
  assert.ok(noPm(d), "the competing inherit wrote a generation");
});
caseEnd();

caseBegin("old-generation-rename-is-refused", "hooks/pm-session/rename.js");
test("R1 /pm-rename from an old generation is refused and leaves both generations as they were", () => {
  const g = generations({ issues: [9991] });
  const b = { old: P.readPm(g.old), cur: P.readPm(g.cur) };
  const r = X.write(g.old, P.wrapped("pm-rename", `PM-ren${n}`));
  assert.ok(typeof r.block === "string" && /generation/i.test(r.block), JSON.stringify(r));
  assert.deepStrictEqual({ old: P.readPm(g.old), cur: P.readPm(g.cur) }, b);
});
caseEnd();

// #2942 S10 / #3205: /pm-rename <new> checks the name like /pm-init and changes only pm.name under the PM lock;
// the PM id, the issues, the mailbox (keyed by the PM id) and every reference by id stay as they are.
// TL3 gap: the session name shown by a live Claude Code session after the name changes (title hook re-reads per prompt).
let rnN = 0;
const rnSid = () => P.uuid(0x29420500 + (++rnN));
const rnSeed = (o) => { const s = rnSid(); P.seedPm(s, P.pm(Object.assign({ id: idOf(0x8000 + rnN) }, o))); return s; };
const rename = (s, arg) => X.write(s, P.wrapped("pm-rename", arg));
const ok = (r) => !r.block && !r.threw;

caseBegin("rename-requirements", "hooks/pm-session/rename.js");
test("RN1 an accepted rename changes only the PM name; the PM id and everything else carry over", () => {
  const s = rnSeed({ name: "PM-rn1", issues: [10301, 10302, 10303], assignment_log: X.unstatedLog([10301, 10302, 10303]) });
  const before = P.readPm(s);
  const r = rename(s, "PM-rn1-new");
  assert.ok(ok(r), JSON.stringify(r));
  assert.match(String(r.context), /renamed_from=PM-rn1/);
  const pm = P.readPm(s);
  assert.strictEqual(pm.name, "PM-rn1-new");
  assert.strictEqual(pm.id, before.id, "a rename must keep the PM id");
  for (const k of ["tag", "retired_tags", "rename_pending"]) assert.strictEqual(pm[k], undefined, `${k} is written by a rename`);
  for (const k of ["issues", "sequence", "assignment_log", "current_since"]) assert.deepStrictEqual(pm[k], before[k], `${k} must carry over`);
});
test("RN2 a malformed new name is refused like /pm-init; nothing is written", () => {
  const s = rnSeed({ name: "PM-rn2", issues: [10311] });
  const before = P.readPm(s);
  const r = rename(s, "PM_bad!tag");
  assert.ok(typeof r.block === "string" && r.block.length > 0, JSON.stringify(r));
  assert.deepStrictEqual(P.readPm(s), before);
});
test("RN3 renaming to a live PM's name (any case) is refused as already used; nothing is written", () => {
  rnSeed({ name: "PM-rn3-busy", issues: [] });
  const s = rnSeed({ name: "PM-rn3-me", issues: [10321] });
  const before = P.readPm(s);
  const r = rename(s, "pm-RN3-busy");
  assert.ok(typeof r.block === "string" && r.block.includes("PM-rn3-busy"), JSON.stringify(r));
  assert.deepStrictEqual(P.readPm(s), before);
});
test("RN3b renaming to an ended PM's name is accepted; the ended PM keeps its own PM id", () => {
  const ended = rnSeed({ name: "PM-rn3-ended", issues: [], archived_at: "2026-11-10T00:00:00.000Z" });
  const endedBefore = P.readPm(ended);
  const s = rnSeed({ name: "PM-rn3b-me", issues: [10325] });
  const r = rename(s, "PM-rn3-ended");
  assert.ok(ok(r), JSON.stringify(r));
  assert.strictEqual(P.readPm(s).name, "PM-rn3-ended");
  assert.notStrictEqual(P.readPm(s).id, endedBefore.id);
  assert.deepStrictEqual(P.readPm(ended), endedBefore);
});
test("RN4 after a rename the old name is free for /pm-init, and the new PM gets a PM id of its own", () => {
  const s = rnSeed({ name: "PM-rn4", issues: [10331] });
  assert.ok(ok(rename(s, "PM-rn4-new")));
  assert.strictEqual(P.readPm(s).name, "PM-rn4-new", "the rename itself did not land");
  const other = rnSid();
  P.seedState(other);
  const r = X.write(other, P.wrapped("pm-init", "PM-rn4 #10339 theme"));
  assert.ok(ok(r), JSON.stringify(r));
  assert.strictEqual(P.readPm(other).name, "PM-rn4");
  assert.notStrictEqual(P.readPm(other).id, P.readPm(s).id, "a PM id was reused");
});
test("RN5 /pm-rename mid-sentence (not the leading command) renames nothing", () => {
  const s = rnSeed({ name: "PM-rn5", issues: [10341] });
  const before = P.readPm(s);
  X.write(s, "please run /pm-rename PM-rn5-new later");
  assert.deepStrictEqual(P.readPm(s), before);
});
caseEnd();

const ids = (box) => X.readBox(box).map((e) => e.id).sort();
const note = (id, k) => ({ id, point: "start", issue: `o/r#${k}` });

caseBegin("rename-keeps-the-mailbox", "hooks/pm-session/rename.js");
test("RM1 the PM's mailbox stays under its PM id across a rename; no box appears under either name", () => {
  const s = rnSeed({ name: "PM-rm1", issues: [10501] });
  const id = P.readPm(s).id;
  X.writeBox(id, [note("n-rm1-a", 10501), note("n-rm1-b", 10501)]);
  assert.ok(ok(rename(s, "PM-rm1-new")));
  assert.deepStrictEqual(ids(id), ["n-rm1-a", "n-rm1-b"]);
  assert.ok(!fs.existsSync(X.boxPath("PM-rm1")) && !fs.existsSync(X.boxPath("PM-rm1-new")), "a rename created a name-keyed mailbox");
});
caseEnd();

caseBegin("renamed-pm-owner-keeps-the-id", "bin/lib/pm-state/owner.js");
test("RO3 after a rename, owner of the PM's issue answers the same PM id and session under the new name", () => {
  const s = rnSeed({ name: "PM-ro3", issues: [10621] });
  const id = P.readPm(s).id;
  assert.ok(ok(rename(s, "PM-ro3-new")));
  const a = X.cli(["owner", "--issue", "#10621"], undefined);
  assert.strictEqual(a.code, 0, JSON.stringify(a));
  assert.deepStrictEqual(a.json, { id, name: "PM-ro3-new", session_id: s });
});
caseEnd();

// moveMailbox is the pm-id-split migration's move (old tag box -> PM id box); a retry must add nothing twice.
caseBegin("mailbox-move-is-idempotent", "bin/lib/pm-notify/mailbox.js");
const MB = () => P.load("bin/lib/pm-notify/mailbox.js");
test("RM2 the target box already holding notifications: after the move each id is there exactly once", () => {
  X.writeBox("PM-rm2", [note("n-rm2-a", 10701), note("n-rm2-b", 10701)]);
  X.writeBox("pm-rm2target", [note("n-rm2-b", 10701), note("n-rm2-c", 10701)]);
  MB().moveMailbox("PM-rm2", "pm-rm2target");
  assert.deepStrictEqual(ids("pm-rm2target"), ["n-rm2-a", "n-rm2-b", "n-rm2-c"]);
  assert.deepStrictEqual(ids("PM-rm2"), [], "the source box must be empty or removed");
});
test("RM4 a move interrupted after copying (both boxes hold an id) is finished by the retry without a duplicate", () => {
  X.writeBox("PM-rm4", [note("n-rm4-a", 10721), note("n-rm4-b", 10721)]);
  X.writeBox("pm-rm4target", [note("n-rm4-a", 10721)]);
  MB().moveMailbox("PM-rm4", "pm-rm4target");
  assert.deepStrictEqual(X.readBox("pm-rm4target").map((e) => e.id).sort(), ["n-rm4-a", "n-rm4-b"]);
  assert.deepStrictEqual(ids("PM-rm4"), []);
});
caseEnd();
