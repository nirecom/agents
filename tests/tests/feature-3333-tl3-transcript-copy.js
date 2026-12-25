"use strict";
// Tests: tests/lib/tl3-claude.js, tests/lib/tl3-launch-policy.js
// Tags: TL2, tl3-support, launcher, transcript, launch-ledger, fake-claude, node-test, scope:issue-specific
// spawnSyncTl3 / spawnTl3 copy the transcript of a finished launch from the redirected store to
// TL3_TRANSCRIPT_COPY_BASE; a failed copy throws (spawnTl3: ends node with a non-zero status).
// Each launch runs in a driver process that redirects "claude" to a fake writing the transcript.
// TL3 gap (what this test does NOT catch): the real CLI writing its transcript under another layout
// than <store>/projects/<project>/<id>.jsonl. Closest-to-action mitigation: checked at
// WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tl3-transcript-copy-")));
const HELPER = path.resolve(__dirname, "..", "lib", "tl3-claude.js");
const FAKE = path.join(TMP, "fake-claude.js");
const DRIVER = path.join(TMP, "driver.js");
const PROJECT = "proj-a";
const OLD = new Date("2020-01-01T00:00:00Z");
const boxes = [];

after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

// STUB_STORE names the variable whose store is written to ("none" writes nothing).
fs.writeFileSync(FAKE, `"use strict";
const fs = require("fs");
const path = require("path");
const e = process.env;
const argv = process.argv.slice(2);
const at = argv.findIndex((a) => a === "--session-id" || a === "--resume");
const id = argv[at + 1];
const rc = Number(e.STUB_RC || 0);
if (e.STUB_STORE === "none") process.exit(rc);
const store = e.STUB_STORE === "CLAUDE_CONFIG_DIR" ? e.CLAUDE_CONFIG_DIR : path.join(e[e.STUB_STORE], ".claude");
const dir = path.join(store, "projects", ${JSON.stringify(PROJECT)});
fs.mkdirSync(path.join(dir, id, "subagents"), { recursive: true });
const file = path.join(dir, id + ".jsonl");
if (e.STUB_UNREADABLE) { fs.mkdirSync(file); process.exit(rc); }
for (let i = 0; i < Number(e.STUB_LINES || 1); i++) fs.appendFileSync(file, JSON.stringify({ line: i, id }) + "\\n");
fs.utimesSync(file, new Date(${OLD.getTime()}), new Date(${OLD.getTime()}));
fs.writeFileSync(path.join(dir, id, "subagents", "agent-1.jsonl"), JSON.stringify({ agent: id }) + "\\n");
if (e.STUB_HANG) setTimeout(() => {}, 60000); else process.exit(rc);
`);

// The caller of spawnTl3 leaves with status 0 from its own exit listener, so a non-zero status of the
// driver shows that the helper's listener ran first. os.userInfo() answers an empty account directory: a helper
// that loses a pinned path falls back to it, never to the real home.
fs.writeFileSync(DRIVER, `"use strict";
const cp = require("child_process");
const os = require("os");
const { fn, args, timeoutMs, launchEnv, dropped, account } = JSON.parse(process.env.DRIVE);
if (!account) throw new Error("no account directory");
const userInfo = os.userInfo;
os.userInfo = (...a) => ({ ...userInfo(...a), homedir: account });
for (const fn of ["spawnSync", "spawn"]) {
  const real = cp[fn];
  cp[fn] = (cmd, args, opts) => cmd === "claude"
    ? real(process.execPath, [${JSON.stringify(FAKE)}, ...args], { ...opts, shell: false })
    : real(cmd, args, opts);
}
const opts = { stdio: "ignore", timeoutMs };
if (launchEnv) opts.env = { ...process.env, ...launchEnv };
for (const k of dropped) delete opts.env[k];
const say = (o) => require("fs").writeSync(1, JSON.stringify(o));
const helper = require(${JSON.stringify(HELPER)});
if (fn === "spawnSyncTl3") {
  try {
    const r = helper.spawnSyncTl3(args, opts);
    say({ status: r.status, error: r.error ? r.error.code : null });
  } catch (err) {
    say({ threw: err.message });
  }
} else {
  helper.spawnTl3(args, opts).on("exit", (status, signal) => {
    say({ status, signal });
    process.exit(0);
  });
}
`);

