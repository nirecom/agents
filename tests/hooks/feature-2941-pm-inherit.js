"use strict";
// tests/hooks/feature-2941-pm-inherit.js
// Tests: hooks/pm-session/inherit.js
// Tags: TL1, scope:issue-specific, pm-session, user-prompt-submit, workflow-state, pm-level
// #2941: `/resume-session --from` stores each inherited issue with the home repo (the origin of the
// cwd, o/r in the writer fixture) and refuses to copy an upstream table that names one issue twice.
// Driven through runPmWriter with the fixture of ./feature-2941-pm-writer/ (fake gh on PATH).
// TL3 gap: the inherit running inside the live UserPromptSubmit hook process is not observed here.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-inherit-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const W = require(path.join(__dirname, "feature-2941-pm-writer", "fixture.js"));
const { P } = W;

const HOME = "o/r";
const R = (n, repo) => ({ number: n, repo: repo || HOME });
const EMPTY = { updated_at: null, tables: [], unverified: null };
const item = (ref) => Object.assign({ reason: "r", blocked_by: [], conflicts: [] }, typeof ref === "object" ? ref : { number: ref });
const seqOf = (...ws) => ({ updated_at: "2026-11-01T02:00:00.000Z", tables: [{ title: "T", waves: ws.map((issues) => ({ issues: issues.map(item) })) }] });

// inheritFrom(issues, sequence) -> {up, r, pm}: an upstream PM holding issues is resumed in a fresh session.
function inheritFrom(issues, sequence) {
  const sid = W.nextSid();
  const tag = W.nextTag("PM-inh");
  P.seedPm(sid, P.pm({ tag, issues, sequence: sequence || { updated_at: null, tables: [] } }));
  const down = W.nextSid();
  P.seedState(down);
  try {
    const r = W.write(down, P.wrapped("resume-session", `--from ${sid}`));
    W.assertAccepted(r, "inherit", tag);
    return { up: { sid, tag }, r, pm: P.readPm(down) };
  } finally {
    W.archive(sid);
    if (P.readPm(down)) W.archive(down);
  }
}

test("B1 a repo-less upstream issue is inherited with the home repo, in pm.issues and assignment_log", () => {
  const x = inheritFrom([7101]);
  assert.deepStrictEqual(x.pm.issues, [R(7101)]);
  assert.deepStrictEqual(W.lastLog(x.pm).issues, [R(7101)]);
});

test("B2 an upstream issue that names another repo keeps that repo", () => {
  const x = inheritFrom([R(7102, "other/x"), 7103]);
  assert.deepStrictEqual(x.pm.issues, [R(7102, "other/x"), R(7103)]);
});

test("B3 an upstream table naming one issue twice is not copied: structure duplicate, no extra forge call", () => {
  const x = inheritFrom([7104], seqOf([7104], [R(7104)]));
  // Since #2942 writer.js withInbox runs checkMeta after the inherit, reading the forge once for the
  // meta_children baseline; that read is by design, so compare against a plain inherit, not zero.
  const control = inheritFrom([7105]);
  assert.deepStrictEqual(x.pm.sequence, EMPTY);
  assert.deepStrictEqual(x.pm.issues, [R(7104)]);
  for (const k of ["context", "notice"]) {
    assert.ok(String(x.r[k]).includes("structure duplicate issue in the sequence"), `${k}: ${W.brief(x.r)}`);
  }
  assert.match(String(x.r.context), /sequence=not-copied/);
  assert.strictEqual(x.r.calls, control.r.calls, `${W.brief(x.r)} / control: ${W.brief(control.r)}`);
});

