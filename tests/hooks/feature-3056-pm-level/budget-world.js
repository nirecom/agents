"use strict";
// Fixture of tests/hooks/feature-3056-pm-level-output-budget.js (#3056 T2-T5). No case markers.
// Builds on the #3019 world (fixture repo with origin github.com/o/r, fake gh first on PATH, pinned state per world).
// hooks/ and bin/ are copied into a temp checkout, because user-instructions.md sits at the checkout root and no env
// var replaces it; the hooks run from that copy with the real SSOT md through PM_INSTRUCTIONS_MD_PATH.
// The QCD-KPI ledger sits under AGENTS_STATE_DIR/logs (hooks/lib/jsonl-rotating-log.js resolveLogDir).
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { contextOf } = require("../../lib/hook-context");
const W8 = require("../feature-3019-pm-instructions/world");
const { ON, expectHere } = require("../feature-3228-qcd-kpi/expected-seed");

const { P, MD_ENV, SSOT_MD } = W8;
const LIMIT = 8192;
const POINTER = "Run `node \"$AGENTS_MAIN_ROOT/bin/pm-instructions\" --timing session-start` now and read and follow the full duties it prints; the PM block above was cut to fit the hook output budget.";
// The last line of a cut PM block whose cut lines were queued (#3056 p3); POINTER only when the queue write fails.
const TEASER = "PM duties continue in the next hook output.";
const CONT_FILE = "pm-duties-continuation.json";
// #3056 p3 S1: the head line of slot part k, and part 0's notice of the parts this event's slots print.
const PART_HEAD_RE = /^\[PM duties part (\d+)\/(\d+) set=([0-9a-f]{12})\]/;
const PARTS_NOTICE_RE = /parts 1\.\.(\d+) \(set=([0-9a-f]{12})\)/;
const OVER_RE =/^\[hook-output over budget: (\d+) bytes > 8192; PM block cut to its minimal form\] Run `node "\$AGENTS_MAIN_ROOT\/bin\/pm-instructions" --timing session-start` now and read and follow the full duties it prints\.$/;
const T = (n) => new Date(Date.UTC(2026, 10, 1) + n * 1000).toISOString();
const bytes = (s) => Buffer.byteLength(String(s), "utf8");
const H = (level) => `[pm-instructions role=pm level=${level} timing=session-start]`;

// sectionLines(h2, h3) -> the non-blank body lines of one section of the real SSOT md, as sections.js loadSections
// reads them (#3328 S6: from whichever file the contract places the section in).
function sectionLines(h2, h3) {
  const saved = process.env[MD_ENV];
  process.env[MD_ENV] = SSOT_MD;
  let loaded;
  try { loaded = require(path.join(W8.ROOT, "hooks", "lib", "pm-instructions", "sections.js")).loadSections(); } finally {
    if (saved === undefined) delete process.env[MD_ENV]; else process.env[MD_ENV] = saved;
  }
  const hit = [...loaded.values()].find((s) => s.entry.h2 === h2 && s.entry.h3 === h3);
  if (!hit) throw new Error(`the section contract has no ## ${h2} / ### ${h3}`);
  return hit.body.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.trimEnd());
}

