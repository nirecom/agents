"use strict";
// Tests: bin/lib/cron-jobs/primary-host.js
// Tags: TL2, cron-jobs, repo-primary-host, git, privacy, scope:issue-specific
//
// TL3 gap (what this test does NOT catch):
// - a real forge (GitHub over HTTPS or SSH) refusing the ref, the lease or the credentials
// - a credential manager or ssh that prompts in spite of the environment
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: installer.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
require("../lib/harness");
const { cleanup, fixture, git, race, record, slashed, P, REF, MINE, OTHER, TMP, HOME, STATE } = require("./feature-3383-primary-host/fixture");

after(cleanup);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

test("the ref is the dedicated one, outside branches and tags", () => assert.equal(P().REF, REF));

test("an origin without the ref reads as empty", async () => {
  const r = await fixture().read();
  assert.deepEqual([r.state, r.record], ["empty", null]);
});

test("create, update and delete, each on the oid that was read", async () => {
  const f = fixture();
  const created = await f.write(record(), (await f.read()).oid);
  assert.equal(created.pushed, true);
  assert.deepEqual([created.reread.state, created.reread.record], ["record", record()]);
  assert.deepEqual(JSON.parse(f.blob()), record());

  const first = await f.read();
  assert.equal(first.oid, git(f.bare, ["rev-parse", REF]));
  assert.equal((await f.write(record(OTHER, "pml2"), first.oid)).pushed, true);
  const second = await f.read();
  assert.deepEqual(second.record, record(OTHER, "pml2"));

  const gone = await f.write(null, second.oid);
  assert.deepEqual([gone.pushed, gone.reread.state], [true, "empty"]);
  assert.deepEqual(f.refs(), []);
});

test("the default git reaches the repository's own origin", async () => {
  const f = fixture();
  assert.equal((await P().writeRecord({ repoDir: f.repo, record: record(), expectedOid: (await P().readRecord({ repoDir: f.repo })).oid })).pushed, true);
  assert.deepEqual((await P().readRecord({ repoDir: f.repo })).record, record());
});

test("reading leaves no fetch mark and no ref in the repository", async () => {
  const f = fixture();
  f.plant(JSON.stringify(record()));
  assert.equal((await f.read()).state, "record");
  assert.equal(git(f.repo, ["for-each-ref"]), "");
  assert.equal(fs.existsSync(path.join(f.repo, ".git", "FETCH_HEAD")), false);
});

test("the origin holds one blob line and nothing that names an author", async () => {
  const f = fixture();
  await f.write(record(), (await f.read()).oid);
  assert.deepEqual(f.refs(), [REF]);
  const types = git(f.bare, ["cat-file", "--batch-all-objects", "--batch-check=%(objecttype)"]).split("\n");
  assert.deepEqual([...new Set(types)], ["blob"], "a commit or tag would carry a name and an email");
  assert.equal(f.blob().split("\n").length, 1);
  const got = JSON.parse(f.blob());
  assert.deepEqual(Object.keys(got).sort(), ["at", "pc", "pm", "v"]);
  assert.deepEqual(Object.keys(got.pm).sort(), ["id", "level"]);
  assert.match(got.pc, UUID);
  assert.match(got.pm.id, /^pm-[a-z2-7]{10}$/);
  assert.match(got.pm.level, /^pml[12]$/);
  assert.match(got.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/);
});

test("a caller's extra fields never reach the origin", async () => {
  const f = fixture();
  const extra = { ...record(), hostname: "SENTINEL-HOST", ip: "192.0.2.7", path: "/home/SENTINEL-USER/x" };
  extra.pm = { ...extra.pm, name: "SENTINEL-NAME", email: "sentinel@example.com" };
  await f.write(extra, (await f.read()).oid);
  assert.doesNotMatch(git(f.bare, ["cat-file", "--batch-all-objects", "--batch"]), /sentinel|192\.0\.2\.7/i);
});

const STALE = [
  { name: "update", rec: record(MINE), oid: (old) => old },
  { name: "create", rec: record(MINE), oid: (_, empty) => empty },
  { name: "delete", rec: null, oid: (old) => old },
];
for (const { name, rec, oid } of STALE) {
  test(`a stale ${name} is refused and the newer record stays`, async () => {
    const f = fixture();
    const empty = (await f.read()).oid;
    f.plant(JSON.stringify(record(MINE, "pml1")));
    const old = (await f.read()).oid;
    f.plant(JSON.stringify(record(OTHER, "pml2")));
    const r = await f.write(rec, oid(old, empty));
    assert.equal(r.pushed, false, name);
    assert.deepEqual([r.reread.state, r.reread.record], ["record", record(OTHER, "pml2")]);
    assert.deepEqual(JSON.parse(f.blob()), record(OTHER, "pml2"));
  });
}

