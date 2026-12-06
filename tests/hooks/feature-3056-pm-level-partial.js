"use strict";
// tests/hooks/feature-3056-pm-level-partial.js
// Tests: hooks/pm-session/promote.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level
// #3056 condition 7: /pm-promote fails at the k-th write to another PM (k = 0..n, through deps.updateTopLevel);
// each stop leaves every repo with its original PML2 or none, the stripped PMs hold unread notices, the own record
// is not written, the block names the stripped PMs and the typed retry, and three readers agree (in process, and
// as the real SessionStart / PostCompact hooks and bin/pm-state run as children).
// TL3 gap: a real StateLockTimeoutError or budget expiry in the middle of a live hook run is not produced here;
// the concurrency file holds a real lock, and the budget file runs the deadline on a virtual clock.

const { isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-partial-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const F = require(path.join(__dirname, "feature-3056-pm-level", "fixture.js"));
const { W, P, rec, seed, world, promote, ok, winner, levelOf, pml2Raw, notices } = F;
const REPOS = ["o/x", "o/y", "o/z"];
const injectMod = () => require(path.join(P.ROOT, "hooks", "lib", "pm-instructions", "inject.js"));
const deadlineMod = () => require(path.join(P.ROOT, "hooks", "lib", "hook-deadline.js"));

// FIXTURES: name -> {make() -> {others, args}, after: the winners a full success leaves (null: the promoter)}.
const FIXTURES = {
  "F1 single repo: an old candidate A (t1) and the selected B (t3)": {
    make: () => ({ others: [seed("PM-a", rec({ "o/x": 1 })), seed("PM-b", rec({ "o/x": 3 }))], args: "--repo x" }),
    after: { "o/x": null },
  },
  "F2 --all with the per-PM order reversed per repo (P: x t5 + mark t1, Q: y t3 + mark t4)": {
    make: () => ({ others: [seed("PM-p", rec({ "o/x": 5 }, [1])), seed("PM-q", rec({ "o/y": 3 }, [4]))], args: "--all" }),
    after: { "o/x": null, "o/y": null, "o/z": null },
  },
  "F3 an exclusion added to a mark (A mark t1, B explicit x t2; promote y)": {
    make: () => ({ others: [seed("PM-a", rec({}, [1])), seed("PM-b", rec({ "o/x": 2 }))], args: "--repo y" }),
    after: { "o/y": null },
  },
};

const headerLevel = (text) => { const m = /^\[pm-instructions role=pm level=(pml[12]) /.exec(String(text || "")); return m ? m[1] : null; };
// readersAgree(all) — SessionStart's and PostCompact's injection carry each PM's levelOf, and pm-state pml2
// names each repo's winner.
function readersAgree(all) {
  const inj = injectMod();
  for (const s of all) {
    const want = levelOf(s.id);
    const ss = inj.buildInjection(s.sid, { timing: "session-start", issues: [] });
    assert.strictEqual(headerLevel(ss), want, `session-start ${s.name}: ${String(ss).split("\n")[0]}`);
    const pc = inj.getPmInstructionsInjection(s.sid, { deadline: deadlineMod().createDeadline({ hookTimeoutMs: 5000 }) });
    assert.strictEqual(headerLevel(pc), want, `post-compact ${s.name}: ${String(pc).split("\n")[0]}`);
  }
  for (const r of REPOS) {
    const a = F.pmStatePml2(["--repo", r]);
    assert.strictEqual(a.code, 0, a.err);
    assert.strictEqual(F.pml2IdOf(a.json), winner(r), `pm-state pml2 --repo ${r}: ${a.out}`);
  }
}

for (const [label, fx] of Object.entries(FIXTURES)) {
  test(`P1 ${label}: a stop at any write leaves original-or-none, notices, no own record, a typed retry`, () => {
    let succeeded = false;
    for (let k = 0; k <= 10 && !succeeded; k++) {
      world(() => {
        const { others, args } = fx.make();
        const c = seed("PM-c");
        const before = Object.fromEntries(REPOS.map((r) => [r, winner(r)]));
        const inj = F.failingAt(c.sid, k);
        const r = promote(c.sid, args, inj.deps);
        const where = `k=${k} writes=${inj.writes.length}`;
        if (!W.blocked(r) && !r.threw) {
          ok(r);
          succeeded = true;
          for (const [repo, w] of Object.entries(fx.after)) assert.strictEqual(winner(repo), w === null ? c.id : w, `${where} ${repo}`);
          readersAgree(others.concat([c]));
          return;
        }
        assert.ok(!r.threw, `${where}: threw ${r.threw}`);
        assert.match(r.block, /\/pm-promote/, where);
        assert.strictEqual(pml2Raw(c.sid), undefined, `${where}: own record written`);
        const stripped = others.filter((o) => notices(o.sid).length > 0);
        for (const o of stripped) assert.ok(r.block.includes(`${o.name} (${o.id})`), `${where}: ${o.name} not named: ${r.block}`);
        for (const o of others.filter((x) => !stripped.includes(x))) {
          assert.ok(!r.block.includes(o.id), `${where}: ${o.name} named though not stripped: ${r.block}`);
        }
        for (const repo of REPOS) {
          const now = winner(repo);
          assert.ok(now === before[repo] || now === null, `${where}: ${repo} went ${before[repo]} -> ${now}`);
        }
        const pms = F.live();
        for (const repo of REPOS) assert.ok(F.candidates(repo, pms).length <= 1 || winner(repo) === before[repo], `${where} ${repo}`);
        readersAgree(others.concat([c]));
      });
    }
    assert.ok(succeeded, "the promote never succeeded within 10 injected failures");
  });
}

// The real entry points as children: the worktree's hooks/session-start.js, hooks/post-compact.js and
// bin/pm-state, from the #3019 fixture repo (origin o/r, fake gh, temp HOME) with the case's pinned state dir.
const W8 = require("./feature-3019-pm-instructions/world");
const S8 = W8.makeShared(path.join(neutral, "entry"));
const w8 = W8.makeWorld(S8, "pm-level-partial");
const pins = () => ({ WORKFLOW_STATE_DIR: process.env.WORKFLOW_STATE_DIR, WORKFLOW_PLANS_DIR: process.env.WORKFLOW_PLANS_DIR });
const blockOf = (text) => { const i = String(text).indexOf("[pm-instructions "); return i < 0 ? "" : String(text).slice(i); };
function entryReadersAgree(all, where) {
  for (const s of all) {
    const want = levelOf(s.id);
    for (const [file, event] of [["session-start.js", "SessionStart"], ["post-compact.js", "PostCompact"]]) {
      const r = w8.hook(file, s.sid, event, pins());
      assert.strictEqual(r.code, 0, `${where} ${file}: ${r.err}`);
      assert.strictEqual(headerLevel(blockOf(r.ctx)), want, `${where} ${file} ${s.name}: ${W8.brief(r)}`);
    }
  }
  for (const repo of REPOS) {
    const r = require("node:child_process").spawnSync(process.execPath, [path.join(P.ROOT, "bin", "pm-state"), "pml2", "--repo", repo],
      { cwd: S8.repo, env: w8.env(pins()), encoding: "utf8", timeout: 60000 });
    assert.strictEqual(r.status, 0, `${where} pm-state pml2 --repo ${repo}: ${r.stderr}`);
    assert.strictEqual(F.pml2IdOf(JSON.parse(String(r.stdout).trim())), winner(repo), `${where} ${repo}: ${r.stdout}`);
  }
}

test("P4 after a stop and after the retry, the SessionStart hook, the PostCompact hook and bin/pm-state agree as processes", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const b = seed("PM-b", rec({ "o/x": 3 }));
  const c = seed("PM-c");
  F.refused(promote(c.sid, "--repo x", F.failingAt(c.sid, 1).deps), /\/pm-promote/);
  entryReadersAgree([a, b, c], "after the stop");
  ok(promote(c.sid, "--repo x"));
  assert.strictEqual(winner("o/x"), c.id);
  entryReadersAgree([a, b, c], "after the retry");
}));