// ledgerRows(spec) -> QCD-KPI rows measured now: spec is [[id, kind, priority, over?], ...]. kind "HARD"|"SOFT" break
// that line; "REF" (#3228 p3-10) breaks a reference HARD line and the SOFT line; "OK" breaks none; "EMPTY" is a row with
// nothing to measure; "UNMEASURED" a failed measurement; "PROMOTED" (#3328 S5) a WARN broken since 10 days ago, shown
// as HARD. over (an object) replaces fields of the row.
const NOT_JUDGED = () => ({ breached: false, terms: [], reference: false });
function ledgerRows(spec) {
  const now = new Date().toISOString();
  return spec.map(([id, kind, priority, over]) => {
    const row = {
      kpi_id: id, priority, status: "measured", cadence: "daily", measured_at: now, value: 42, unit: "ms", baseline: 10,
      owner_pm: "pm-ownerkpi01",
      hard: { breached: kind === "HARD" || kind === "REF", terms: ["value>40", "trend-up-3d"] },
      soft: { breached: kind !== "OK", terms: ["value>20"] },
    };
    if (kind === "REF") row.hard.reference = true;
    if (kind === "OK") row.hard.breached = false;
    if (kind === "PROMOTED") {
      delete row.soft;
      Object.assign(row, { hard: { breached: false, terms: [] }, warn: { breached: true, terms: ["value>20"], reference: false, since: new Date(Date.now() - 10 * 86400000).toISOString(), promoted: true } });
    }
    if (kind === "EMPTY" || kind === "UNMEASURED") Object.assign(row, { status: kind === "EMPTY" ? "empty" : "unmeasured", value: null, reason: kind === "EMPTY" ? "no-data" : "gh-failed", hard: NOT_JUDGED(), soft: NOT_JUDGED() });
    return Object.assign(row, over || {});
  });
}
// ledger1208Spec() -> the ledger shape of 2026-12-08 after p3 (#3228 p3-10): Q4 a reference HARD line plus a broken
// SOFT line, Q6 empty, every other v1 KPI measured and within its lines.
function ledger1208Spec() {
  const w = (unit) => ({ unit, cadence: "weekly" });
  return [
    ["Q1", "OK", 1, { unit: "count" }], ["Q2", "OK", 2, { unit: "files" }], ["Q3", "OK", 3, w("%")],
    ["Q4", "REF", 4, { unit: "count", value: 21, baseline: 20, owner_pm: "pm-ownerp3001" }], ["Q5", "OK", 5, w("%")],
    ["Q6", "EMPTY", 6, w("h")], ["Q7", "OK", 7, w("count")], ["D1", "OK", 8, w("h")], ["C1", "OK", 9, w("%")], ["C2", "OK", 10, w("count")],
  ];
}
// bigLedgerSpec() -> 30 broken rows (6 HARD first by priority, then 24 SOFT): far over the 2048-byte block.
function bigLedgerSpec() {
  const out = [];
  for (let i = 0; i < 6; i++) out.push([`kpi-hard-${String(i).padStart(2, "0")}`, "HARD", i]);
  for (let i = 0; i < 24; i++) out.push([`kpi-soft-${String(i).padStart(2, "0")}`, "SOFT", 10 + i]);
  return out;
}

// promotedSpec() -> 4 promoted WARN rows with the widest numbers (#3328 S11, as the S0 spike test's MAX_ROWS).
const PROMOTED_IDS = ["D-TTR", "D-CLT", "C-UWT", "C-RTT"];
function promotedSpec() {
  return PROMOTED_IDS.map((id, i) => [id, "PROMOTED", i + 1, { unit: "h", value: 99999.9, baseline: 99999.9, owner_pm: "pm-longowner0001" }]);
}
// maxSpike() -> a fresh spike result with every daily series out of its limits at the widest numbers, so the
// `spike:` line is as long as it gets (#3328 S11, as the S0 spike test's MAX_SPIKE).
function maxSpike() {
  const labels = [["D-OIS", "in"], ["D-OIS", "out"], ["Q-XFD", "in"], ["Q-XFD", "out"], ["Q-CFR", null], ["Q-ROP", null], ["Q-ORC", null],
    ["D-TTR", null], ["D-CLT", null], ["C-TCR", null], ["C-UWT", null], ["C-RTT", null], ["C-RTR", null], ["C-RCT", null]];
  const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const spikes = labels.map(([kpi, sub], i) => ({ kpi, sub, day, value: 123456.789 + i, ucl: 99999.99, lcl: -99999.99, direction: i % 2 ? "down" : "up", worse: i % 3 !== 0 }));
  return { computed_at: new Date().toISOString(), day, spikes, data_short: 9999 };
}