for (const start of ["empty", "record"]) {
  test(`two processes pushing on the same ${start} state: exactly one wins`, async () => {
    const f = fixture();
    if (start === "record") f.plant(JSON.stringify(record("aaaaaaaa-0000-4000-8000-000000000000")));
    const got = await race(start, f.repo, (await f.read()).oid, [record(MINE), record(OTHER)]);
    for (const g of got) assert.equal(g.code, 0, g.err);
    const pushed = got.map((g) => JSON.parse(g.out).pushed);
    assert.deepEqual([...pushed].sort(), [false, true]);
    assert.equal(JSON.parse(f.blob()).pc, pushed[0] ? MINE : OTHER);
  });
}

for (const side of ["pre-push", "pre-receive"]) {
  test(`a ${side} hook that refuses is a failed push, never bypassed`, async () => {
    const f = fixture();
    const [dir, hooks] = side === "pre-push" ? [f.repo, path.join(f.repo, ".git", "hooks")] : [f.bare, path.join(f.bare, "hooks")];
    const seen = path.join(TMP, `${side}.seen`);
    fs.mkdirSync(hooks, { recursive: true });
    fs.writeFileSync(path.join(hooks, side), `#!/bin/sh\necho ran >"${slashed(seen)}"\nexit 1\n`, { mode: 0o755 });
    git(dir, ["config", "core.hooksPath", slashed(hooks)]);
    const r = await f.write(record(), (await f.read()).oid);
    assert.deepEqual([r.pushed, r.reread.state], [false, "empty"]);
    assert.equal(fs.existsSync(seen), true, "the hook ran");
    assert.deepEqual(f.refs(), []);
    for (const c of f.calls) assert.doesNotMatch(c.args.join(" "), /--no-verify|core\.hookspath/i);
  });
}

