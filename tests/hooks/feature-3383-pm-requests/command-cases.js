"use strict";
// PM command cases of tests/hooks/feature-3383-pm-requests.js (#3383): what one command leaves in the PM state, in the
// requests dir and in the starts of cron-jobs. No command here may touch the shared record or a timer.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./fixture");

const { P, Q } = F;
const AT = Date.parse("2026-12-20T03:04:05.000Z");
const PML2_AT = "2026-11-05T00:00:00.000Z";
const sameTime = (iso, ms) => assert.strictEqual(Date.parse(iso), ms);

function assertRequest(w, want) {
  const f = F.onlyRequest(w);
  assert.strictEqual(f.pending, false, `the request is confirmed: ${f.name}`);
  const { at, ...rest } = f.req;
  assert.deepStrictEqual(rest, { v: 1, attempts: 0, last_error: null, ...want });
  sameTime(at, AT);
}
function assertStartedFromPm() {
  assert.strictEqual(Q.starts.length, 1, `one background start: ${JSON.stringify(Q.starts)}`);
  const s = Q.starts[0];
  assert.strictEqual(s.fn, "spawn");
  assert.strictEqual(s.cmd, process.execPath);
  assert.strictEqual(path.resolve(s.args[0]), path.join(F.TREE, "bin", "cron-jobs"));
  assert.deepStrictEqual(s.args.slice(1), ["reconcile", "--from", "pm"]);
  assert.strictEqual(s.opts.detached, true);
  assert.strictEqual(s.opts.stdio, "ignore");
  assert.strictEqual(s.opts.windowsHide, true);
}

function initCases() {
  test("/pm-init writes the repo into the PM record, one init request and one background start", () => {
    const w = F.world();
    const sid = F.newSid();
    F.accepted(F.command(sid, "pm-init", "PM-one #101 theme", { now: AT }));
    const pm = P.readPm(sid);
    assert.strictEqual(pm.repo, "o/r");
    assert.strictEqual(pm.archived_at, null);
    assertRequest(w, { op: "init", repo: "o/r", pm_id: pm.id, level: "pml1" });
    assertStartedFromPm();
  });

  test("/pm-init in another repo keeps that repo in the PM record and asks for nothing", () => {
    const w = F.world();
    const sid = F.newSid();
    F.accepted(F.command(sid, "pm-init", "PM-oth #201 theme", { cwd: F.REPOS.other }));
    assert.strictEqual(P.readPm(sid).repo, "o/other");
    assert.deepStrictEqual(F.files(w), []);
    assert.deepStrictEqual(Q.starts, []);
  });

  test("/pm-init outside a repo never writes a repo or a request", () => {
    const w = F.world();
    const sid = F.newSid();
    F.command(sid, "pm-init", "PM-none o/r#102 theme", { cwd: F.REPOS.none });
    assert.strictEqual((P.readPm(sid) || {}).repo, undefined);
    assert.deepStrictEqual(F.files(w), []);
    const known = F.newSid();
    F.accepted(F.command(known, "pm-init", "PM-known #103 theme"));
    assert.strictEqual(P.readPm(known).repo, "o/r", "the same writer does fill the repo inside one");
  });
}

function promoteCases() {
  test("/pm-promote leaves a promote request whose time is the command's, not later than the record's", () => {
    const w = F.world();
    const pm = F.seed();
    F.accepted(F.command(pm.sid, "pm-promote", "", { now: AT }));
    assertRequest(w, { op: "promote", repo: "o/r", pm_id: pm.id, level: "pml2" });
    const mark = P.readPm(pm.sid).pml2.repos.find((r) => r.repo === "o/r");
    assert.ok(Date.parse(mark.at) >= AT, mark.at);
    assertStartedFromPm();
  });

  test("/pm-promote --repo of another repo promotes there and asks for nothing", () => {
    const w = F.world();
    const pm = F.seed();
    F.accepted(F.command(pm.sid, "pm-promote", "--repo o/other"));
    assert.ok(P.readPm(pm.sid).pml2.repos.some((r) => r.repo === "o/other"));
    assert.deepStrictEqual(F.files(w), []);
    assert.deepStrictEqual(Q.starts, []);
  });
}

