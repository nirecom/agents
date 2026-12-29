"use strict";
// World of tests/hooks/feature-3326-session-title.js (#3326). No case markers.
// makeWorld(F, tmp) pins CLAUDE_CODE_ENTRYPOINT, CLAUDE_CODE_SESSION_ATTENDED and CLAUDE_CONFIG_DIR to a client that
// can rename (restore() undoes it) and returns session builders. Each session has its own transcript and sessions
// entry. One fixture clock feeds deps.now and every row timestamp, so a row is always later than the prompt before it.
// The origin is given as o/r through input.__origin: a none name is "r sid-xxxxxxxx".
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { gitInit } = require("../../lib/harness");
const PS = require("../../lib/pm-state-fixture");
const R = require("./rows");

const ORIGIN = "https://github.com/o/r.git";
const PINS = ["CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ATTENDED", "CLAUDE_CONFIG_DIR"];
const CAPABLE = { CLAUDE_CODE_ENTRYPOINT: "claude-vscode", CLAUDE_CODE_SESSION_ATTENDED: "1" };
const SHARED = "issue-title.json";
const OWN = "issue-title-own.json";

const setEnv = (k, v) => { if (v === undefined || v === null) delete process.env[k]; else process.env[k] = v; };

// withEnv(vars, fn) -> fn() with vars set (null unsets), the earlier values put back after.
function withEnv(vars, fn) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) setEnv(k, v);
  try { return fn(); } finally { for (const [k, v] of Object.entries(saved)) setEnv(k, v); }
}

// noteOf(r) -> "none" | "same" (it carries the emitted name as a JSON string) | "summary".
function noteOf(r) {
  const c = (r && r.context) || "";
  if (!c.includes("renameSession")) return "none";
  return typeof r.title === "string" && c.includes(JSON.stringify(r.title)) ? "same" : "summary";
}

const wait = () => PS.load("hooks/lib/session-wait/write.js");
const WAIT_REF = { repo: "o/r", number: 7600 };