function newBox() {
  const id = randomUUID();
  const dir = path.join(TMP, `box-${boxes.length + 1}`);
  const stores = { CLAUDE_CONFIG_DIR: path.join(dir, "config"), HOME: path.join(dir, "home"), USERPROFILE: path.join(dir, "profile") };
  const account = path.join(dir, "account");
  for (const d of [...Object.values(stores), path.join(dir, "outer"), account]) fs.mkdirSync(d, { recursive: true });
  const box = { id, dir, stores, account, base: path.join(dir, "copies"), ledger: path.join(dir, "ledger", "launches.jsonl") };
  boxes.push(box);
  return box;
}

// launch(box, {fn, store, via, stub, args, timeoutMs, dropped, withConfigStore}) — one launch in a driver process. via
// "opts" redirects the stores in opts.env only (the driver's own HOME is another empty directory); "process" in
// process.env. `dropped` names are missing from opts.env; withConfigStore sets CLAUDE_CONFIG_DIR beside another store.
function launch(box, { fn = "spawnSyncTl3", store = "HOME", via = "opts", stub = {}, args, timeoutMs = 30000, dropped = [], withConfigStore = false }) {
  const redirected = { HOME: box.stores.HOME, USERPROFILE: box.stores.USERPROFILE };
  if (withConfigStore || store === "CLAUDE_CONFIG_DIR") redirected.CLAUDE_CONFIG_DIR = box.stores.CLAUDE_CONFIG_DIR;
  const outer = path.join(box.dir, "outer");
  const env = { ...process.env, HOME: outer, USERPROFILE: outer };
  for (const k of ["CLAUDE_CONFIG_DIR", "TL3_MODEL"]) delete env[k];
  Object.assign(env, { TL3_LAUNCH_LEDGER: box.ledger, TL3_TRANSCRIPT_COPY_BASE: box.base, STUB_STORE: store }, stub);
  if (via === "process") Object.assign(env, redirected);
  env.DRIVE = JSON.stringify({ fn, timeoutMs, dropped, account: box.account, launchEnv: via === "opts" ? redirected : null,
    args: args || ["-p", "--session-id", box.id, "hi"] });
  const r = spawnSync(process.execPath, [DRIVER], { cwd: box.dir, env, encoding: "utf8", timeout: 40000 });
  return { rc: r.status, result: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr };
}

const sourceDir = (box, store) => path.join(box.stores[store], store === "CLAUDE_CONFIG_DIR" ? "" : ".claude", "projects", PROJECT);
const copied = (box) => path.join(box.base, PROJECT, `${box.id}.jsonl`);
function assertCopied(box, store, what) {
  for (const rel of [`${box.id}.jsonl`, path.join(box.id, "subagents", "agent-1.jsonl")]) {
    const to = path.join(box.base, PROJECT, rel);
    assert.ok(fs.existsSync(to), `${what}: ${rel} was not copied`);
    assert.strictEqual(fs.readFileSync(to, "utf8"), fs.readFileSync(path.join(sourceDir(box, store), rel), "utf8"), what);
  }
}
function blockBase(box) {
  fs.writeFileSync(path.join(box.dir, "blocker"), "a regular file\n");
  box.base = path.join(box.dir, "blocker", "copies");
}
// assertCopyFailed(launched, fn, status) — spawnSyncTl3 threw; spawnTl3 ended node with a non-zero status. Either
// way the message says that the copy failed and names the status of claude itself.
function assertCopyFailed(launched, fn, status, what) {
  if (fn === "spawnSyncTl3") assert.ok(launched.result && launched.result.threw, `${what}: no exception (${JSON.stringify(launched.result)})`);
  else assert.ok(launched.rc !== null && launched.rc !== 0, `${what}: node ended with ${launched.rc}`);
  const text = fn === "spawnSyncTl3" ? launched.result.threw : launched.err;
  assert.match(text, /was not copied/, what);
  assert.match(text, new RegExp(`claude itself ended with ${status}\\b`), what);
}
const FNS = ["spawnSyncTl3", "spawnTl3"];

