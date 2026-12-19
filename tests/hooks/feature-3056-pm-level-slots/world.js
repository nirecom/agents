"use strict";
// Fixture of tests/hooks/feature-3056-pm-level-slots.js (#3056 p3 S1). No case markers.
// Loading it isolates the process. One #3019 world (fixture repo, fake gh, pinned state/plans pair) runs every hook from
// the real checkout; the QCD-KPI ledger (30 broken rows: 6 HARD, 24 SOFT) sits under a temp AGENTS_STATE_DIR.
const { isolate } = require("../../lib/harness");
const { contextOf } = require("../../lib/hook-context");
const { after } = require("node:test");
const cp = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pml-slots-"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts-top");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const B = require("../feature-3056-pm-level/budget-world");
const { W8, P } = B;
const ROOT = W8.ROOT;
const S = W8.makeShared(TMP);
const w = W8.makeWorld(S, "slots");
// The title hook (run for the part 0 side of a UPS) reads AGENTS_MAIN_ROOT/.env: an unregistered tracker keeps gh out.
fs.writeFileSync(path.join(S.cfg, ".env"), "FORGE_TRACKER=none\n");
const AGENTS_STATE = path.join(TMP, "agents-state");
fs.mkdirSync(path.join(AGENTS_STATE, "logs"), { recursive: true });
fs.writeFileSync(path.join(AGENTS_STATE, "logs", "qcd-kpi-ledger.jsonl"), B.ledgerRows(B.bigLedgerSpec()).map((r) => JSON.stringify(r)).join("\n") + "\n");
const ENV = { AGENTS_STATE_DIR: AGENTS_STATE, CONV_LANG: "english", [W8.MD_ENV]: W8.SSOT_MD, PLAN_LANG: null, QCD_MAX_SESSIONS: null };
const SLOT = path.join(ROOT, "hooks", "pm-duties-slot.js");
const LIMIT = 8192;
// The head line of a part (S1-1) and the parts notice of part 0 (S1-2); the wording is the plan's, the regexes assumed.
const PART_HEAD_RE = /^\[PM duties part (\d+)\/(\d+) set=([0-9a-f]{12})\]/;
const PARTS_NOTICE_RE = /parts 1\.\.(\d+) \(set=([0-9a-f]{12})\)/;
const bytes = (s) => Buffer.byteLength(String(s), "utf8");

// mod(rel) -> the module, or a throw that names it (red before the implementation exists).
function mod(rel) {
  try { return require(path.join(ROOT, rel)); } catch (e) { throw new Error(`${rel} could not be loaded (not implemented yet?): ${e.message}`); }
}
const DL = () => mod("hooks/lib/pm-instructions/delivery.js");
// withEnv(fn) -> fn() with the world's pins, the ledger dir and the SSOT md path in process.env.
function withEnv(fn) {
  return w.within(() => {
    const keys = ["AGENTS_STATE_DIR", W8.MD_ENV];
    const saved = keys.map((k) => process.env[k]);
    process.env.AGENTS_STATE_DIR = AGENTS_STATE;
    process.env[W8.MD_ENV] = W8.SSOT_MD;
    try { return fn(); } finally { keys.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; }); }
  });
}
// partsNow(timing) -> partsOf({timing, now}) computed in this process, from the same md and ledger the hooks read.
const partsNow = (timing) => withEnv(() => DL().partsOf({ timing, now: new Date() }));
const setOf = (parts) => crypto.createHash("sha256").update(parts.map((p) => p.digest).join("")).digest("hex").slice(0, 12);

