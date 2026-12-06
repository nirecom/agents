"use strict";
// Fixture of tests/hooks/feature-3056-pm-level-*.js (#3056 PM level PML1 / PML2). No case markers.
// Builds on the #2941 writer fixture (fake gh, a home checkout with origin github.com/o/r: short `x` is `o/x`).
// world() runs against a fresh pinned state dir, since the selection rule scans every PM state in the root.
// Assumed contract (listed in the test report):
//   pml2.js pml2Of(repo, pms) -> the winning listPms element | null; levelOf(selfId, pms) -> "pml1" | "pml2";
//   losersOf(pms) -> [{session_id, id, pml2}] for the PMs that change, pml2 null meaning the key is dropped.
//   writer deps.updateTopLevel(sid, fn, opts): when given, every state write of promote / demote goes through it.
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");
const W = require("../feature-2941-pm-writer/fixture");

const { P } = W;
const PML2 = "hooks/pm-session/pml2.js";
const scan = () => require(path.join(P.ROOT, "hooks", "pm-session", "scan"));
const io = () => require(path.join(P.ROOT, "hooks", "workflow-state", "state-io"));
const sel = () => P.load(PML2);
const lc = (s) => String(s).toLowerCase();

// T(n) -> the ISO time n seconds after a fixed base; the selection rule compares `at` values only.
const T = (n) => new Date(Date.UTC(2026, 10, 1) + n * 1000).toISOString();
const ms = (iso) => Date.parse(iso);

// rec({x: 5, y: 3}, [1, ["o/z"]]) -> a pml2 value: explicit records repo -> T(n), and the mark [n, excluded] or null.
function rec(repos, all) {
  return {
    repos: Object.entries(repos || {}).map(([repo, n]) => ({ repo, at: T(n) })),
    all: all ? { at: T(all[0]), excluded: (all[1] || []).slice() } : null,
  };
}

// entry(id, name, pml2, extra) -> an in-memory PM state entry for scan.listActivePms (pure selection cases).
let seq = 0;
function entry(id, name, pml2, extra) {
  const sid = P.uuid(0x30560000 + (++seq));
  const pm = Object.assign(P.pm(Object.assign({ id, name, issues: [] }, extra || {})), pml2 === undefined ? {} : { pml2 });
  return { session_id: sid, file: `${sid}.json`, pm };
}
const pmsOf = (entries) => scan().listActivePms(entries);

// seed(name, pml2, extra) -> {sid, id, name}: an active PM in the pinned state dir, with the raw pml2 record.
let issueN = 9000;
function seed(name, pml2, extra) {
  const o = Object.assign({ issues: [++issueN] }, extra || {});
  const sid = W.nextSid();
  const id = W.seedNamed(sid, name, o);
  if (pml2 !== undefined) patchPm(sid, { pml2 });
  return { sid, id, name };
}
function patchPm(sid, patch) {
  const st = P.raw(sid);
  st.pm = Object.assign({}, st.pm, patch);
  P.writeRaw(sid, st);
}
const pmOf = (sid) => P.readPm(sid) || {};
const pml2Raw = (sid) => pmOf(sid).pml2;
const notices = (sid) => (Array.isArray(pmOf(sid).pml2_notices) ? pmOf(sid).pml2_notices : []);

const live = () => scan().listActivePms(scan().listPmFiles());
// winner(repo, pms?) -> the PM id the selection rule picks for repo, or null.
function winner(repo, pms) {
  const w = sel().pml2Of(repo, pms || live());
  return w ? w.id : null;
}
const levelOf = (id, pms) => sel().levelOf(id, pms || live());

// candidates(repo, pms) -> the PM ids that are candidates for repo, by the plan's definition written here
// independently: an explicit record for repo, or a mark that does not exclude repo.
function candidates(repo, pms) {
  const out = [];
  for (const p of pms) {
    const r = p.pm && p.pm.pml2;
    if (!r) continue;
    const explicit = (r.repos || []).some((x) => lc(x.repo) === lc(repo));
    const marked = r.all && !(r.all.excluded || []).some((x) => lc(x) === lc(repo));
    if (explicit || marked) out.push(p.id);
  }
  return out;
}

