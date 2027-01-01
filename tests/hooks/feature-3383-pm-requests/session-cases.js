"use strict";
// Session start cases of tests/hooks/feature-3383-pm-requests.js (#3383): the second SessionStart hook of TREE run as a
// real process; the start of cron-jobs is read from the spawn log, and what starts is TREE's empty stub.
const { test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./fixture");

const { P } = F;
const SPAWN_LOG = P.fwd(path.join(P.ROOT, "tests", "lib", "node-spawn-log.js"));

// open(w, sid, {cwd}) -> the cron-jobs starts of one SessionStart follow-up hook run, as argument lists.
function open(w, sid, o = {}) {
  const cwd = o.cwd || F.REPOS.home;
  const log = path.join(w.base, `spawn-${path.basename(cwd)}.log`);
  const input = JSON.stringify({ hook_event_name: "SessionStart", session_id: sid, source: "startup", cwd, transcript_path: path.join(w.base, "transcripts", `${sid}.jsonl`) });
  const env = { ...process.env, CLAUDE_PROJECT_DIR: cwd, NODE_OPTIONS: `--require ${SPAWN_LOG}`, TEST_NODE_SPAWN_LOG: log, HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9" };
  const r = cp.spawnSync(process.execPath, [path.join(F.TREE, "hooks", "session-start-followup.js")], { cwd, env, input, encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 600));
  assert.strictEqual(JSON.parse(r.stdout).hookSpecificOutput.hookEventName, "SessionStart");
  const rows = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(rows.some((x) => x.fn === "main" && P.fwd(x.args[0]).endsWith("hooks/session-start-followup.js")), "premise: the spawn log is live");
  return rows.filter((x) => x.fn !== "main" && x.args.some((a) => /[\\/]cron-jobs$/.test(a))).map((x) => x.args.slice(1));
}
const FROM_SESSION = [["reconcile", "--from", "session"]];
// built() throws while the new module is missing, so a case about "nothing happens" cannot pass before it exists.
const built = () => F.load("hooks/session-start/cron-jobs-requests.js");

function sessionCases() {
  test("a PML1 without a repo gets the repo of the cwd, an init request and a start from the session", () => {
    const w = F.world();
    const pm = F.seed({ repo: null });
    const starts = open(w, pm.sid);
    assert.strictEqual(P.readPm(pm.sid).repo, "o/r");
    const f = F.onlyRequest(w);
    assert.deepStrictEqual([f.pending, f.req.op, f.req.repo, f.req.pm_id, f.req.level], [false, "init", "o/r", pm.id, "pml1"]);
    assert.deepStrictEqual(starts, FROM_SESSION);
  });

  test("a PML1 without a repo opened outside a repo stays as it is", () => {
    const w = F.world();
    const pm = F.seed({ repo: null });
    const before = P.readPm(pm.sid);
    assert.deepStrictEqual(open(w, pm.sid, { cwd: F.REPOS.none }), []);
    assert.deepStrictEqual(P.readPm(pm.sid), before);
    assert.deepStrictEqual(F.files(w), []);
    built();
  });

  test("a PML1 without a repo opened in another repo gets that repo and asks for nothing", () => {
    const w = F.world();
    const pm = F.seed({ repo: null });
    const starts = open(w, pm.sid, { cwd: F.REPOS.other });
    assert.strictEqual(P.readPm(pm.sid).repo, "o/other");
    assert.deepStrictEqual(F.files(w), []);
    assert.deepStrictEqual(starts, []);
  });

  test("a PML1 without a repo in a repo without origin gets the local form", () => {
    const w = F.world();
    const pm = F.seed({ repo: null });
    open(w, pm.sid, { cwd: F.REPOS.local });
    const { repo } = P.readPm(pm.sid);
    assert.match(String(repo), /^local:/);
    const dir = fs.realpathSync.native(String(repo).slice("local:".length));
    assert.strictEqual(dir.toLowerCase(), fs.realpathSync.native(path.join(F.REPOS.local, ".git")).toLowerCase());
  });

  test("a PM that has its repo and no waiting request starts nothing", () => {
    const w = F.world();
    const pm = F.seed();
    const before = P.readPm(pm.sid);
    assert.deepStrictEqual(open(w, pm.sid), []);
    assert.deepStrictEqual(P.readPm(pm.sid), before);
    built();
  });

  for (const pending of [false, true]) {
    test(`a waiting ${pending ? "pending " : ""}request makes the next session start the handling`, () => {
      const w = F.world();
      const pm = F.seed();
      F.putRequest(w, { pm_id: pm.id }, { pending });
      assert.deepStrictEqual(open(w, pm.sid), FROM_SESSION);
      assert.strictEqual(F.files(w).length, 1, "the hook leaves the request to the other process");
    });
  }

  test("a requests dir that cannot be read leaves the hook and the PM working", () => {
    const w = F.world();
    fs.writeFileSync(w.requests, "a file where the requests dir belongs");
    const pm = F.seed();
    const before = P.readPm(pm.sid);
    open(w, pm.sid);
    assert.deepStrictEqual(P.readPm(pm.sid), before);
    built();
  });

  test("a PML1 without a repo keeps none while its request cannot be written, and the next session fills both", () => {
    const w = F.world();
    fs.writeFileSync(w.requests, "a file where the requests dir belongs");
    const pm = F.seed({ repo: null });
    assert.deepStrictEqual(open(w, pm.sid), []);
    assert.strictEqual(P.readPm(pm.sid).repo, undefined);
    fs.rmSync(w.requests);
    open(w, pm.sid);
    assert.strictEqual(P.readPm(pm.sid).repo, "o/r");
    assert.strictEqual(F.onlyRequest(w).req.op, "init");
  });
}

module.exports = { sessionCases };