// eventOf(input) -> the event name of a hook input; "" for the malformed stdin some cases send on purpose.
function eventOf(input) {
  try { return (typeof input === "string" ? JSON.parse(input) : input).hook_event_name || ""; } catch (_) { return ""; }
}
// run(file, args, input, extra) -> {code, out, err, ctx}: one real hook process from the checkout.
function run(file, args, input, extra) {
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", file), ...args], { cwd: S.repo, env: w.env(Object.assign({}, ENV, extra)), input: typeof input === "string" ? input : JSON.stringify(input), encoding: "utf8", timeout: 60000 });
  return { code: r.status, out: String(r.stdout || ""), err: `${r.stderr || ""}${r.error ? String(r.error) : ""}`, ctx: contextOf(file, eventOf(input), r.stdout) };
}
// slot(k, input) -> run the slot entry with argument k; throws while the entry does not exist (red: not implemented).
function slot(k, input, extra) {
  if (!fs.existsSync(SLOT)) throw new Error("hooks/pm-duties-slot.js does not exist (not implemented yet)");
  return run("pm-duties-slot.js", [String(k)], input, extra);
}
const tpath = (sid) => path.join(S.transcripts, `${sid}.jsonl`);
// ev(sid, event, over) -> the hook input of one event for sid; SessionStart defaults to source "resume".
function ev(sid, event, over) {
  if (!fs.existsSync(tpath(sid))) fs.writeFileSync(tpath(sid), "x".repeat(5000));
  return Object.assign({ session_id: sid, hook_event_name: event, source: event === "SessionStart" ? "resume" : undefined, cwd: S.repo, transcript_path: tpath(sid) }, over);
}
const ups = (sid, prompt) => ev(sid, "UserPromptSubmit", { prompt });

let seq = 0;
// pmSid(o) -> a fresh sid holding an active PM (o.archived: archived_at set; o.level "pml2": an all=yes mark;
// o.successor: successor_session_id set, the old generation of a hand-over).
function pmSid(o = {}) {
  const sid = P.uuid(0x30563100 + ++seq);
  const v = P.pm({ id: `pm-slot${String(seq).padStart(5, "0")}`, name: `PM-slot${seq}`, issues: [7600 + seq], archived_at: o.archived ? B.T(5) : null });
  if (o.level === "pml2") v.pml2 = { repos: [], all: { at: B.T(9), excluded: [] } };
  if (o.successor) v.successor_session_id = o.successor;
  w.pm(sid, v);
  return sid;
}
// plainSid() -> a fresh sid of a workflow session (no pm key); bareSid() -> a sid with no state at all.
function plainSid() { const sid = P.uuid(0x30563100 + ++seq); w.plain(sid); return sid; }
const bareSid = () => P.uuid(0x30563100 + ++seq);
const markPath = (sid, k) => path.join(w.state, `${sid}.control`, `pm-duties-delivered-${k}.json`);
const contPath = (sid) => path.join(w.state, `${sid}.control`, "pm-duties-continuation.json");
const queueOf = (sid) => (fs.existsSync(contPath(sid)) ? JSON.parse(fs.readFileSync(contPath(sid), "utf8")) : null);

// slotCount(event) -> {ks, timeouts}: the k arguments of every pm-duties-slot.js command registered under event in the
// checkout's settings.json, in order, with their timeouts.
function slotCount(event) {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
  const out = { ks: [], timeouts: [] };
  for (const g of (cfg.hooks && cfg.hooks[event]) || []) {
    for (const h of g.hooks || []) {
      const m = /pm-duties-slot\.js["']?\s+(\S+)/.exec(String(h.command || ""));
      if (m) { out.ks.push(m[1]); out.timeouts.push(h.timeout); }
    }
  }
  return out;
}
const N = () => { const ks = slotCount("SessionStart").ks; if (!ks.length) throw new Error("settings.json registers no pm-duties-slot.js under SessionStart (not implemented yet)"); return ks.length; };
// allSlots(input) -> the results of slots 1..N for one event, in k order.
const allSlots = (input) => Array.from({ length: N() }, (_, i) => slot(i + 1, input));
const headOf = (ctx) => String(ctx).split("\n")[0].match(PART_HEAD_RE);
const brief = (r) => `code=${r.code} bytes=${bytes(r.ctx)} err=${String(r.err).slice(0, 300)} head=${JSON.stringify(String(r.ctx).slice(0, 200))}`;

module.exports = {
  TMP, B, W8, P, ROOT, S, w, ENV, SLOT, LIMIT, PART_HEAD_RE, PARTS_NOTICE_RE, bytes, mod, DL, withEnv, partsNow, setOf, run, slot,
  ev, ups, pmSid, plainSid, bareSid, markPath, contPath, queueOf, slotCount, N, allSlots, headOf, brief, tpath,
};