function makeWorld(F, tmp) {
  const saved = Object.fromEntries(PINS.map((k) => [k, process.env[k]]));
  const config = path.join(tmp, "claude-config");
  fs.mkdirSync(path.join(config, "sessions"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "own-transcripts"));
  for (const [k, v] of Object.entries(CAPABLE)) setEnv(k, v);
  process.env.CLAUDE_CONFIG_DIR = config;
  const at = "2026-10-01T00:00:00.000Z";
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, "pm-id-migration.json"), JSON.stringify({ version: 1, local_done_at: at, notes_done_at: at, done_at: at }));

  let clock = F.T0;
  const tick = () => (clock += 1000);
  let entries = 0;
  const entry = (sid, fields, dir = config) => fs.writeFileSync(path.join(dir, "sessions", `${++entries}.json`),
    JSON.stringify(Object.assign({ pid: 4000 + entries, sessionId: sid, name: "x", updatedAt: 1000, entrypoint: "claude-vscode" }, fields)));

  const control = (sid, file) => path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.control`, file);
  const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (_) { return null; } };
  const putJson = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o)); };
  const putShared = (sid, o) => putJson(control(sid, SHARED), Object.assign({ v: 1, last_emitted: null, titles: {}, failures: {} }, o));
  const putOwn = (sid, o) => putJson(control(sid, OWN), Object.assign({ v: 1, last_emitted: null, copied: null, retired_done: false }, o));

  // session(o) -> a none session. o: pm (a pm value), status (of workflow_init), file (false: the transcript does not
  // exist yet), entry (false: no sessions entry, or its fields).
  function session(o = {}) {
    const sid = crypto.randomUUID();
    const tp = path.join(tmp, "own-transcripts", `${sid}.jsonl`);
    if (o.file !== false) fs.writeFileSync(tp, "");
    F.seed(sid, { transcript: tp, status: o.status });
    const patchState = (fn) => { const p = F.WS.getStatePath(sid); const st = readJson(p); fn(st); fs.writeFileSync(p, JSON.stringify(st)); };
    if (o.pm) patchState((st) => { st.pm = o.pm; });
    if (o.entry !== false) entry(sid, o.entry);
    const sfx = ` sid-${sid.slice(0, 8)}`;
    const append = (rows) => fs.appendFileSync(tp, R.text(rows));
    const s = {
      sid, tp, sfx, patchState, append,
      none: `r${sfx}`,
      name: (n, title) => `#${n} ${title || `Title${n}`}${sfx}`,
      pm: () => (readJson(F.WS.getStatePath(sid)) || {}).pm,
      patchPm: (fields) => patchState((st) => Object.assign(st.pm, fields)),
      own: () => readJson(control(sid, OWN)) || {},
      shared: () => readJson(control(sid, SHARED)) || {},
      title: (name) => append([R.titleRow(sid, name)]),
      rename: (name, r) => append(R.renameRows(sid, name, Object.assign({ at: tick() }, r))),
      typed: (name) => append(R.typedRenameRows(sid, name, tick())),
      // ask(prompt, a) -> respond()'s {title, context, …}. a: input (extra hook fields), titles (deps.fetchTitle map).
      ask(prompt = "hello", a = {}) {
        const input = Object.assign(F.input(sid, prompt), { transcript_path: tp, __origin: ORIGIN }, a.input);
        return require(F.ENTRY).respond(input, F.deps(a.titles, tick()));
      },
      // shown(prompt, a) -> ask, with the emitted name written back as the title row Claude Code writes.
      shown(prompt, a) { const r = s.ask(prompt, a); if (typeof r.title === "string") s.title(r.title); return r; },
      wait: () => { const r = wait().setWait(sid, [WAIT_REF], "pm-cli"); assert.ok(r && r.ok !== false, `setWait refused: ${JSON.stringify(r)}`); },
      unwait: () => { const r = wait().clearWait(sid, "pm-cli"); assert.ok(r && r.ok !== false, `clearWait refused: ${JSON.stringify(r)}`); },
    };
    return s;
  }
  // named(o) -> a none session that already shows the hook's none name.
  function named(o) {
    const s = session(o);
    assert.strictEqual(s.shown("hello").title, s.none, "fixture: the first prompt gave no none name");
    return s;
  }
  // summed(name, o) -> named, then renamed by the LLM to `<name> sid-…` with isAskedFor false.
  function summed(body = "Fix login", o) {
    const s = named(o);
    s.summary = body + s.sfx;
    s.rename(s.summary);
    return s;
  }
  let pms = 0;
  const B32 = "abcdefghijklmnopqrstuvwxyz234567";
  const pmValue = (o = {}) => {
    const n = ++pms;
    return Object.assign(PS.pm({ id: `pm-wtaaaaaa${B32[n >> 5]}${B32[n & 31]}`, name: o.name || `PM-t${n}`, issues: o.issues || [5101], objective: "theme" }), o.fields);
  };
  const pmSession = (o) => session({ pm: pmValue(o) });

  // failing(file, fn) -> fn() while every publish of <sid>.control/<file> fails; the file on disk stays readable.
  function failing(file, fn) {
    const real = fs.renameSync;
    let hits = 0;
    fs.renameSync = (a, b) => {
      if (path.basename(String(b)) !== file) return real(a, b);
      hits += 1;
      throw Object.assign(new Error("injected write failure"), { code: "EACCES" });
    };
    try { return { r: fn(), hits: () => hits }; } finally { fs.renameSync = real; }
  }
  // noOrigin() -> hook fields of a prompt whose origin read failed: the cwd is a checkout, since outside git a failed
  // read means "no origin".
  let checkout = null;
  const noOrigin = () => {
    if (!checkout) { checkout = path.join(tmp, "checkout-3326"); gitInit(checkout); }
    return { cwd: checkout, __origin: null, __originFailed: true };
  };
  const restore = () => { for (const [k, v] of Object.entries(saved)) setEnv(k, v); };
  return { F, tmp, config, session, named, summed, pmValue, pmSession, entry, putShared, putOwn, failing, noOrigin, restore, tick, wrapped: F.wrapped };
}

const oneLine = (v) => typeof v === "string" && !/[\u0000-\u001f\u007f]/.test(v); // eslint-disable-line no-control-regex

module.exports = { makeWorld, withEnv, noteOf, oneLine, SHARED, OWN, ORIGIN, PS, R };
