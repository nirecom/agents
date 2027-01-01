"use strict";
// A temporary PC (home, state, settings, repository) and the fake answers decideHost reads, for
// tests/bin/feature-3383-decide.js. Requiring this file pins the environment.

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isolate, gitInit } = require("../../lib/harness");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "decide-3383-"));
const ROOT = path.join(__dirname, "..", "..", "..");
const TARGET_REPO = path.join(ROOT, "hooks", "lib", "cron-jobs", "target-repo.js");
// Loaded inside each case, so a missing module fails every case by name.
const D = () => require(path.join(ROOT, "bin", "lib", "cron-jobs", "decide.js"));
const T = () => require(TARGET_REPO);
for (const k of ["CRON_JOBS_SCHEDULE", "RUN_QCD_KPI", "RUN_AUDIT_TEST_DEBT", "CRON_JOBS_RUN_ID", "GIT_DIR", "GIT_WORK_TREE"]) delete process.env[k];

function cleanup() {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

const ME = "11111111-2222-4333-8444-555555555555";
const OTHER = "99999999-8888-4777-8666-555555555555";
const NOW = new Date("2026-01-10T08:00:30.000Z");
const slashed = (p) => p.replace(/\\/g, "/");
const ORIGIN = "https://github.com/owner/repo.git";

function git(dir, ...args) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(`fixture git ${args.join(" ")}: ${r.stderr || r.error}`);
  return r.stdout.trim();
}

function put(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === "string" ? body : JSON.stringify(body));
  return file;
}

let seq = 0;
// pc({keys, id, mark, last, marker, origin}) — a new PC that this process now runs on.
//   keys: .env text; id: identifier file body (null: none); mark: uninstalled.json body; last: last-read.json body;
//   marker: install marker body; origin: remote URL, or null for a repository without one.
function pc({ keys = "", id = { v: 1, id: ME, created_at: "2026-01-01T00:00:00.000Z" }, mark, last, marker, origin = ORIGIN } = {}) {
  const dir = path.join(TMP, `pc${++seq}`);
  const at = { home: path.join(dir, "home"), state: path.join(dir, "state"), root: path.join(dir, "root"), repo: path.join(dir, "repo"), cache: path.join(dir, "cache") };
  for (const d of Object.values(at)) fs.mkdirSync(d, { recursive: true });
  Object.assign(process.env, { HOME: at.home, USERPROFILE: at.home, AGENTS_STATE_DIR: at.state, AGENTS_MAIN_ROOT: at.root, RUN_ALL_CACHE_DIR: slashed(at.cache) });
  for (const d of [at.root, at.repo]) gitInit(d);
  if (origin) git(at.repo, "remote", "add", "origin", origin);
  put(path.join(at.root, ".env"), `${keys}\n`);
  const own = path.join(at.home, ".agents", "cron-jobs");
  Object.assign(at, { identifier: path.join(own, "pc-identifier.json"), lastRead: path.join(own, "last-read.json"), mark: path.join(own, "uninstalled.json") });
  if (id !== null) put(at.identifier, id);
  if (mark !== undefined) put(at.mark, mark);
  if (last !== undefined) put(at.lastRead, last);
  if (marker !== undefined) put(path.join(at.state, "logs", "cron-jobs-install.json"), marker);
  return at;
}

// entry(n, fields) -> one listPmFilesReport entry; pms(report entries) -> the matching listActivePms elements.
function entry(n, fields = {}, id = `pm-${"abcdefghij".slice(0, 9)}${"abcdefg"[n]}`) {
  return { session_id: `00000000-0000-4000-8000-00000000000${n}`, file: path.join(TMP, `${n}.json`), pm: { id, name: `PM${n}`, issues: [], current_since: "2026-01-01T00:00:00.000Z", archived_at: null, ...fields } };
}
const active = (e) => ({ id: e.pm.id, name: e.pm.name, session_id: e.session_id, issues: [], file: e.file, pm: e.pm, archived: Boolean(e.pm.archived_at) });
const pml2 = (...repos) => ({ pml2: { repos: repos.map((repo) => ({ repo, at: "2026-01-02T00:00:00.000Z" })), all: null } });
const pml2All = (...excluded) => ({ pml2: { repos: [], all: { at: "2026-01-02T00:00:00.000Z", excluded } } });
const PM1 = active(entry(1, { repo: "owner/repo" }));
const PM2 = active(entry(2, { repo: "owner/repo", ...pml2("owner/repo") }));

const recordOf = (who) => ({ v: 1, pc: who, pm: { id: "pm-zzzzzzzzzz", level: "pml1" }, at: "2026-01-05T00:00:00.000Z" });
const READ = {
  own: { state: "record", record: recordOf(ME), oid: "a".repeat(40), reason: null },
  other: { state: "record", record: recordOf(OTHER), oid: "b".repeat(40), reason: null },
  empty: { state: "empty", record: null, oid: "", reason: null },
  noOrigin: { state: "no-origin", record: null, oid: "", reason: "no origin" },
  unreadable: { state: "unreadable", record: null, oid: null, reason: "ls-remote timed out" },
};
const lastOf = (read) => ({ v: 1, repo: "owner/repo", state: read.state, record: read.record, read_at: "2026-01-09T00:00:00.000Z" });

// host({read, pms, unknown, wrote}) -> {deps, writes, reads}: fake answers; wrote is what a push reports.
function host({ read = READ.empty, pms = [], unknown = [], wrote } = {}) {
  const h = { writes: [], reads: 0 };
  h.deps = {
    readRecord: () => { h.reads++; return read; },
    writeRecord: (o) => {
      h.writes.push(o);
      if (typeof wrote === "function") return wrote(o);
      return wrote || { pushed: true, reread: { state: o.record ? "record" : "empty", record: o.record, oid: "c".repeat(40), reason: null } };
    },
    targetRepo: () => ({ names: ["owner/repo"], forgeNameKnown: true, reason: null }),
    targetPms: () => ({ pms, unknown }),
    durationTotal: () => ({ ok: true, total_seconds: 10, files: 1, missing: 0, reason: "ok" }),
  };
  return h;
}

const decide = (at, h, write = true, deps = {}) => D().decideHost({ now: NOW, repoDir: at.repo, write }, { ...h.deps, ...deps });

module.exports = {
  decide, cleanup, pc, git, slashed, entry, active, pml2, pml2All, host, lastOf, recordOf, D, T,
  TARGET_REPO, ME, OTHER, NOW, READ, PM1, PM2, ORIGIN,
};
