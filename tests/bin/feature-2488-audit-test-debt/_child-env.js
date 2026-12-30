"use strict";
// Private helpers of ../feature-2488-audit-test-debt-child-env.js: a driver that runs
// bin/audit-test-debt with child_process.spawnSync patched (every bash script start is logged with the env the child
// really gets), the settings root / audited repo fixtures, and one --dry-run delta audit through the CLI.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const S = require("./_shared");
const D = require("./_delta");

const CHILDREN = ["plan", "suite", "select-tests.sh", "local-run-file.sh", "heavy.sh"];
const CARRIED = ["RUN_TL3", "RUN_TL4", "TL3_MODEL"];
const KEYS = CARRIED.concat(["ATD_DOTENV_MARK", "ATD_LOCAL_MARK", "ATD_LATE_MARK", "ATD_LAUNCH_MARK", "AGENTS_MAIN_ROOT", "AGENTS_BASH_PATH",
  "RUN_ALL_DUR_DIR", "RUN_ALL_TIMEOUT_SECONDS", "TEST_LANES_CLASS"]);

// once(make) — make()'s value shared by the cases; a throw is kept, so each case reports it.
function once(make) {
  let got = null;
  return () => {
    if (!got) { try { got = { value: make() }; } catch (error) { got = { error }; } }
    if (got.error) throw got.error;
    return got.value;
  };
}
const samePath = (a, b) => {
  const norm = (p) => { const r = fs.realpathSync.native(p); return process.platform === "win32" ? r.toLowerCase() : r; };
  return Boolean(a) && Boolean(b) && norm(a) === norm(b);
};

// The driver answers bin/select-tests.sh itself (tests/a.sh), and writes ATD_LATE_MARK into process.env at the
// first run-all start, as a later .env read inside the audit would.
const DRIVER = `"use strict";
const cp = require("node:child_process");
const fs = require("node:fs");
const real = cp.spawnSync;
const KEYS = ${JSON.stringify(KEYS)};
const pick = (env) => Object.fromEntries(KEYS.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));
cp.spawnSync = function (cmd, args, opts) {
  const list = Array.isArray(args) ? args.map(String) : [];
  const o = (Array.isArray(args) ? opts : args) || {};
  const base = (list[0] || "").replace(/\\\\/g, "/").split("/").pop();
  let child = null;
  if (base === "run-all.sh") child = list.includes("--print-plan") ? "plan" : "suite";
  else if (["select-tests.sh", "local-run-file.sh", "heavy.sh"].includes(base)) child = base;
  else if (list[0] === "-c" && /uname/.test(list[1] || "")) child = "bash-probe";
  if (child === null) return real.apply(this, arguments);
  fs.appendFileSync(process.env.ATD_SPAWN_LOG, JSON.stringify({ child, cmd: String(cmd), cwd: String(o.cwd || process.cwd()),
    env: pick(o.env || process.env), own: pick(process.env) }) + "\\n");
  if (child === "plan") process.env.ATD_LATE_MARK = "late";
  if (child === "select-tests.sh") return { status: 0, stdout: String(o.cwd).replace(/\\\\/g, "/") + "/tests/a.sh\\n", stderr: "" };
  return real.apply(this, arguments);
};
const cli = process.argv[2];
process.argv = [process.argv[0], cli].concat(process.argv.slice(3));
require(cli);
`;

const UNSET = CARRIED.concat(["AGENTS_MAIN_ROOT", "AGENTS_BASH_PATH", "NIGHTLY_JOBS_BASH", "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_PROJECT_DIR", "TEST_COMPUTE_NODE", "AUDIT_TEST_DEBT_FORGE_HTTPS"]);