// notices(n) -> n `lost` PML2 notices (each one inbox line of about 200 bytes).
function notices(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push({ id: `nt-3056-${String(i).padStart(4, "0")}`, kind: "lost", by_name: "PM-other", by_id: "pm-otheraaaaa", repos: [`o/r${i}`], all: null, at: T(i) });
  return out;
}

// seedSessions(w, claudeConfigDir, pmSid, k) — the Claude Code sessions entries the #3228 census reads: the PM's own session and
// k workflow sessions (seeded with a completed workflow_init), every pid the live test process. k=10 is the widest
// header the budget must hold (two-digit workflow count).
function seedSessions(w, claudeConfigDir, pmSid, k) {
  const dir = path.join(claudeConfigDir, "sessions");
  fs.mkdirSync(dir, { recursive: true });
  const put = (sessionId, i) => fs.writeFileSync(path.join(dir, `${i}.json`), JSON.stringify({ sessionId, name: `s-${i}`, updatedAt: Date.now(), pid: process.pid }));
  put(pmSid, 0);
  for (let i = 1; i <= k; i++) { const sid = P.uuid(0x30563000 + i); w.plain(sid); put(sid, i); }
}
// seedReservations(home, pmSid, k) — k valid, unclaimed qcd-fixer records in the host-wide reservations file under the
// scenario's own home (#3228 decision 1); k=10 gives the widest ` reserved=<R>` suffix (two digits).
function seedReservations(home, pmSid, k) {
  const dir = path.join(home, ".agents", "session-reservations");
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const reservations = Array.from({ length: k }, (_, i) => ({ id: `${process.pid}.r${i}`, purpose: "qcd-fixer", issue: `o/r#${9000 + i}`, holder_session: pmSid, reserved_at: new Date(now).toISOString(), expires_at: new Date(now + 12 * 3600 * 1000).toISOString(), claimed_by: null }));
  fs.writeFileSync(path.join(dir, "reservations.json"), JSON.stringify({ version: 1, reservations }));
}

