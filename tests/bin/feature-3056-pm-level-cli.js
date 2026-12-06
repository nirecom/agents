"use strict";
// tests/bin/feature-3056-pm-level-cli.js
// Tests: bin/lib/pm-state/pml2.js
// Tags: TL2, scope:issue-specific, pm-state, pm-level
// #3056: the read-only `bin/pm-state pml2 [--repo R] [--issue ref]` answers {repo, pml2: {id, name, session_id}
// | null} by the selection rule; show and list gain level and scope; the usage line names pml2. In process
// through cli.main with the home origin o/r, and L6 spawns the worktree's bin/pm-state as a process.
// TL3 gap: a model reading the pml2 answer inside a live PM session is not observed here.

const { isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-cli-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const F = require(path.join(__dirname, "..", "hooks", "feature-3056-pm-level", "fixture.js"));
const { P, rec, seed, world, pmStatePml2, pml2IdOf } = F;
const cliMain = (argv) => {
  const cli = require(path.join(P.ROOT, "bin", "lib", "pm-state", "cli.js"));
  let out = "";
  let err = "";
  const code = cli.main(argv, { out: (s) => { out += s; }, err: (s) => { err += s; }, resolveOwnerRepoFromOrigin: () => ({ ok: true, ownerRepo: "o/r" }) });
  let json = null;
  try { json = JSON.parse(out.trim()); } catch (_) { json = null; }
  return { code, out, err, json };
};

test("L1 pml2 --repo names the repo's winner with its id, name and session id, or null", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const b = seed("PM-b", rec({ "o/x": 3 }));
  const m = seed("PM-m", rec({}, [2, ["o/q"]]));
  const r = pmStatePml2(["--repo", "o/x"]);
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.json.repo, "o/x");
  assert.deepStrictEqual(r.json.pml2, { id: b.id, name: b.name, session_id: b.sid });
  assert.strictEqual(pml2IdOf(pmStatePml2(["--repo", "o/y"]).json), m.id, "the mark covers o/y");
  const q = pmStatePml2(["--repo", "o/q"]);
  assert.strictEqual(q.code, 0, q.err);
  assert.strictEqual(q.json.pml2, null, "the only mark excludes o/q");
  assert.notStrictEqual(pml2IdOf(r.json), a.id);
}));

test("L2 pml2 resolves a short --repo, the home repo with no flag, and the repo of an --issue", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1, "o/r": 1 }));
  assert.strictEqual(pml2IdOf(pmStatePml2(["--repo", "x"]).json), a.id);
  const home = pmStatePml2([]);
  assert.strictEqual(home.code, 0, home.err);
  assert.strictEqual(home.json.repo, "o/r");
  assert.strictEqual(pml2IdOf(home.json), a.id);
  assert.strictEqual(pml2IdOf(pmStatePml2(["--issue", "o/x#12"]).json), a.id);
  assert.strictEqual(pml2IdOf(pmStatePml2(["--issue", "#12"]).json), a.id, "a bare issue is the home repo's");
  assert.strictEqual(pmStatePml2(["--issue", "o/z#12"]).json.pml2, null);
}));

test("L3 pml2 refuses a malformed flag with exit 2 and writes nothing", () => world(() => {
  const r = pmStatePml2(["--repo"]);
  assert.strictEqual(r.code, 2, `${r.out} ${r.err}`);
  assert.strictEqual(pmStatePml2(["--bogus", "1"]).code, 2);
}));

test("L4 show and list carry level and scope", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 3 }));
  const b = seed("PM-b", rec({ "o/x": 1 }));
  const s = cliMain(["show", "--session", a.sid]);
  assert.strictEqual(s.code, 0, s.err);
  assert.strictEqual(s.json.level, "pml2");
  assert.ok(JSON.stringify(s.json.scope || null).includes("o/x"), JSON.stringify(s.json));
  assert.strictEqual(cliMain(["show", "--session", b.sid]).json.level, "pml1");
  const l = cliMain(["list"]);
  assert.strictEqual(l.code, 0, l.err);
  const by = Object.fromEntries(l.json.pms.map((p) => [p.id, p]));
  assert.strictEqual(by[a.id].level, "pml2");
  assert.strictEqual(by[b.id].level, "pml1");
  assert.ok("scope" in by[a.id], JSON.stringify(by[a.id]));
}));

// spawnPmState(args) -> the worktree's bin/pm-state as a child from the home checkout (origin o/r), state pinned.
function spawnPmState(args) {
  const env = Object.assign({}, process.env);
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = require("node:child_process").spawnSync(process.execPath, [path.join(P.ROOT, "bin", "pm-state"), ...args], { cwd: F.W.home, env, encoding: "utf8", timeout: 60000 });
  let json = null;
  try { json = JSON.parse(String(r.stdout || "").trim()); } catch (_) { json = null; }
  return { code: r.status, out: r.stdout || "", err: r.stderr || "", json };
}

test("L6 bin/pm-state pml2 run as a process: --repo, the home repo with no flag, a malformed flag, the usage line", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 2, "o/r": 2 }));
  const x = spawnPmState(["pml2", "--repo", "o/x"]);
  assert.strictEqual(x.code, 0, x.err);
  assert.deepStrictEqual(x.json, { repo: "o/x", pml2: { id: a.id, name: a.name, session_id: a.sid } });
  const home = spawnPmState(["pml2"]);
  assert.strictEqual(home.code, 0, home.err);
  assert.strictEqual(home.json.repo, "o/r");
  assert.strictEqual(pml2IdOf(home.json), a.id);
  assert.strictEqual(spawnPmState(["pml2", "--repo", "o/z"]).json.pml2, null);
  assert.strictEqual(spawnPmState(["pml2", "--repo"]).code, 2);
  const u = spawnPmState(["no-such-command"]);
  assert.strictEqual(u.code, 2);
  assert.match(u.err, /\bpml2\b/);
}));

test("L5 the usage line names pml2", () => {
  const r = cliMain(["no-such-command"]);
  assert.strictEqual(r.code, 2);
  assert.match(r.err, /\bpml2\b/);
});