// #3152: the sequence check of an inherit reads the forge under the hook budget's check deadline; an inherit
// has no write stage, so it asks checkDeadline({write:false}) (hookDeadlineAt - inbox).
caseBegin("pm-inherit-check-deadline", "hooks/pm-session/inherit.js");
test("B4 the inherit's range check runs to budget.checkDeadline({write:false})", () => {
  let create;
  try { create = P.load("hooks/pm-session/budget.js").createHookBudget; } catch (e) { assert.fail(`hooks/pm-session/budget.js is missing (#3152): ${e.message}`); }
  const real = create({ startedAt: Date.now(), now: () => Date.now() });
  const asked = [];
  const budget = Object.assign({}, real, { checkDeadline: (o) => { const d = real.checkDeadline(o); asked.push({ o, d }); return d; } });
  const seen = [];
  const links = P.load("bin/lib/forge-issue-links.js");
  const fetchAncestorChains = (refs, o) => { seen.push(o && o.deadlineAt); return links.fetchAncestorChains(refs, o); };
  const sid = W.nextSid();
  const tag = W.nextTag("PM-inh");
  P.seedPm(sid, P.pm({ tag, issues: [7106], sequence: seqOf([7106]) }));
  const down = W.nextSid();
  P.seedState(down);
  try {
    const r = P.load(W.WRITER).runPmWriter({ session_id: down, hook_event_name: "UserPromptSubmit", prompt: P.wrapped("resume-session", `--from ${sid}`), cwd: W.home },
      { now: () => Date.now(), budget, fetchAncestorChains });
    W.assertAccepted(r || {}, "inherit", tag);
    const noWrite = asked.filter((a) => a.o && a.o.write === false);
    assert.ok(noWrite.length >= 1, `checkDeadline({write:false}) was not asked: ${JSON.stringify(asked)}`);
    assert.ok(seen.length >= 1, "the range check did not read the forge");
    assert.ok(seen.every((d) => noWrite.some((a) => a.d === d)), `deadlines ${JSON.stringify(seen)} vs ${JSON.stringify(noWrite)}`);
  } finally {
    W.archive(sid);
    if (P.readPm(down)) W.archive(down);
  }
});
caseEnd();

// #3152: the two new forge failure reasons (a spent deadline, a gh that cannot be spawned) are unverified
// reasons, so the table still comes over with the mark (schema.js UNVERIFIED_REASONS accepts them).
caseBegin("pm-inherit-unverified-budget-reasons", "hooks/pm-session/inherit.js");
for (const reason of ["budget-exhausted", "spawn-failed"]) {
  test(`F3 a range check that fails with ${reason}: the table is copied with the unverified mark (copied-unverified)`, () => {
    const seq = seqOf([7107]);
    const sid = W.nextSid();
    const tag = W.nextTag("PM-inh");
    P.seedPm(sid, P.pm({ tag, issues: [7107], sequence: seq }));
    const down = W.nextSid();
    P.seedState(down);
    try {
      const r = P.load(W.WRITER).runPmWriter({ session_id: down, hook_event_name: "UserPromptSubmit", prompt: P.wrapped("resume-session", `--from ${sid}`), cwd: W.home },
        { now: () => Date.now(), fetchAncestorChains: () => ({ ok: false, reason }) }) || {};
      W.assertAccepted(r, "inherit", tag);
      const pm = P.readPm(down);
      assert.ok(pm, `the inherit wrote no pm (schema refusal?): ${W.brief(r)}`);
      assert.deepStrictEqual(pm.sequence.tables, seq.tables);
      assert.strictEqual((pm.sequence.unverified || {}).reason, reason, JSON.stringify(pm.sequence));
      assert.match(String(r.context), /sequence=copied-unverified/);
    } finally {
      W.archive(sid);
      if (P.readPm(down)) W.archive(down);
    }
  });
}
caseEnd();

