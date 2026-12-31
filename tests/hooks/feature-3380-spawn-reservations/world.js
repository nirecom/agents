"use strict";
// Fixture of tests/hooks/feature-3380-spawn-reservations.js and its spawn-worker.js: one tmp host (home, Claude config
// dir, .env, reservations file, .id files, background records) and thin callers of the code under test. Not a test on its own.

const assert = require("node:assert");
const cp = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { gitInit, isolate } = require("../../lib/harness");
const P = require("../../lib/pm-state-fixture");

const ISSUE = "o/spawn#11";
const SECOND = "o/spawn#12";
const FAR = "9999-12-31T23:59:59.999Z";
const HOUR = 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const refOf = (key) => { const [repo, n] = key.split("#"); return { repo, number: Number(n) }; };

module.exports = function world() {
  const restore = isolate();
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "spawn-reservations-"));
  const HOME = path.join(TMP, "home");
  const ENV_ROOT = path.join(TMP, "env-root");
  const CFG = path.join(TMP, "cfg");
  const OTHER_CFG = path.join(TMP, "cfg-other");
  const TRANSCRIPTS = path.join(TMP, "transcripts");
  const PROJECT = path.join(TMP, "project");
  for (const d of [HOME, ENV_ROOT, CFG, OTHER_CFG, TRANSCRIPTS, PROJECT]) fs.mkdirSync(d);
  const PINS = { HOME, USERPROFILE: HOME, CLAUDE_CONFIG_DIR: CFG, AGENTS_MAIN_ROOT: ENV_ROOT, CLAUDE_PROJECT_DIR: PROJECT, CLAUDE_TRANSCRIPT_BASE_DIR: TRANSCRIPTS, AGENTS_STATE_DIR: path.join(TMP, "agents-state") };
  const saved = [...Object.keys(PINS), "MAX_SESSIONS_PER_HOST", "CLAUDE_CODE_SESSION_ID"].map((k) => [k, process.env[k]]);
  Object.assign(process.env, PINS);
  delete process.env.MAX_SESSIONS_PER_HOST;

  const RES_FILE = path.join(HOME, ".agents", "session-reservations", "reservations.json");
  const S = P.load("hooks/lib/session-reservations.js");
  const SP = P.load("hooks/lib/session-reservations/spawn.js");
  const C = P.load("hooks/lib/session-census.js");
  const R = P.load("bin/lib/qcd-kpi/reserve.js");
  const B = P.load("hooks/lib/claude-background-record.js");
  let n = 0;
  let nEntry = 0;

  // repo(url) -> a fixture git repo; url null -> no origin.
  function repo(url) {
    const dir = path.join(TMP, `repo-${++n}`);
    fs.mkdirSync(dir);
    gitInit(dir);
    if (url) assert.strictEqual(cp.spawnSync("git", ["-C", dir, "remote", "add", "origin", url], { timeout: 30000 }).status, 0, "fixture: no origin");
    return dir;
  }
  const REPO = repo("https://github.com/o/spawn.git");
  const BARE = repo(null);

  const w = {
    ISSUE, SECOND, FAR, HOUR, HOME, CFG, OTHER_CFG, TMP, REPO, BARE, RES_FILE, S, SP, C, R, B, P, iso, refOf, repo,

    reset(max = 7) {
      fs.rmSync(path.join(HOME, ".agents"), { recursive: true, force: true });
      for (const d of [CFG, OTHER_CFG]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d); }
      fs.mkdirSync(path.join(CFG, "sessions"));
      fs.writeFileSync(path.join(ENV_ROOT, ".env"), `MAX_SESSIONS_PER_HOST=${max}\n`);
      delete process.env.CLAUDE_CODE_SESSION_ID;
    },
    close() {
      for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      fs.rmSync(TMP, { recursive: true, force: true });
      restore();
    },

    sid: () => P.uuid(0x33800000 + ++n),
    // enlist(sid) -> lists sid as a session whose process is alive.
    enlist(sid) { fs.writeFileSync(path.join(CFG, "sessions", `${++nEntry}.json`), JSON.stringify({ sessionId: sid, name: `s${nEntry}`, updatedAt: Date.now(), pid: process.pid })); return sid; },
    // live(kind, {sid, owns: [key], intent: text, cwd, name}) -> the sid of a live session in that state. kind: none,
    // pending, workflow, waiting, pm, closed, corrupt. owns fills pm_owner_records, intent the `## Issues` lines.
    live(kind, o = {}) {
      const sid = o.sid || w.sid();
      const ctx = { cwd: o.cwd || REPO, git_branch: "main", transcript_path: "/fixture/t/s.jsonl" };
      if (kind === "pm") P.seedPm(sid, P.pm({ id: `pm-spawn${String(n).padStart(5, "0")}`, name: o.name || "Caller" }), { wfInit: "complete", ctx });
      else if (kind === "corrupt") { P.seedState(sid, { ctx }); fs.writeFileSync(P.statePath(sid), "{not json"); }
      else if (kind !== "none") P.seedState(sid, kind === "pending" ? { ctx } : { wfInit: "complete", ctx });
      if (kind === "waiting") P.load("hooks/lib/session-wait/write.js").setWait(sid, [{ repo: "o/dep", number: 1 }], "user");
      if (kind === "closed") P.load("hooks/workflow-state").markStep(sid, "merge_to_main", "complete");
      if (o.owns) { const st = P.raw(sid); st.pm_owner_records = Object.fromEntries(o.owns.map((k) => [k, { pm_id: null, at: iso(Date.now()) }])); P.writeRaw(sid, st); }
      if (o.intent) fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-intent.md`), `# Fixture\n\n## Issues\n\n${o.intent}\n`);
      return w.enlist(sid);
    },

    // fixerRec / spawnRec -> one record of each purpose; o overrides record fields, sp the `spawn` fields.
    fixerRec: (issue, o = {}) => Object.assign({ id: `1.f${++n}`, purpose: "qcd-fixer", issue, holder_session: P.uuid(0x3380e000 + n), reserved_at: iso(Date.now()), expires_at: iso(Date.now() + 100 * HOUR), claimed_by: null }, o),
    spawnRec(sp = {}, o = {}) {
      const kind = sp.kind || "workflow";
      const spawn = Object.assign({ launch_id: crypto.randomUUID(), short_id: null, kind, weight: kind === "pm" ? 0.25 : 1, issues: kind === "pm" ? [] : [ISSUE], name: kind === "pm" ? "Ops" : null, launch_until: iso(Date.now() + 120 * 1000), claude_dir: CFG, prior: [] }, sp);
      const issue = kind === "pm" ? `spawn:pm:${spawn.name.toLowerCase()}` : `spawn:${spawn.issues[0]}`;
      return Object.assign({ id: `1.s${++n}`, purpose: "session-spawn", issue, holder_session: P.uuid(0x3380d000 + n), reserved_at: iso(Date.now()), expires_at: FAR, claimed_by: null, spawn }, o);
    },
    PAST: () => iso(Date.now() - 1000),
    write(records) { fs.mkdirSync(path.dirname(RES_FILE), { recursive: true }); fs.writeFileSync(RES_FILE, typeof records === "string" ? records : JSON.stringify({ version: 1, reservations: records })); },
    text: () => fs.readFileSync(RES_FILE, "utf8"),
    read: () => (fs.existsSync(RES_FILE) ? JSON.parse(w.text()).reservations : []),
    find: (id) => w.read().find((r) => r.id === id),
    // edit(id, fn) -> fn(record) applied in the file, as time passing or a lost write would leave it.
    edit(id, fn) { const all = w.read(); fn(all.find((r) => r.id === id)); w.write(all); },
    bind(launchId, shortId) { const d = path.join(HOME, ".agents", "session-spawn"); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `${launchId}.id`), shortId); },
    // backgroundRecord(shortId, body, cfg) -> the record Claude keeps of a background session; a string body is written as is.
    backgroundRecord(shortId, body, cfg = CFG) {
      const d = path.join(cfg, "jobs", shortId);
      fs.mkdirSync(d, { recursive: true });
      const sid = `${shortId}-0000-4000-8000-000000000000`;
      fs.writeFileSync(path.join(d, "state.json"), typeof body === "string" ? body : JSON.stringify(Object.assign({ sessionId: sid, resumeSessionId: sid, daemonShort: shortId, cwd: REPO }, body)));
    },

    census: (atMs = Date.now()) => C.takeCensusDetail({ budgetMs: 5000, atMs, strictList: true }),
    // spawn({kind, issues, name, nowMs}) -> reserveSpawn's result.
    spawn(o = {}) {
      const nowMs = o.nowMs || Date.now();
      const kind = o.kind || "workflow";
      return SP.reserveSpawn({ kind, issues: o.issues || (kind === "pm" ? [] : [ISSUE]), name: o.name || null, launchId: o.launchId || crypto.randomUUID(), claudeDir: CFG, nowMs, census: () => w.census(nowMs) });
    },
    // word(result) -> "reserved" or the reason of the refusal.
    word: (r) => (r.status === "refused" ? r.reason : r.status),
    caller() { process.env.CLAUDE_CODE_SESSION_ID = w.live("pm"); },
    // fixer(key) / release(key) -> the first output word of reserve-fixer / release-fixer.
    fixer(key) {
      const out = [];
      R.reserveFixer({ ref: refOf(key) }, { out: (s) => out.push(String(s)), err: () => {} });
      const m = /^(?:REASON=(\S+)|RESERVED=\S+( ALREADY=1)?)/.exec(out[0] || "");
      return m ? m[1] || (m[2] ? "already" : "reserved") : `no output: ${JSON.stringify(out)}`;
    },
    release(key) { const out = []; R.releaseFixer({ ref: refOf(key) }, { out: (s) => out.push(String(s)), err: () => {} }); return out[0]; },
    // touch() -> an unrelated writer settles the file under the lock.
    touch() { if (!process.env.CLAUDE_CODE_SESSION_ID) w.caller(); assert.strictEqual(w.fixer("o/unrelated#900"), "reserved", "fixture: the unrelated writer was refused"); },
  };
  return w;
};
module.exports.ISSUE = ISSUE;
