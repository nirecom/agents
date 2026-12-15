"use strict";
// Tests: hooks/lib/local-env.js
// Tags: TL2, scope:issue-specific, qcd-kpi, issue-3228, local-env, env-overlay, blocklist
// #3228: MAX_SESSIONS_PER_HOST is on local-env.js's exact blocklist, because the reservations file it bounds is shared
// by every repo of the host. A project's .env.local must not set it (any letter case), while the global .env and a
// real export still do; an ordinary key of the same .env.local is the control that the local file was read at all.
// The bash counterpart is tests/hooks/feature-2223-local-env-overlay/blocklist-coverage.sh (T3228-*).
// loadDefaultEnv runs in a child process whose HOME / USERPROFILE / AGENTS_MAIN_ROOT / CLAUDE_PROJECT_DIR are all tmp.
// TL3 gap: a real hook process started by Claude Code in a repo whose .env.local sets MAX_SESSIONS_PER_HOST.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "local-env-3228-"));
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); restore(); });

const L = P.load("hooks/lib/local-env.js");
const LOAD_ENV = path.resolve(__dirname, "..", "..", "hooks", "lib", "load-env.js");
// The child loads the global .env plus the overlay into process.env and prints the two keys this file reads.
const PROBE = `require(${JSON.stringify(LOAD_ENV)}).loadDefaultEnv();process.stdout.write(JSON.stringify({max: process.env.MAX_SESSIONS_PER_HOST, ordinary: process.env.ORDINARY_HOST_KEY_3228}));`;
let nCase = 0;
// probe(globalEnv, localEnv, exported) -> {max, ordinary} as the child saw them after loadDefaultEnv.
function probe(globalEnv, localEnv, exported) {
  const dir = path.join(TMP, `c${++nCase}`);
  const home = path.join(dir, "home");
  const cfg = path.join(dir, "cfg");
  const repo = path.join(dir, "repo");
  for (const d of [home, cfg, path.join(repo, ".git")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(cfg, ".env"), globalEnv);
  fs.writeFileSync(path.join(repo, ".env.local"), localEnv);
  const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home, AGENTS_MAIN_ROOT: cfg, CLAUDE_PROJECT_DIR: repo });
  for (const k of Object.keys(env)) if (k.toUpperCase() === "MAX_SESSIONS_PER_HOST" || k.toUpperCase() === "ORDINARY_HOST_KEY_3228") delete env[k];
  if (exported !== undefined) env.MAX_SESSIONS_PER_HOST = exported;
  const r = spawnSync(process.execPath, ["-e", PROBE], { cwd: dir, env, encoding: "utf8", timeout: 30000 });
  assert.strictEqual(r.status, 0, `probe failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

caseBegin("local-env-max-sessions-pure", "hooks/lib/local-env.js");
test("isBlocklisted refuses MAX_SESSIONS_PER_HOST in any letter case; a neighbour name stays allowed", () => {
  for (const k of ["MAX_SESSIONS_PER_HOST", "max_sessions_per_host", "Max_Sessions_Per_Host"]) assert.strictEqual(L.isBlocklisted(k), true, k);
  for (const k of ["MAX_SESSIONS", "MAX_SESSIONS_PER_HOST_X", "QCD_MAX_FIXER_SESSIONS"]) assert.strictEqual(L.isBlocklisted(k), false, k);
});
test("overlay keeps the global value, reports the local key as ignored and still applies the ordinary key", () => {
  const r = L.overlay({ MAX_SESSIONS_PER_HOST: "4" }, { MAX_SESSIONS_PER_HOST: "2", ORDINARY_HOST_KEY_3228: "ok" });
  assert.deepStrictEqual(r, { map: { MAX_SESSIONS_PER_HOST: "4", ORDINARY_HOST_KEY_3228: "ok" }, applied: ["ORDINARY_HOST_KEY_3228"], ignored: ["MAX_SESSIONS_PER_HOST"] });
});
caseEnd();

caseBegin("local-env-max-sessions-process-env", "hooks/lib/local-env.js");
test("a local-only value (lower case too) never reaches process.env, while the ordinary local key does", () => {
  for (const line of ["MAX_SESSIONS_PER_HOST=2", "max_sessions_per_host=2"]) {
    assert.deepStrictEqual(probe("CODE_LANG=english\n", `${line}\nORDINARY_HOST_KEY_3228=ok-3228\n`), { ordinary: "ok-3228" }, line);
  }
});
test("the global .env value applies over a local one, and a real export wins over both", () => {
  const local = "MAX_SESSIONS_PER_HOST=2\nORDINARY_HOST_KEY_3228=ok-3228\n";
  assert.deepStrictEqual(probe("MAX_SESSIONS_PER_HOST=4\n", local), { max: "4", ordinary: "ok-3228" });
  assert.deepStrictEqual(probe("MAX_SESSIONS_PER_HOST=4\n", local, "9"), { max: "9", ordinary: "ok-3228" });
});
caseEnd();