function removeCases() {
  test("/pm-remove of the last issue ends the PM and leaves a remove request", () => {
    const w = F.world();
    const pm = F.seed({ issues: [101] });
    F.accepted(F.command(pm.sid, "pm-remove", "#101 done", { now: AT }));
    assert.notStrictEqual(P.readPm(pm.sid).archived_at, null);
    const f = F.onlyRequest(w);
    assert.strictEqual(f.pending, false);
    assert.strictEqual(f.req.op, "remove");
    assert.strictEqual(f.req.repo, "o/r");
    assert.strictEqual(f.req.pm_id, pm.id);
    sameTime(f.req.at, AT);
    assertStartedFromPm();
  });

  const QUIET = [
    ["/pm-remove of one issue of two", "pm-remove", "#102 moved", { issues: [101, 102] }],
    ["/pm-add", "pm-add", "#103 more", {}],
    ["/pm-rename", "pm-rename", "PM-renamed", {}],
    ["/pm-demote", "pm-demote", "", { pml2: PML2_AT }],
  ];
  for (const [name, command, args, seed] of QUIET) {
    test(`${name} changes the PM and asks for nothing`, () => {
      const w = F.world();
      const pm = F.seed(seed);
      const before = JSON.stringify(P.readPm(pm.sid));
      F.accepted(F.command(pm.sid, command, args));
      assert.notStrictEqual(JSON.stringify(P.readPm(pm.sid)), before);
      assert.strictEqual(P.readPm(pm.sid).archived_at, null);
      assert.deepStrictEqual(F.files(w), []);
      assert.deepStrictEqual(Q.starts, []);
      F.load("hooks/lib/cron-jobs/enqueue.js");
    });
  }

  test("/pm-remove that ends a PM of another repo asks for nothing", () => {
    const w = F.world();
    const pm = F.seed({ issues: [201], repo: "o/other" });
    F.accepted(F.command(pm.sid, "pm-remove", "#201 done", { cwd: F.REPOS.other }));
    assert.notStrictEqual(P.readPm(pm.sid).archived_at, null);
    assert.deepStrictEqual(F.files(w), []);
    F.load("hooks/lib/cron-jobs/enqueue.js");
  });
}

function failureCases() {
  test("a refused /pm-promote leaves no request, pending or confirmed", () => {
    const w = F.world();
    const sid = F.newSid();
    P.seedState(sid);
    F.refused(F.command(sid, "pm-promote", ""));
    assert.deepStrictEqual(F.files(w), []);
    assert.deepStrictEqual(Q.starts, []);
    F.load("hooks/lib/cron-jobs/enqueue.js");
  });

  test("a /pm-promote stopped by a failed state write drops the pending request it had written", () => {
    const w = F.world();
    const pm = F.seed();
    let pendingSeen = 0;
    const updateTopLevel = () => { pendingSeen = F.files(w).filter((f) => f.pending).length; throw new Error("injected write failure"); };
    let r = {};
    try { r = F.command(pm.sid, "pm-promote", "", { deps: { updateTopLevel } }); } catch (e) { r = { block: e.message }; }
    F.refused(r);
    assert.strictEqual(pendingSeen, 1, "the pending request exists before the PM record is written");
    assert.strictEqual(P.readPm(pm.sid).pml2, undefined);
    assert.deepStrictEqual(F.files(w), []);
    assert.deepStrictEqual(Q.starts, []);
  });

  test("a request that cannot be written still lets /pm-init succeed and prints the manual command", () => {
    const w = F.world();
    fs.writeFileSync(w.requests, "a file where the requests dir belongs");
    const sid = F.newSid();
    const r = F.command(sid, "pm-init", "PM-nowrite #101 theme");
    F.accepted(r);
    assert.strictEqual(P.readPm(sid).repo, "o/r");
    assert.match(`${r.context}\n${r.notice || ""}`, /cron-jobs"? reconcile --from installer/);
  });

  test("a failed background start keeps the request and the command succeeds", () => {
    const w = F.world();
    Q.fails = true;
    const pm = F.seed();
    F.accepted(F.command(pm.sid, "pm-promote", ""));
    assert.strictEqual(Q.starts.length, 1, "the start was tried");
    assert.strictEqual(F.onlyRequest(w).req.op, "promote");
    assert.ok(P.readPm(pm.sid).pml2, "the PM is promoted");
  });
}

function recordCases() {
  test("/resume-session --from carries the repo to the next generation", () => {
    F.world();
    const up = F.seed({ repo: "o/r" });
    const down = F.newSid();
    P.seedState(down);
    F.accepted(F.command(down, "resume-session", `--from ${up.sid}`));
    assert.strictEqual(P.readPm(down).id, up.id);
    assert.strictEqual(P.readPm(down).repo, "o/r");
  });

  test("a PM without a repo keeps none in the next generation", () => {
    F.world();
    const up = F.seed({ repo: null });
    const down = F.newSid();
    P.seedState(down);
    F.accepted(F.command(down, "resume-session", `--from ${up.sid}`));
    assert.strictEqual(P.readPm(down).id, up.id);
    assert.strictEqual(P.readPm(down).repo, undefined);
  });
}

function schemaCases() {
  for (const [name, repo] of [["with a repo", "o/r"], ["with an origin-less repo", "local:/work/repo/.git"], ["without a repo", null]]) {
    test(`a PM record ${name} is an active PM`, () => {
      F.world();
      const pm = F.seed({ repo });
      const S = F.load("hooks/pm-session/schema.js");
      assert.strictEqual(S.isActivePm(P.raw(pm.sid)), true);
      F.accepted(F.command(pm.sid, "pm-add", "#104 more"));
      assert.strictEqual(P.readPm(pm.sid).repo, repo === null ? undefined : repo, "a later command keeps the field as it is");
    });
  }
}

module.exports = { initCases, promoteCases, removeCases, failureCases, recordCases, schemaCases };