// applyLosers(pms, losers) -> a copy of pms with each loser's pml2 replaced (null drops the key).
function applyLosers(pms, losers) {
  const by = new Map((losers || []).map((l) => [l.session_id, l]));
  return pms.map((p) => {
    const l = by.get(p.session_id);
    if (!l) return p;
    const pm = Object.assign({}, p.pm);
    if (l.pml2 === null || l.pml2 === undefined) delete pm.pml2;
    else pm.pml2 = l.pml2;
    return Object.assign({}, p, { pm });
  });
}

// world(fn) — fn against a fresh state dir whose PM id migration is recorded done.
const world = (fn) => W.alone(() => { W.migrationDone(true); return fn(); });

// foreignHome() -> a checkout whose origin is not GitHub (gitlab.example.com/o/r), made once, removed after.
let foreign = null;
function foreignHome() {
  if (foreign) return foreign;
  foreign = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-foreign-"));
  for (const args of [["init", "-q"], ["config", "core.hooksPath", "/dev/null"], ["remote", "add", "origin", "https://gitlab.example.com/o/r.git"]]) {
    const r = cp.spawnSync("git", ["-C", foreign, ...args], { encoding: "utf8", timeout: 20000 });
    assert.strictEqual(r.status, 0, r.stderr);
  }
  after(() => { try { fs.rmSync(foreign, { recursive: true, force: true, maxRetries: 3 }); } catch (_) { /* Windows may hold it */ } });
  return foreign;
}

// run(sid, name, args, deps, cwd) -> runPmWriter's result for a typed /<name> <args> from cwd (default: the home
// checkout); a throw is {threw}.
function run(sid, name, args, deps, cwd) {
  const fn = W.writer();
  const input = { session_id: sid, hook_event_name: "UserPromptSubmit", prompt: P.wrapped(name, args || ""), cwd: cwd || W.home };
  try {
    return fn(input, Object.assign({ now: () => Date.now() }, deps || {})) || {};
  } catch (e) {
    return { threw: e.message };
  }
}
const promote = (sid, args, deps, cwd) => run(sid, "pm-promote", args, deps, cwd);
const demote = (sid, args, deps, cwd) => run(sid, "pm-demote", args, deps, cwd);
const ok = (r) => assert.ok(!W.blocked(r) && !r.threw && typeof r.context === "string", `expected acceptance, got ${W.brief(r)}`);
const refused = (r, re) => {
  assert.ok(W.blocked(r), `expected a block, got ${W.brief(r)}`);
  if (re) assert.match(r.block, re);
};

// failingAt(selfSid, k) -> {deps, writes}: deps.updateTopLevel passes every write through to state-io, except the
// k-th (0-based) write to a session other than selfSid, which throws without writing.
function failingAt(selfSid, k) {
  const writes = [];
  const deps = {
    updateTopLevel: (sid, fn, opts) => {
      if (sid !== selfSid) {
        writes.push(sid);
        if (writes.length - 1 === k) throw new Error("injected write failure");
      }
      return io().updateTopLevel(sid, fn, opts);
    },
  };
  return { deps, writes };
}

// pmStatePml2(args) -> the parsed stdout of an in-process `bin/pm-state pml2 …` (home o/r), plus code and err.
function pmStatePml2(args) {
  const cli = require(path.join(P.ROOT, "bin", "lib", "pm-state", "cli.js"));
  let out = "";
  let err = "";
  const code = cli.main(["pml2"].concat(args), {
    out: (s) => { out += s; }, err: (s) => { err += s; },
    resolveOwnerRepoFromOrigin: () => ({ ok: true, ownerRepo: "o/r" }),
  });
  let json = null;
  try { json = JSON.parse(out.trim()); } catch (_) { json = null; }
  return { code, out, err, json };
}
// pml2IdOf(answer) -> the PM id a `pm-state pml2` answer names, or null ({pml2: null}).
const pml2IdOf = (j) => (j && j.pml2 ? j.pml2.id : null);

module.exports = {
  W, P, PML2, T, ms, rec, entry, pmsOf, seed, patchPm, pmOf, pml2Raw, notices, live, winner, levelOf, candidates,
  applyLosers, world, foreignHome, run, promote, demote, ok, refused, failingAt, pmStatePml2, pml2IdOf, sel, scan, io, lc,
};