const timedOut = () => ({ status: null, stdout: "", stderr: "", error: Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" }) });
const refused = () => ({ status: 128, stdout: "", stderr: "fatal: could not read from remote", error: null });

test("a push reported as failed is still read back", async () => {
  const f = fixture();
  const r = await f.write(record(), (await f.read()).oid, f.failing("push", (real) => { real(); return timedOut(); }));
  assert.equal(r.pushed, false);
  assert.deepEqual([r.reread.state, r.reread.record], ["record", record()]);
});

test("no origin is its own state and sends nothing", async () => {
  const f = fixture({ origin: false });
  assert.equal((await f.read()).state, "no-origin");
  assert.equal((await f.write(record(), "")).pushed, false);
  for (const verb of ["ls-remote", "fetch", "push"]) assert.equal(f.ran(verb).length, 0, verb);
});

const UNREADABLE = [
  { name: "ls-remote times out", verb: "ls-remote", answer: timedOut },
  { name: "ls-remote fails", verb: "ls-remote", answer: refused },
  { name: "fetch times out", verb: "fetch", answer: timedOut },
  { name: "fetch fails", verb: "fetch", answer: refused },
  { name: "cat-file fails", verb: "cat-file", answer: refused },
];
for (const { name, verb, answer } of UNREADABLE) {
  test(`unreadable, not empty: ${name}`, async () => {
    const f = fixture();
    f.plant(JSON.stringify(record()));
    const r = await f.read(f.failing(verb, answer));
    assert.deepEqual([r.state, r.record], ["unreadable", null], name);
    assert.match(String(r.reason || ""), /\S/);
  });
}

test("unreadable, not empty: the origin path is gone", async () => {
  const f = fixture();
  fs.rmSync(f.bare, { recursive: true, force: true });
  assert.equal((await f.read()).state, "unreadable");
});

const { pm: _pm, ...noPm } = record();
const { pc: _pc, ...noPc } = record();
const { v: _v, ...noV } = record();
const BROKEN = [
  { name: "not JSON", text: "{\"v\":1," },
  { name: "empty", text: "" },
  { name: "null", text: "null" },
  { name: "an array", text: "[]" },
  { name: "a newer v", text: JSON.stringify({ ...record(), v: 2 }) },
  { name: "no v", text: JSON.stringify(noV) },
  { name: "no pc", text: JSON.stringify(noPc) },
  { name: "no pm", text: JSON.stringify(noPm) },
  { name: "a pc that is no UUID", text: JSON.stringify(record("my-laptop")) },
  { name: "an unknown level", text: JSON.stringify(record(MINE, "pml3")) },
];
for (const { name, text } of BROKEN) {
  test(`a broken record is unreadable and left alone: ${name}`, async () => {
    const f = fixture();
    f.plant(text);
    const before = git(f.bare, ["rev-parse", REF]);
    const r = await f.read();
    assert.deepEqual([r.state, r.record], ["unreadable", null], name);
    assert.equal(git(f.bare, ["rev-parse", REF]), before);
  });
}

test("a ref that points at no blob is unreadable", async () => {
  const f = fixture();
  git(f.bare, ["update-ref", REF, git(f.bare, ["mktree"], "")]);
  assert.equal((await f.read()).state, "unreadable");
});

for (const user of ["", "ssh -i /keys/agents -p 2222"]) {
  test(`git never waits for input (${user ? "the user's ssh command kept" : "no ssh command set"})`, async () => {
    const f = fixture();
    if (user) process.env.GIT_SSH_COMMAND = user;
    try {
      await f.write(record(), (await f.read()).oid);
    } finally {
      delete process.env.GIT_SSH_COMMAND;
    }
    for (const verb of ["ls-remote", "fetch", "push"]) {
      assert.ok(f.ran(verb).length > 0, `${verb} was called`);
      for (const { o } of f.ran(verb)) {
        assert.equal(o.env.GIT_TERMINAL_PROMPT, "0", verb);
        assert.equal(o.env.GCM_INTERACTIVE, "never", verb);
        assert.ok(o.env.GIT_SSH_COMMAND.startsWith(user || "ssh "), verb);
        assert.match(o.env.GIT_SSH_COMMAND, /-o BatchMode=yes/, verb);
        assert.match(o.env.GIT_SSH_COMMAND, /-o ConnectTimeout=10/, verb);
      }
    }
    for (const { args, o } of f.calls) {
      assert.ok(o.timeout > 0 && o.timeout <= 15000, `${args.join(" ")}: timeout ${o.timeout}`);
      if (args.includes("hash-object")) assert.match(String(o.input), /"v":1/);
      else assert.ok(o.input === undefined || o.input === null, `${args.join(" ")} gets no input`);
    }
  });
}

test("the push names the oid it replaces", async () => {
  const f = fixture();
  await f.write(record(), (await f.read()).oid);
  const { oid } = await f.read();
  await f.write(record(OTHER), oid);
  const pushes = f.ran("push").map((c) => c.args);
  assert.deepEqual(pushes.map((a) => a.find((x) => x.startsWith("--force-with-lease"))), [`--force-with-lease=${REF}:`, `--force-with-lease=${REF}:${oid}`]);
  for (const a of pushes) assert.ok(a.includes("--porcelain") && !a.some((x) => x === "--force" || x === "-f" || x.startsWith("+")));
});

test("a caller's GIT_DIR does not redirect the read or the write", async () => {
  const f = fixture();
  const decoy = fixture();
  decoy.plant(JSON.stringify(record(OTHER)));
  Object.assign(process.env, { GIT_DIR: path.join(decoy.repo, ".git"), GIT_WORK_TREE: decoy.repo });
  let wrote;
  try {
    wrote = await f.write(record(), (await f.read()).oid);
  } finally {
    delete process.env.GIT_DIR;
    delete process.env.GIT_WORK_TREE;
  }
  assert.equal(wrote.pushed, true);
  assert.deepEqual(JSON.parse(f.blob()), record());
  assert.deepEqual(JSON.parse(decoy.blob()), record(OTHER));
  for (const { o } of f.calls) assert.ok(!o.env.GIT_DIR && !o.env.GIT_WORK_TREE);
});

test("credentials in git's error text reach neither the answer nor a file", async () => {
  const f = fixture();
  const leak = () => ({ status: 128, stdout: "", stderr: "fatal: unable to access 'https://alice:s3cret@example.com/owner/repo.git/'", error: null });
  const read = await f.read(f.failing("ls-remote", leak));
  const wrote = await f.write(record(), "", f.failing("push", leak));
  assert.equal(read.state, "unreadable");
  assert.equal(wrote.pushed, false);
  const files = [HOME, STATE].flatMap((d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath || e.path, e.name)));
  assert.doesNotMatch([JSON.stringify([read, wrote]), ...files.map((p) => fs.readFileSync(p, "utf8"))].join("\n"), /s3cret|alice/);
});
