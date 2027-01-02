"use strict";
// The shared record of which PC is a repo's primary host (#3383): one JSON blob the ref below of origin points at.
// It has no commit, so no author or email goes with it, and the record holds random identifiers only. A write is a
// push under a lease on the value the caller read; the record is read back whatever the push reported.

const { spawnSync } = require("node:child_process");
const { mainCheckout } = require("../../../hooks/lib/cron-jobs/files");
const { repoFreeEnv } = require("../../../hooks/lib/cron-jobs/target-repo");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { redactText } = require("../../../hooks/lib/plan-sync/remote-url");
const { resolveOriginAccess, withOriginAccess } = require("../audit-test-debt/origin-access");

const REF = "refs/agents/repo-primary-host";
const GIT_TIMEOUT_MS = 15000;
const VERSION = 1;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LEVELS = ["pml1", "pml2"];

function spawnGit(args, { cwd, env, input, timeout }) {
  return spawnSync("git", args, {
    cwd, env, input, timeout, encoding: "utf8", windowsHide: true, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
}

// gitEnv() — nothing may wait for an answer: a scheduled start has nobody to give one.
function gitEnv() {
  return {
    ...repoFreeEnv(),
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    GIT_SSH_COMMAND: `${process.env.GIT_SSH_COMMAND || "ssh"} -o BatchMode=yes -o ConnectTimeout=10`,
  };
}

// failure(what, r) -> a one-line reason without credentials.
function failure(what, r) {
  const detail = r.error ? r.error.code || r.error.message : String(r.stderr || "").trim().split(/\r?\n/).slice(-3).join(" / ");
  return redactText(`${what} failed (exit ${r.status}): ${detail}`);
}

const pushRejected = (r) => String(r.stdout || "").split(/\r?\n/).some((l) => l.startsWith("!"));

// open({repoDir}, deps) -> {local(args, extra), remote(args)}. remote uses the forge's HTTPS access when there is one,
// then the origin as configured; a push the origin itself rejected is not sent again.
function open({ repoDir }, deps = {}) {
  const run = deps.git || spawnGit;
  const cwd = repoDir ? toWindowsPath(repoDir) : mainCheckout();
  const base = { cwd, env: gitEnv(), timeout: GIT_TIMEOUT_MS };
  const local = (args, extra) => run(args, { ...base, ...extra });
  let access = null;
  const remote = (args) => {
    access = access || resolveOriginAccess({ repoDir: cwd, git: (a) => local(a) });
    const r = withOriginAccess(run, access)(args, base);
    if (r.status === 0 || access.mode === "as-is" || pushRejected(r)) return r;
    return local(args);
  };
  return { local, remote };
}

// parseRecord(text) -> the record with its known fields only, or null.
function parseRecord(text) {
  let v;
  try { v = JSON.parse(text); } catch (_) { return null; }
  const pm = v && typeof v === "object" ? v.pm : null;
  if (!pm || v.v !== VERSION || typeof v.pc !== "string" || !UUID_RE.test(v.pc)) return null;
  if (typeof pm.id !== "string" || pm.id === "" || !LEVELS.includes(pm.level)) return null;
  if (typeof v.at !== "string" || !Number.isFinite(Date.parse(v.at))) return null;
  return { v: VERSION, pc: v.pc, pm: { id: pm.id, level: pm.level }, at: v.at };
}

function read(repo) {
  const unreadable = (reason, oid = null) => ({ state: "unreadable", record: null, oid, reason });
  const origin = repo.local(["config", "--get", "remote.origin.url"]);
  if (origin.status === 1 && !origin.error) return { state: "no-origin", record: null, oid: "", reason: "the repository has no origin" };
  if (origin.status !== 0) return unreadable(failure("git config", origin));
  const listed = repo.remote(["ls-remote", "origin", REF]);
  if (listed.status !== 0) return unreadable(failure("git ls-remote", listed));
  const line = String(listed.stdout || "").split(/\r?\n/).map((l) => l.split("\t")).find((c) => c[1] === REF);
  if (!line) return { state: "empty", record: null, oid: "", reason: null };
  const oid = line[0];
  const fetched = repo.remote(["fetch", "--no-tags", "--no-write-fetch-head", "origin", REF]);
  if (fetched.status !== 0) return unreadable(failure("git fetch", fetched), oid);
  const blob = repo.local(["cat-file", "blob", oid]);
  if (blob.status !== 0) return unreadable(failure("git cat-file", blob), oid);
  const record = parseRecord(blob.stdout);
  return record ? { state: "record", record, oid, reason: null } : unreadable(`${REF} holds no record this version can read`, oid);
}

// push(repo, record, expectedOid) -> the reason the push failed, or null.
function push(repo, record, expectedOid) {
  let oid = "";
  if (record !== null) {
    const { v, pc, pm, at } = record;
    const hashed = repo.local(["hash-object", "-w", "--stdin"], { input: JSON.stringify({ v, pc, pm: { id: pm.id, level: pm.level }, at }) });
    if (hashed.status !== 0) return failure("git hash-object", hashed);
    oid = String(hashed.stdout).trim();
  }
  const r = repo.remote(["push", "--porcelain", `--force-with-lease=${REF}:${expectedOid || ""}`, "origin", `${oid}:${REF}`]);
  return r.status === 0 ? null : failure("git push", r);
}

// readRecord({repoDir}, deps) -> {state: "record"|"empty"|"no-origin"|"unreadable", record, oid, reason}.
function readRecord({ repoDir } = {}, deps) {
  return read(open({ repoDir }, deps));
}

// writeRecord({repoDir, record, expectedOid}, deps) -> {pushed, reread, reason}: record null clears the ref, and
// expectedOid "" expects no record yet. reread is what origin holds afterwards.
function writeRecord({ repoDir, record, expectedOid }, deps) {
  const repo = open({ repoDir }, deps);
  const before = repo.local(["config", "--get", "remote.origin.url"]);
  const reason = before.status === 0 ? push(repo, record, expectedOid) : "the repository has no origin that can be read";
  return { pushed: reason === null, reread: read(repo), reason };
}

module.exports = { REF, readRecord, writeRecord };
