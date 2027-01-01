"use strict";
// host-requests.js cases of tests/hooks/feature-3383-pm-requests.js (#3383), all through a PM command: which repo the
// command names, what the user is told, and that no failing step fails the command.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { gitInit } = require("../../lib/harness");
const F = require("./fixture");

const { P, Q } = F;
const CONFIG = path.join(F.TREE, ".git", "config");
const ORIGIN = /\[remote "origin"\][^[]*/;

// withTargetConfig(edit, run) — run while the config of the target repo reads as edit(text).
function withTargetConfig(edit, run) {
  const text = fs.readFileSync(CONFIG, "utf8");
  assert.match(text, ORIGIN, "premise: the target repo has an origin");
  fs.writeFileSync(CONFIG, edit(text));
  try { return run(); } finally { fs.writeFileSync(CONFIG, text); }
}
// withStub(rel, key, make, run) — run while TREE's module rel exports make(real) as key.
function withStub(rel, key, make, run) {
  const mod = F.load(rel);
  const real = mod[key];
  mod[key] = make(real);
  try { return run(); } finally { mod[key] = real; }
}
const confirmed = (w) => {
  const f = F.onlyRequest(w);
  assert.strictEqual(f.pending, false, f.name);
  return [f.req.op, f.req.repo];
};
const said = (r) => [r.context, r.notice].map((s) => String(s).split("\n").find((l) => l.includes("repo primary host of this repo is being updated")) || null);

function repoCases() {
  test("/pm-promote --all typed in another repo asks for the target repo", () => {
    const w = F.world();
    const pm = F.seed();
    F.accepted(F.command(pm.sid, "pm-promote", "--all", { cwd: F.REPOS.other }));
    assert.ok(P.readPm(pm.sid).pml2.all, "premise: the PM covers all repos");
    assert.deepStrictEqual(confirmed(w), ["promote", "o/r"]);
  });

  test("/pm-promote --repo in another letter case asks with the name of the target repo", () => {
    const w = F.world();
    const pm = F.seed();
    F.accepted(F.command(pm.sid, "pm-promote", "--repo O/R"));
    assert.deepStrictEqual(confirmed(w), ["promote", "o/r"]);
  });

  test("/pm-remove that ends a PM of an unknown repo leaves a remove request", () => {
    const w = F.world();
    const pm = F.seed({ repo: null, issues: [101] });
    F.accepted(F.command(pm.sid, "pm-remove", "#101 done"));
    assert.deepStrictEqual(confirmed(w), ["remove", "o/r"]);
  });

  test("an origin only git can resolve still names the target repo", () => {
    const w = F.world();
    const inc = path.join(w.base, "origin.inc");
    withTargetConfig((text) => {
      fs.writeFileSync(inc, text.match(ORIGIN)[0]);
      return `${text.replace(ORIGIN, "")}\n[include]\n\tpath = ${P.fwd(inc)}\n`;
    }, () => F.accepted(F.command(F.newSid(), "pm-init", "PM-inc #101 theme")));
    assert.deepStrictEqual(confirmed(w), ["init", "o/r"]);
  });

  test("/pm-init in a target repo without an origin records and asks for its local name", () => {
    const w = F.world();
    const sid = F.newSid();
    withTargetConfig((text) => text.replace(ORIGIN, ""), () => F.accepted(F.command(sid, "pm-init", "PM-local theme", { cwd: F.TREE })));
    const { repo } = P.readPm(sid);
    assert.match(String(repo), /^local:.*\/tree\/\.git$/);
    assert.deepStrictEqual(confirmed(w), ["init", repo]);
  });

  test("/pm-init in a repo whose origin cannot be read records no repo and asks for nothing", () => {
    const w = F.world();
    const dir = path.join(w.base, "broken-repo");
    fs.mkdirSync(dir);
    gitInit(dir);
    fs.appendFileSync(path.join(dir, ".git", "config"), "\n[remote \"origin\"\n");
    const sid = F.newSid();
    F.accepted(F.command(sid, "pm-init", "PM-broken theme", { cwd: dir }));
    assert.strictEqual(P.readPm(sid).repo, undefined);
    assert.deepStrictEqual(F.files(w), []);
    assert.deepStrictEqual(Q.starts, []);
  });
}

function lineCases() {
  const TOLD = [
    ["pm-init", "PM-told #101 theme", null, true],
    ["pm-promote", "", {}, true],
    ["pm-remove", "#101 done", { issues: [101] }, false],
  ];
  for (const [name, args, seed, timer] of TOLD) {
    test(`/${name} tells the model and the user of the background update, ${timer ? "with" : "without"} the timer`, () => {
      F.world();
      const lines = said(F.command(seed ? F.seed(seed).sid : F.newSid(), name, args));
      for (const l of lines) {
        assert.ok(l, "the line is there");
        assert.strictEqual(/cron-jobs timer of this PC .* turned on again/.test(l), timer, l);
      }
    });
  }

  test("a command that asks for nothing says nothing about the repo primary host", () => {
    F.world();
    const r = F.command(F.seed().sid, "pm-add", "#103 more");
    F.accepted(r);
    assert.deepStrictEqual(said(r), [null, null]);
  });
}

function stepFailureCases() {
  test("a /pm-remove that no longer ends the PM drops its request and says nothing", () => {
    const w = F.world();
    const pm = F.seed({ issues: [101] });
    let pendingSeen = 0;
    const r = withStub("hooks/workflow-state/state-io", "updateTopLevel", (real) => (sid, fn) => {
      pendingSeen = Math.max(pendingSeen, F.files(w).filter((f) => f.pending).length);
      const st = P.raw(pm.sid);
      st.pm.issues = P.pm({ id: pm.id, name: st.pm.name, issues: [101, 102] }).issues;
      P.writeRaw(pm.sid, st);
      return real(sid, fn);
    }, () => F.command(pm.sid, "pm-remove", "#101 done"));
    F.accepted(r);
    assert.strictEqual(pendingSeen, 1, "premise: the request was written before the PM record");
    assert.strictEqual(P.readPm(pm.sid).archived_at, null);
    assert.deepStrictEqual(F.files(w), []);
    assert.deepStrictEqual(Q.starts, []);
    assert.deepStrictEqual(said(r), [null, null]);
  });

  test("a request that cannot be confirmed stays pending, and the command and the start go on", () => {
    const w = F.world();
    const pm = F.seed();
    F.accepted(withStub("hooks/lib/cron-jobs/enqueue.js", "commitPending", () => () => { throw new Error("injected rename failure"); },
      () => F.command(pm.sid, "pm-promote", "")));
    assert.ok(P.readPm(pm.sid).pml2, "the PM is promoted");
    assert.strictEqual(F.onlyRequest(w).pending, true);
    assert.strictEqual(Q.starts.length, 1);
  });

  test("a waiting request that cannot be settled does not fail the next command", () => {
    const w = F.world();
    const pm = F.seed();
    const stuck = F.putRequest(w, { pm_id: pm.id }, { name: "1-stuck.pending.json" });
    fs.mkdirSync(path.join(w.requests, "1-stuck.json"));
    assert.throws(() => F.load("hooks/lib/cron-jobs/enqueue.js").settlePending(), "premise: settling this request throws");
    F.accepted(F.command(pm.sid, "pm-add", "#103 more"));
    assert.strictEqual(P.readPm(pm.sid).issues.length, 2);
    assert.ok(fs.existsSync(stuck));
  });

  test("a main checkout that cannot be found leaves /pm-init working, with no request", () => {
    const w = F.world();
    const sid = F.newSid();
    let asked = 0;
    F.accepted(withStub("hooks/lib/cron-jobs/files.js", "mainCheckout", () => () => { asked += 1; throw new Error("injected"); },
      () => F.command(sid, "pm-init", "PM-lost #101 theme")));
    assert.ok(asked >= 2, "premise: both the request and the line looked for it");
    assert.strictEqual(P.readPm(sid).repo, "o/r");
    assert.deepStrictEqual(F.files(w), []);
    assert.deepStrictEqual(Q.starts, []);
  });
}

module.exports = { repoCases, lineCases, stepFailureCases };