// auditChildren(f, {cli, env}) -> {spawns, ctx, suiteSeen, rerunSeen}: one --dry-run delta audit of f started with
// exactly env over a scrubbed process.env. It must succeed and start every child, so no case passes on nothing.
function auditChildren(f, { cli = S.CLI, env: extra = {} } = {}) {
  const work = S.tmpDir("child-env");
  const at = (name) => path.join(work, name);
  fs.writeFileSync(at("driver.js"), DRIVER);
  const env = Object.assign({}, process.env, { RUN_ALL_CACHE_DIR: f.cache, HOME: f.home, GIT_CEILING_DIRECTORIES: path.dirname(f.repo),
    ATD_SPAWN_LOG: at("spawns.jsonl"), ATD_SUITE_SEEN: at("suite.env").replace(/\\/g, "/"), ATD_RERUN_SEEN: at("rerun.env").replace(/\\/g, "/") });
  for (const k of UNSET) delete env[k];
  const r = spawnSync(process.execPath, [at("driver.js"), cli, "--node", "local", "--dry-run"],
    { cwd: f.repo, env: Object.assign(env, extra), encoding: "utf8", timeout: 120000 });
  const read = (name) => { try { return fs.readFileSync(at(name), "utf8"); } catch { return ""; } };
  const spawns = read("spawns.jsonl").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const ctx = spawns.map((s) => JSON.stringify([s.child, s.cmd, s.cwd, s.env])).concat([`${r.stdout || ""}${r.stderr || ""}${r.error || ""}`]).join("\n");
  assert.equal(r.status, 0, ctx);
  for (const c of CHILDREN) assert.ok(spawns.some((s) => s.child === c), `${c} was started\n${ctx}`);
  return { ctx, spawns, suiteSeen: pairs(read("suite.env")), rerunSeen: pairs(read("rerun.env")) };
}
const pairs = (text) => Object.fromEntries(text.split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

// settingsRoot(lines) — a directory whose .env holds lines.
function settingsRoot(lines) {
  const dir = S.tmpDir("settings");
  fs.writeFileSync(path.join(dir, ".env"), lines.join("\n") + "\n");
  return dir;
}

// The launcher's root decoy reads its retired-name list from this test file.
const RETIRED_NAMES = "tests/bin/feature-2561-root-names-residue.sh";
// toolCopy() — a copy of this checkout's tools, so a run without AGENTS_MAIN_ROOT reads a fixture .env.
function toolCopy() {
  const dir = S.tmpDir("tools");
  const filter = (src) => !/^(node_modules|__pycache__|\.env.*)$/.test(path.basename(src));
  for (const rel of ["bin", "hooks", "tests/lib", RETIRED_NAMES]) fs.cpSync(path.join(S.ROOT, rel), path.join(dir, rel), { recursive: true, filter });
  return dir;
}

const LAUNCHER_PARTS = ["bin/get-config-var", "bin/test-language-registry", "bin/lib", "hooks/lib", "hooks/workflow-state",
  "tests/lib", RETIRED_NAMES];
const SUITE = "#!/usr/bin/env bash\n" +
  "if [ \"${1:-}\" = \"--print-plan\" ]; then printf 'plan\\t1\\t1\\ttests/a.sh\\tTL2\\n'; exit 0; fi\n" +
  "( . bin/lib/run-all-launch.sh && run_all_carried_read ) >\"$ATD_SUITE_SEEN\"\n" +
  "echo \"FAIL: tests/a.sh (exit 1)\"\necho \"Results: 0 passed, 1 failed\"\nexit 1\n";
const RERUN_TEST = "#!/usr/bin/env bash\n" +
  `for k in ${CARRIED.join(" ")}; do if [ -n "\${!k:-}" ]; then printf '%s=%s\\n' "$k" "\${!k}"; fi; done >"$ATD_RERUN_SEEN"\nexit 1\n`;

// launcherRepo(tools) — a delta-run repo carrying the real run-all launcher and settings reader: its suite records
// what run_all_carried_read gives, its tests/a.sh what the re-run hands the test.
function launcherRepo(tools) {
  const files = { "tests/run-all.sh": SUITE, "tests/a.sh": RERUN_TEST };
  const add = (rel) => {
    const abs = path.join(tools, rel);
    if (fs.statSync(abs).isDirectory()) for (const n of fs.readdirSync(abs)) add(`${rel}/${n}`);
    else files[rel] = fs.readFileSync(abs);
  };
  LAUNCHER_PARTS.forEach(add);
  return D.deltaRepo(files);
}

module.exports = { CARRIED, CHILDREN, once, samePath, auditChildren, settingsRoot, toolCopy, launcherRepo };