function make(TMP) {
  const S = W8.makeShared(TMP);
  expectHere(S.home);
  // The census reads MAX_SESSIONS_PER_HOST from the world's AGENTS_MAIN_ROOT (S.cfg)/.env only, never the hook env.
  fs.writeFileSync(path.join(S.cfg, ".env"), "MAX_SESSIONS_PER_HOST=7\n");
  const COPY = path.join(TMP, "agents");
  for (const d of ["hooks", "bin"]) fs.cpSync(path.join(W8.ROOT, d), path.join(COPY, d), { recursive: true, filter: (src) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(src) });
  const UI_FILE = path.join(COPY, "user-instructions.md");
  let n = 0;
  // shortStateDir(k) -> a short, TEMP-length-independent state dir: <drive root or /tmp>/pb<rand>/<k>. Falls back to the
  // world's own dir when that root is not writable. cleanup() removes every one made.
  const shortDirs = [];
  function shortStateDir(k) {
    const base = process.platform === "win32" ? path.parse(os.tmpdir()).root : "/tmp";
    try {
      if (!shortDirs.length) shortDirs.push(fs.mkdtempSync(path.join(base, "pb")));
      const d = path.join(shortDirs[0], String(k));
      fs.mkdirSync(d, { recursive: true });
      return d;
    } catch (_) { return null; }
  }
  const cleanup = () => { for (const d of shortDirs) fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); };

  // scenario({level, issues, ledger, ui, uiKind, inbox, planLang}) -> {w, sid, name, id, env, stateDir}: one PM in a
  // world of its own. level "pml2" gives an all=yes mark excluding o/q and o/x; ledger null = no ledger; ui = byte count
  // of the file (0 = no file), uiKind its text (setUi); inbox = the number of lost notices waiting in the PM state;
  // planLang = the PLAN_LANG env value (unset when absent); sessions = k live workflow sessions for the census
  // (seedSessions; 0 = the PM's own entry only, as on a real PM host — an empty dir reads as unavailable too; absent =
  // no sessions dir, so a PML2 header says unknown); reservations = k unclaimed fixer records
  // (seedReservations) in a scenario-own copy of the world's tmp HOME / USERPROFILE, never the developer's real home.
  function scenario(o) {
    n += 1;
    const w = W8.makeWorld(S, `budget-${n}`);
    // The hook output embeds `State file: <state dir>/<sid>.json`; a state dir under os.tmpdir() would make the body-line
    // margin depend on the length of TEMP (run-all.sh nests it deeper). Pin it to a short root-level path instead.
    w.state = shortStateDir(n) || w.state;
    const stateDir = path.join(TMP, `agents-state-${n}`);
    fs.mkdirSync(path.join(stateDir, "logs"), { recursive: true });
    if (o.ledger) fs.writeFileSync(path.join(stateDir, "logs", "qcd-kpi-ledger.jsonl"), ledgerRows(o.ledger).map((r) => JSON.stringify(r)).join("\n") + "\n");
    // o.spike: the spike result to write; absent, a fresh one with no spikes (the older budgets predate #3328 S11).
    fs.writeFileSync(path.join(stateDir, "logs", "qcd-kpi-spike.json"), JSON.stringify(o.spike || { computed_at: new Date().toISOString(), day: null, spikes: [], data_short: 0 }));
    const sid = P.uuid(0x30562000 + n);
    const id = `pm-budget${String(n).padStart(4, "0")}`;
    const name = `PM-budget-${n}`;
    const issues = [];
    for (let i = 0; i < (o.issues || 4); i++) issues.push(7300 + n * 10 + i);
    const value = Object.assign(P.pm({ id, name, issues }), o.level === "pml2" ? { pml2: { repos: [], all: { at: T(9), excluded: ["o/q", "o/x"] } } } : {});
    const seedState = () => w.pm(sid, Object.assign({}, value, o.inbox ? { pml2_notices: notices(o.inbox) } : {}));
    seedState();
    const claudeConfigDir = path.join(TMP, `claude-config-${n}`);
    if (o.sessions !== undefined) seedSessions(w, claudeConfigDir, sid, o.sessions);
    const env = { ...ON, [MD_ENV]: SSOT_MD, AGENTS_STATE_DIR: stateDir, CONV_LANG: "english", PLAN_LANG: o.planLang || null, CLAUDE_CONFIG_DIR: claudeConfigDir, MAX_SESSIONS_PER_HOST: null };
    // The world already pins HOME / USERPROFILE to its shared tmp home; a scenario with reservations gets a copy of it
    // of its own, so its records never reach another scenario's census.
    if (o.reservations) {
      const home = path.join(TMP, `home-${n}`);
      fs.cpSync(S.home, home, { recursive: true });
      seedReservations(home, sid, o.reservations);
      Object.assign(env, { HOME: home, USERPROFILE: home });
    }
    return { w, sid, id, name, env, stateDir, seedState, ui: o.ui || 0, uiKind: o.uiKind || "ascii" };
  }

  // setUi(bytesWanted, kind) — user-instructions.md of about that many bytes (0 removes it): kind "ascii" (default)
  // repeats an ASCII line; kind "ja" repeats the 3-byte character U+3042, bytesWanted / 3 of them, one line.
  function setUi(k, kind) {
    fs.rmSync(UI_FILE, { force: true });
    if (!k) return;
    if (kind === "ja") { fs.writeFileSync(UI_FILE, String.fromCodePoint(0x3042).repeat(Math.ceil(k / 3)) + "\n"); return; }
    const line = "UI-3056 keep the reply short and lead with the user-visible impact.\n";
    fs.writeFileSync(UI_FILE, line.repeat(Math.ceil(k / line.length)).slice(0, k));
  }

  // inputOf(sc, event, over) -> the hook input of the scenario's session (SessionStart source "resume" unless over sets it).
  const inputOf = (sc, event, over) => JSON.stringify(Object.assign({ session_id: sc.sid, hook_event_name: event, source: event === "SessionStart" ? "resume" : undefined, cwd: S.repo, transcript_path: path.join(S.transcripts, `${sc.sid}.jsonl`) }, over || {}));
  // spawn(sc, file, args, input) -> {code, err, ctx, lines} of one copied hook process.
  function spawn(sc, file, args, input) {
    const r = cp.spawnSync(process.execPath, [path.join(COPY, "hooks", file), ...args], { cwd: S.repo, env: sc.w.env(sc.env), input, encoding: "utf8", timeout: 90000 });
    const ctx = contextOf(file, JSON.parse(input).hook_event_name, r.stdout);
    return { code: r.status, err: `${r.stderr || ""}${r.error ? String(r.error) : ""}`, ctx, lines: ctx.split("\n") };
  }
  // hook(sc, file, event, over?) -> {code, err, ctx, lines}: the copied hook run once for the scenario's PM session; the
  // PM state (and its inbox) is reseeded first, since the inbox drains what it shows. over overrides input keys (source).
  function hook(sc, file, event, over) {
    sc.seedState();
    setUi(sc.ui, sc.uiKind);
    return spawn(sc, file, [], inputOf(sc, event, over));
  }
  // slots(sc, event, over, n) -> the additionalContext of the copied hooks/pm-duties-slot.js 1..n on the same input as
  // hook(); null before S1 (no slot entry in the copy). No reseed: the slots run on the state the body left.
  function slots(sc, event, over, n) {
    if (!fs.existsSync(path.join(COPY, "hooks", "pm-duties-slot.js"))) return null;
    return Array.from({ length: n }, (_, i) => spawn(sc, "pm-duties-slot.js", [String(i + 1)], inputOf(sc, event, over)).ctx);
  }
  // contPath(sc) -> the scenario session's continuation sidecar; queueOf(sc) -> its parsed record or null.
  const contPath = (sc) => sc.w.within(() => path.join(require(path.join(W8.ROOT, "hooks", "workflow-state", "state-io", "control-dir")).getSessionControlDir(sc.sid), CONT_FILE));
  const queueOf = (sc) => { const p = contPath(sc); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null; };
  // hookLocked(sc, file, event) -> hook() with the continuation lock held by a fresh owner, so the arm fails; also
  // {before, after}: the queue around the run (a held lock must leave it as it was).
  function hookLocked(sc, file, event) {
    const lock = `${contPath(sc)}.lock`;
    fs.mkdirSync(lock, { recursive: true });
    fs.writeFileSync(path.join(lock, "owner"), "fixture-holder");
    const before = queueOf(sc);
    try { return Object.assign(hook(sc, file, event), { before, after: queueOf(sc) }); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
  }
  return { S, COPY, UI_FILE, scenario, setUi, hook, slots, cleanup, queueOf, hookLocked };
}

// pmBlock(ctx) -> the PM block: from its header line up to the next block header ([user-instructions]) or the end.
function pmBlock(ctx) {
  const i = ctx.indexOf("[pm-instructions ");
  if (i < 0) return "";
  const rest = ctx.slice(i);
  const j = rest.indexOf("\n[user-instructions]");
  return j < 0 ? rest : rest.slice(0, j);
}
const brief = (r) => `code=${r.code} bytes=${bytes(r.ctx)} err=${String(r.err).slice(0, 200)} head=${JSON.stringify(r.ctx.slice(0, 300))}`;

module.exports = { W8, P, LIMIT, POINTER, TEASER, PART_HEAD_RE, PARTS_NOTICE_RE, OVER_RE, T, H, bytes, sectionLines, ledgerRows, bigLedgerSpec, ledger1208Spec, PROMOTED_IDS, promotedSpec, maxSpike, notices, make, pmBlock, brief };
