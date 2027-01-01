"use strict";
// Private cases of tests/bin/feature-3383-decide.js: hooks/lib/cron-jobs/target-repo.js, alone and
// under decideHost.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const X = require("./fixture");
const { D, T, READ, NOW, pc, entry, pml2, pml2All, lastOf, host, decide } = X;

const localName = (names) => names.find((n) => n.startsWith("local:"));
const real = (p) => X.slashed(fs.realpathSync.native(p)).toLowerCase();

caseBegin("target repo names", "hooks/lib/cron-jobs/target-repo.js");
for (const url of [X.ORIGIN, "git@github.com:owner/repo.git", "https://github.com/Owner/Repo"]) {
  test(`the origin names the repo with and without git: ${url}`, async () => {
    const at = pc({ origin: url });
    for (const spawnGit of [true, false]) {
      const got = await T().targetRepo({ repoDir: at.repo, spawnGit });
      assert.equal(got.forgeNameKnown, true);
      assert.ok(got.names.some((n) => n.toLowerCase() === "owner/repo"), `spawnGit ${spawnGit}: ${got.names}`);
    }
  });
}
for (const { name, last, marker, known } of [
  { name: "nothing saved", known: false },
  { name: "the last read saved it", last: lastOf(READ.empty), known: true },
  { name: "the install marker saved it", marker: { v: 1, ts: "2026-01-01T00:00:00.000Z", scheduler: "crontab", name: "cron-jobs", times: ["3:00"], node: "/n", bash: "/b", root: "/r", repo: "owner/repo" }, known: true },
]) {
  test(`without an origin the repo has a local name: ${name}`, async () => {
    const at = pc({ origin: null, last, marker });
    for (const spawnGit of [true, false]) {
      const got = await T().targetRepo({ repoDir: at.repo, spawnGit });
      assert.equal(real(localName(got.names).slice("local:".length)), real(path.join(at.repo, ".git")));
      assert.equal(got.forgeNameKnown, known, name);
      assert.equal(got.names.some((n) => n.toLowerCase() === "owner/repo"), known, name);
    }
  });
}
test("spawnGit false starts no process", () => {
  for (const origin of [X.ORIGIN, null]) {
    const at = pc({ origin });
    const code = `
const cp = require("node:child_process");
for (const k of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) cp[k] = () => { throw new Error("started a process: " + k); };
Promise.resolve(require(${JSON.stringify(X.TARGET_REPO)}).targetRepo({ repoDir: ${JSON.stringify(at.repo)}, spawnGit: false })).then((r) => process.stdout.write(JSON.stringify(r)));`;
    const r = spawnSync(process.execPath, ["-e", code], { encoding: "utf8", timeout: 30000, windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).forgeNameKnown, origin !== null);
  }
});
test("a repository whose settings cannot be read is not a repository without an origin", async () => {
  const at = pc();
  fs.appendFileSync(path.join(at.repo, ".git", "config"), "\n[broken\n");
  assert.match(String((await T().targetRepo({ repoDir: at.repo })).reason || ""), /\S/);
  assert.equal((await D().decideHost({ now: NOW, repoDir: at.repo, write: true }, { targetPms: () => ({ pms: [], unknown: [] }) })).action, "skip");
});
caseEnd();