caseBegin("a-transcript-in-each-redirected-store-is-copied-with-its-subagents", "tests/lib/tl3-launch-policy.js");
for (const store of ["CLAUDE_CONFIG_DIR", "HOME", "USERPROFILE"]) {
  for (const [fn, via] of [["spawnSyncTl3", "opts"], ["spawnTl3", "process"]]) {
    test(`${fn} copies the transcript and the subagents from the ${store} of ${via === "opts" ? "opts.env" : "process.env"}`, () => {
      const box = newBox();
      const r = launch(box, { fn, store, via });
      assert.deepStrictEqual([r.rc, r.result && r.result.status], [0, 0], r.err);
      assertCopied(box, store, `${fn} ${store}`);
    });
  }
}
caseEnd();

caseBegin("the-ledger-and-the-copy-base-come-from-process-env-not-from-opts-env", "tests/lib/tl3-launch-policy.js");
for (const fn of FNS) {
  test(`${fn} records and copies to the places of process.env when opts.env names neither`, () => {
    const box = newBox();
    const r = launch(box, { fn, dropped: ["TL3_LAUNCH_LEDGER", "TL3_TRANSCRIPT_COPY_BASE"] });
    assert.deepStrictEqual([r.rc, r.result && r.result.status], [0, 0], r.err);
    assertCopied(box, "HOME", fn);
    const rows = fs.readFileSync(box.ledger, "utf8").trim().split("\n").map((l) => JSON.parse(l).session_id);
    assert.deepStrictEqual(rows, [box.id]);
  });
}
caseEnd();

// readdir lists aaa-other before the project of the launch.
caseBegin("an-empty-store-and-another-project-listed-first-do-not-stop-the-copy", "tests/lib/tl3-launch-policy.js");
for (const fn of FNS) {
  test(`${fn} finds the transcript behind an empty CLAUDE_CONFIG_DIR store and another project`, () => {
    const box = newBox();
    fs.mkdirSync(path.join(box.stores.CLAUDE_CONFIG_DIR, "projects"));
    const other = path.join(box.stores.HOME, ".claude", "projects", "aaa-other");
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, `${randomUUID()}.jsonl`), "{}\n");
    const r = launch(box, { fn, withConfigStore: true });
    assert.deepStrictEqual([r.rc, r.result && r.result.status], [0, 0], r.err);
    assertCopied(box, "HOME", fn);
    assert.deepStrictEqual(fs.readdirSync(box.base), [PROJECT], "only the project of the launch is copied");
  });
}
caseEnd();

caseBegin("a-timed-out-launch-is-copied", "tests/lib/tl3-claude.js");
for (const fn of FNS) {
  test(`${fn} copies the transcript of a launch its timeout stopped`, () => {
    const box = newBox();
    const r = launch(box, { fn, stub: { STUB_HANG: "1" }, timeoutMs: 5000 });
    assert.strictEqual(r.rc, 0, r.err);
    assert.strictEqual(r.result.status, null, "the launch was stopped, not finished");
    assertCopied(box, "HOME", fn);
  });
}
caseEnd();