// #3026 decision 1: the inherit's sequence reason shows a home-repo ref as #N (refDisplay with the home of
// the cwd, o/r) and another repo's ref in full; the stored issues keep their repo.
caseBegin("pm-inherit-reason-ref-display", "hooks/pm-session/inherit.js");
// inheritRaw(issues, seq, deps) -> {r, pm}: like inheritFrom, with deps handed to runPmWriter.
function inheritRaw(issues, seq, deps) {
  const sid = W.nextSid();
  const tag = W.nextTag("PM-inh");
  P.seedPm(sid, P.pm({ tag, issues, sequence: seq }));
  const down = W.nextSid();
  P.seedState(down);
  try {
    const r = P.load(W.WRITER).runPmWriter({ session_id: down, hook_event_name: "UserPromptSubmit", prompt: P.wrapped("resume-session", `--from ${sid}`), cwd: W.home },
      Object.assign({ now: () => Date.now() }, deps)) || {};
    W.assertAccepted(r, "inherit", tag);
    return { r, pm: P.readPm(down) };
  } finally {
    W.archive(sid);
    if (P.readPm(down)) W.archive(down);
  }
}
test("D1 an unverified reason names #7110 and other/x#7111, not o/r#7110", () => {
  const x = inheritRaw([7110, R(7111, "other/x")], seqOf([7110], [R(7111, "other/x")]), { fetchAncestorChains: () => ({ ok: false, reason: "budget-exhausted" }) });
  assert.match(String(x.r.context), /sequence=copied-unverified/, W.brief(x.r));
  for (const k of ["context", "notice"]) {
    const t = String(x.r[k]);
    assert.ok(t.includes("other/x#7111"), `${k} lacks other/x#7111: ${t}`);
    assert.ok(/(^|[^\w/])#7110\b/.test(t) && !t.includes("o/r#7110"), `${k} does not show #7110 alone: ${t}`);
  }
  assert.deepStrictEqual(x.pm.issues, [R(7110), R(7111, "other/x")]);
});
test("D2 a duplicate-issue reason names #7112, not o/r#7112", () => {
  const x = inheritRaw([7112], seqOf([7112], [R(7112)]));
  for (const k of ["context", "notice"]) {
    const t = String(x.r[k]);
    assert.ok(t.includes("duplicate issue in the sequence: #7112"), `${k}: ${t}`);
    assert.ok(!t.includes("o/r#7112"), `${k} still shows o/r#7112: ${t}`);
  }
});
caseEnd();

// #3056: the PM level record (pml2) and the unread notices (pml2_notices) are CARRIED_KEYS; the at values are
// kept, so the selection rule picks the new generation in place of the old with the same rank. Since #3056 p3 the
// inherit reports the carried notices in its own turn (hooks/pm-session/writer-output.js withInbox), which drains them.
const PML2 = { repos: [{ repo: "o/inh1", at: "2026-11-01T00:00:05.000Z" }], all: { at: "2026-11-01T00:00:01.000Z", excluded: ["o/inh9"] } };
const NOTICES = [{ id: "pml2-lost:pm-wraaazzzzz:2026-11-01T00:00:07.000Z", at: "2026-11-01T00:00:07.000Z", kind: "lost", repos: ["o/inh2"], all: false, by_id: "pm-wraaazzzzz", by_name: "PM-z" }];
const pml2Winner = (repo) => {
  const scan = P.load("hooks/pm-session/scan.js");
  const w = P.load("hooks/pm-session/pml2.js").pml2Of(repo, scan.listActivePms(scan.listPmFiles()));
  return w ? w.session_id : null;
};
// seedLevelled(fields) -> {sid, name}: an id-shaped PM holding PML2 and NOTICES.
function seedLevelled(fields) {
  const sid = W.nextSid();
  const name = W.nextTag("PM-lvl");
  W.seedNamed(sid, name, fields);
  const st = P.raw(sid);
  st.pm = Object.assign({}, st.pm, { pml2: PML2, pml2_notices: NOTICES });
  P.writeRaw(sid, st);
  return { sid, name };
}

caseBegin("pm-inherit-carries-pml2", "hooks/pm-session/inherit.js");
test("L1 #3056 --from carries pml2 unchanged and reports the carried pml2_notices; the new generation is the repo's PML2", () => {
  const up = seedLevelled({ issues: [7121] });
  const down = W.nextSid();
  P.seedState(down);
  try {
    const r = W.write(down, P.wrapped("resume-session", `--from ${up.sid}`));
    W.assertAccepted(r, "inherit", up.name);
    const pm = P.readPm(down);
    assert.deepStrictEqual(pm.pml2, PML2);
    // #3056 p3: the carried notices are reported in the inherit's own turn, so they come over and are drained there.
    assert.ok(String(r.context).includes("o/inh2") && String(r.context).includes("PM-z"), `the inherit output reports the carried notice: ${W.brief(r)}`);
    assert.strictEqual(pm.pml2_notices, undefined, "the reported notice is no longer unread");
    assert.ok((pm.seen_notifications || []).includes(NOTICES[0].id), "the reported notice is remembered as seen");
    assert.strictEqual(pml2Winner("o/inh1"), down, "the old generation still wins o/inh1");
    assert.strictEqual(pml2Winner("o/inh3"), down, "the mark did not come over");
    assert.strictEqual(pml2Winner("o/inh9"), null);
  } finally {
    W.archive(up.sid);
    if (P.readPm(down)) W.archive(down);
  }
});
caseEnd();

caseBegin("pm-inherit-archived-pml2-inactive", "hooks/pm-session/inherit.js");
test("L2 #3056 an archived PM's pml2 stays inactive, and a refused --from of it brings nothing back", () => {
  const up = seedLevelled({ issues: [7122] });
  W.archive(up.sid);
  assert.strictEqual(pml2Winner("o/inh1"), null, "an archived PM's record is selected");
  const down = W.nextSid();
  P.seedState(down);
  try {
    const r = W.write(down, P.wrapped("resume-session", `--from ${up.sid}`));
    const pm = P.readPm(down);
    if (!W.blocked(r) && pm && !pm.archived_at) assert.fail(`an archived PM was resumed with its PML2: ${W.brief(r)}`);
    assert.strictEqual(pml2Winner("o/inh1"), null);
  } finally {
    if (P.readPm(down)) W.archive(down);
  }
});
caseEnd();