caseBegin("target PMs", "hooks/lib/cron-jobs/target-repo.js");
const since = (at) => ({ current_since: at });
for (const { name, entries = [], unreadable = [], pms = [], unknown = 0 } of [
  { name: "no PM" },
  { name: "a PML1 of the repo", entries: [entry(1, { repo: "owner/repo" })], pms: [1] },
  { name: "another spelling of the repo", entries: [entry(1, { repo: "Owner/REPO" })], pms: [1] },
  { name: "a PML1 of another repo", entries: [entry(1, { repo: "owner/repo2" })] },
  { name: "a PML1 without a repo", entries: [entry(1)], unknown: 1 },
  { name: "a PM file that cannot be read", unreadable: ["/x.json"], unknown: 1 },
  { name: "a PML2 naming the repo", entries: [entry(1, { repo: "owner/other", ...pml2("owner/REPO") })], pms: [1] },
  { name: "a PML2 of another repo", entries: [entry(1, { repo: "owner/other", ...pml2("owner/other") })] },
  { name: "a PML2 of every repo", entries: [entry(1, { repo: "owner/other", ...pml2All() })], pms: [1] },
  { name: "a PML2 of every repo but this one", entries: [entry(1, { repo: "owner/other", ...pml2All("owner/repo") })] },
  { name: "an ended PM", entries: [entry(1, { repo: "owner/repo", archived_at: "2026-01-03T00:00:00.000Z" })] },
  { name: "an ended PM without a repo", entries: [entry(1, { archived_at: "2026-01-03T00:00:00.000Z" })] },
  { name: "an older generation of the repo's PM", entries: [entry(1, { repo: "owner/repo", ...since("2026-01-01T00:00:00.000Z") }), entry(2, { repo: "owner/other", ...since("2026-01-02T00:00:00.000Z") }, entry(1).pm.id)] },
  { name: "an older generation without a repo", entries: [entry(1, since("2026-01-01T00:00:00.000Z")), entry(2, { repo: "owner/repo", ...since("2026-01-02T00:00:00.000Z") }, entry(1).pm.id)], pms: [2] },
]) {
  test(`targetPms: ${name}`, async () => {
    const got = await T().targetPms({ repoDir: pc().repo, entriesReport: { entries, unreadable } });
    assert.deepEqual(got.pms.map((p) => p.session_id), pms.map((n) => entry(n).session_id), name);
    assert.equal(got.unknown.length, unknown, name);
  });
}
const noName = (at, entries, read = READ.noOrigin) => decide(at, host({ read }), false, {
  targetRepo: (o) => T().targetRepo(o), targetPms: (o) => T().targetPms({ ...o, entriesReport: { entries, unreadable: [] } }),
});
const HOLDS = [
  { name: "a PML1 of owner/repo", entries: [entry(1, { repo: "owner/repo" })] },
  { name: "a PML2 of owner/repo", entries: [entry(1, { repo: "owner/other", ...pml2("owner/repo") })] },
];
for (const { name, entries, action } of [
  ...HOLDS.map((h) => ({ ...h, action: "hold" })),
  { name: "a PML2 of every repo but one", entries: [entry(1, pml2All("owner/x"))], action: "hold" },
  { name: "a PML2 of every repo", entries: [entry(1, pml2All())], action: "run" },
  { name: "no PM", entries: [], action: "release" },
]) {
  test(`neither an origin nor a saved name: ${name} -> ${action}`, async () => {
    const got = await noName(pc({ origin: null }), entries);
    assert.equal(got.action, action, `${name}: ${got.reason}`);
    if (action === "hold") assert.match(got.reason, /^pm:.*(origin|pm-init)/s, "the reason says how to end the hold");
  });
}
for (const { name, entries } of HOLDS) {
  test(`the origin back in place ends the hold: ${name}`, async () => {
    const at = pc({ origin: null });
    X.git(at.repo, "remote", "add", "origin", X.ORIGIN);
    assert.equal((await noName(at, entries, READ.empty)).action, "run");
  });
}
test("a new PM under the local name ends the hold", async () => {
  const at = pc({ origin: null });
  const repo = localName((await T().targetRepo({ repoDir: at.repo })).names);
  assert.equal((await noName(at, [HOLDS[0].entries[0], entry(2, { repo })])).action, "run");
});
test("the origin removed after the first decision keeps the PM known", async () => {
  const at = pc();
  const entries = HOLDS[0].entries;
  assert.equal((await noName(at, entries, READ.empty)).action, "run");
  X.git(at.repo, "remote", "remove", "origin");
  assert.equal((await noName(at, entries)).action, "run");
});
caseEnd();