caseBegin("a-failed-copy-throws-or-ends-node-with-a-nonzero-status", "tests/lib/tl3-claude.js");
for (const fn of FNS) {
  test(`${fn} fails when the copy base cannot be written, whether claude succeeded or failed`, () => {
    for (const rc of ["0", "37"]) {
      const box = newBox();
      blockBase(box);
      assertCopyFailed(launch(box, { fn, stub: { STUB_RC: rc } }), fn, rc, `claude exit ${rc}`);
    }
  });
  test(`${fn} fails and keeps the destination when a larger file is already there`, () => {
    const box = newBox();
    const larger = `${"0".repeat(1000)}\n`;
    fs.mkdirSync(path.dirname(copied(box)), { recursive: true });
    fs.writeFileSync(copied(box), larger);
    assertCopyFailed(launch(box, { fn, stub: { STUB_RC: "37" } }), fn, 37, "larger destination");
    assert.strictEqual(fs.readFileSync(copied(box), "utf8"), larger);
  });
  test(`${fn} fails when the source cannot be read`, () => {
    assertCopyFailed(launch(newBox(), { fn, stub: { STUB_UNREADABLE: "1", STUB_RC: "37" } }), fn, 37, "unreadable source");
  });
}
caseEnd();

caseBegin("a-resumed-session-overwrites-its-shorter-copy", "tests/lib/tl3-launch-policy.js");
test("the copy grows from 1 line to 3 after a resume of the same id", () => {
  const box = newBox();
  const lines = () => (fs.existsSync(copied(box)) ? fs.readFileSync(copied(box), "utf8").trim().split("\n").length : 0);
  assert.strictEqual(launch(box, { stub: { STUB_LINES: "1" } }).result.status, 0);
  assert.strictEqual(lines(), 1);
  const r = launch(box, { stub: { STUB_LINES: "2" }, args: ["-p", "--resume", box.id, "again"] });
  assert.deepStrictEqual([r.result.status, lines()], [0, 3], JSON.stringify(r.result));
});
caseEnd();

caseBegin("a-launch-without-a-transcript-returns-the-status-of-claude", "tests/lib/tl3-claude.js");
for (const fn of FNS) {
  test(`${fn} passes 0 and 37 through and copies nothing`, () => {
    for (const status of [0, 37]) {
      const box = newBox();
      const r = launch(box, { fn, store: "none", stub: { STUB_RC: String(status) } });
      assert.deepStrictEqual([r.rc, r.result && r.result.status, fs.existsSync(copied(box))], [0, status, false], r.err);
    }
  });
}
caseEnd();

caseBegin("a-transcript-already-in-the-standard-store-is-left-alone", "tests/lib/tl3-launch-policy.js");
test("a store that is the copy base itself is neither rewritten nor a failure", () => {
  const box = newBox();
  box.base = path.join(box.stores.HOME, ".claude", "projects");
  const r = launch(box, {});
  assert.strictEqual(r.result.status, 0, JSON.stringify(r.result));
  assert.strictEqual(fs.statSync(copied(box)).mtimeMs, OLD.getTime());
  assert.strictEqual(fs.readFileSync(copied(box), "utf8").trim().split("\n").length, 1);
});
caseEnd();

caseBegin("the-ledger-and-the-transcripts-of-the-real-home-stay-untouched", "tests/lib/tl3-claude.js");
test("every launch above is in its fixture ledger and none is in the real home", () => {
  const home = os.userInfo().homedir;
  const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
  const list = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
  const ledgerDir = path.join(home, ".agents", "tl3-launch-ledger");
  const realLedger = list(ledgerDir).map((f) => read(path.join(ledgerDir, f))).join("");
  const projects = path.join(home, ".claude", "projects");
  const dirs = list(projects);
  assert.ok(boxes.length > 0);
  for (const { id, account } of boxes) {
    assert.deepStrictEqual(fs.readdirSync(account), [], `${id} fell back to the account's home`);
    assert.ok(!realLedger.includes(id), `${id} is in the real ledger`);
    assert.ok(!dirs.some((d) => fs.existsSync(path.join(projects, d, `${id}.jsonl`)) || fs.existsSync(path.join(projects, d, id))), `${id} is in the real store`);
  }
  const unrecorded = boxes.filter((b) => !read(b.ledger).includes(b.id)).length;
  assert.strictEqual(unrecorded, 0, `${unrecorded} of ${boxes.length} launches are missing from their fixture ledger`);
});
caseEnd();