// failingAny(k) -> {deps, writes}: fails the k-th state write of any PM, the promoter's own included.
function failingAny(k) {
  const writes = [];
  const sio = require(path.join(P.ROOT, "hooks", "workflow-state", "state-io.js"));
  const deps = { updateTopLevel: (sid, fn, opts) => {
    writes.push(sid);
    if (writes.length - 1 === k) throw new Error("injected write failure");
    return sio.updateTopLevel(sid, fn, opts);
  } };
  return { deps, writes };
}

test("P5 the promoter's own losing record (x t1 under B's t3) never wins o/x back at any stop; the retry makes it PML2", () => {
  let succeeded = false;
  for (let k = 0; k <= 10 && !succeeded; k++) {
    world(() => {
      const b = seed("PM-b", rec({ "o/x": 3 }));
      const c = seed("PM-c", rec({ "o/x": 1, "o/y": 2 }));
      assert.deepStrictEqual([winner("o/x"), winner("o/y")], [b.id, c.id], "fixture");
      const inj = failingAny(k);
      const r = promote(c.sid, "--repo x", inj.deps);
      const where = `k=${k} writes=${JSON.stringify(inj.writes)}`;
      if (!W.blocked(r) && !r.threw) {
        ok(r);
        succeeded = true;
        assert.deepStrictEqual([winner("o/x"), winner("o/y")], [c.id, c.id], where);
        return;
      }
      assert.ok(!r.threw, `${where}: threw ${r.threw}`);
      assert.match(r.block, /\/pm-promote/, where);
      assert.ok([b.id, null].includes(winner("o/x")), `${where}: o/x went to ${winner("o/x")}`);
      assert.strictEqual(winner("o/y"), c.id, `${where}: o/y`);
      assert.deepStrictEqual(notices(c.sid), [], `${where}: the promoter got a notice`);
      if (notices(b.sid).length > 0) assert.ok(r.block.includes(`${b.name} (${b.id})`), `${where}: ${r.block}`);
      ok(promote(c.sid, "--repo x"));
      assert.deepStrictEqual([winner("o/x"), winner("o/y")], [c.id, c.id], `${where}: after the retry`);
    });
  }
  assert.ok(succeeded, "the promote never succeeded within 10 injected failures");
});

test("P6 a /pm-demote that stops at any write reports a failure and keeps the original PML2 of o/x", () => {
  let succeeded = false;
  for (let k = 0; k <= 5 && !succeeded; k++) {
    world(() => {
      const a = seed("PM-a", rec({ "o/x": 1 }));
      const b = seed("PM-b", rec({ "o/x": 3 }));
      assert.strictEqual(winner("o/x"), b.id, "fixture");
      const before = pml2Raw(b.sid);
      const inj = failingAny(k);
      const r = F.demote(b.sid, "--repo x", inj.deps);
      const where = `k=${k} writes=${JSON.stringify(inj.writes)}`;
      if (!W.blocked(r) && !r.threw) {
        ok(r);
        succeeded = true;
        assert.strictEqual(winner("o/x"), null, `${where}: a full demote leaves no PML2`);
        return;
      }
      assert.ok(!r.threw, `${where}: threw ${r.threw}`);
      assert.match(r.block, /\/pm-demote/, where);
      assert.strictEqual(winner("o/x"), b.id, `${where}: the original PML2 was lost`);
      assert.deepStrictEqual(pml2Raw(b.sid), before, `${where}: the own record changed`);
      assert.ok(pml2Raw(a.sid) === undefined || winner("o/x") === b.id, `${where}: the losing record came back`);
      const retry = F.demote(b.sid, "--repo x");
      ok(retry);
      assert.strictEqual(winner("o/x"), null, `${where}: after the retry`);
    });
  }
  assert.ok(succeeded, "the demote never succeeded within 5 injected failures");
});

test("P2 a failure at the first write leaves every other PM untouched and names nobody as stripped", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const b = seed("PM-b", rec({ "o/x": 3 }));
  const before = [pml2Raw(a.sid), pml2Raw(b.sid)];
  const c = seed("PM-c");
  const r = promote(c.sid, "--repo x", F.failingAt(c.sid, 0).deps);
  F.refused(r, /\/pm-promote/);
  assert.deepStrictEqual([pml2Raw(a.sid), pml2Raw(b.sid)], before);
  assert.deepStrictEqual([notices(a.sid), notices(b.sid)], [[], []]);
  assert.strictEqual(winner("o/x"), b.id);
}));

test("P3 the writes to other PMs go oldest promotion timestamp first (F2: P's mark, then Q's, after settling)", () => world(() => {
  const p = seed("PM-p", rec({ "o/x": 5 }, [1]));
  const q = seed("PM-q", rec({ "o/y": 3 }, [4]));
  const c = seed("PM-c");
  const inj = F.failingAt(c.sid, 99);
  ok(promote(c.sid, "--all", inj.deps));
  const strips = inj.writes.slice(-2);
  assert.deepStrictEqual(strips, [q.sid, p.sid], `writes: ${JSON.stringify(inj.writes)}`);
  assert.strictEqual(pml2Raw(p.sid), undefined);
  assert.strictEqual(pml2Raw(q.sid), undefined);
}));
