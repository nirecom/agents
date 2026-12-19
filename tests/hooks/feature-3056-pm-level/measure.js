"use strict";
// Measurement script of #3056 Step 7 (not a test): byte sizes of the PM-facing hook output on 6 paths
// (promote / demote / /pm-init / --from / session start / after compaction) x QCD-KPI block present / absent x PML1 / PML2.
// Second table: the title hook's PM state reads and median wall time per prompt in 3 scenes (PML1 steady, PML2 steady,
// a prompt whose level changed), on this branch and on main (a `git archive main` copy of hooks/ and bin/).
// Run: node tests/hooks/feature-3056-pm-level/measure.js — prints two Markdown tables; reproduces the PR body numbers.
// p3: the first table also drains the continuation sidecar (queued chunks, and the lines kept with the queue);
// a third table measures the S1 split delivery (part 0 + slot parts) on SessionStart startup / compact.
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isolate } = require("../../lib/harness");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-measure-"));
const savedCwd = process.cwd();
process.chdir(TMP);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts-top");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);

const B = require("./budget-world.js");
const F = require("./fixture.js");
const X = B.make(TMP);
const PM_BODY = B.sectionLines("PM session", "Session start");
const DELTA = B.sectionLines("PML2 delta", "Session start");

const rows = [];
const kept = (ctx, lines) => `${lines.filter((l) => ctx.includes(l)).length}/${lines.length}`;
// drainOf(root, sid) -> the chunks the p3 continuation sidecar holds for sid (consumed in order), or null before p3.
function drainOf(root, sid) {
  const f = path.join(root, "hooks", "lib", "pm-instructions", "continuation.js");
  if (!fs.existsSync(f)) return null;
  const out = [];
  for (let i = 0; i < 50; i++) { const c = require(f).consume(sid); if (c === null || c === undefined) break; out.push(String(c)); }
  return out;
}
function row(path_, qcd, level, ctx, chunks) {
  const block = B.pmBlock(ctx);
  const all = [ctx].concat(chunks || []).join("\n");
  rows.push([path_, qcd, level, B.bytes(ctx), block ? B.bytes(block) : "-", ctx.includes(B.POINTER) ? "yes" : "no",
    ctx.split("\n").some((l) => B.OVER_RE.test(l)) ? "yes" : "no", kept(ctx, PM_BODY), kept(ctx, DELTA),
    chunks ? chunks.length : "-", chunks ? Math.max(0, ...chunks.map(B.bytes)) : "-", chunks ? kept(all, PM_BODY) : "-", chunks ? kept(all, DELTA) : "-"]);
}

for (const [file, event, label] of [["session-start.js", "SessionStart", "session start"], ["post-compact.js", "PostCompact", "after compaction"]]) {
  for (const ledger of [B.bigLedgerSpec(), null]) {
    for (const level of ["pml1", "pml2"]) {
      const sc = X.scenario({ level, issues: 4, ledger, ui: 0, inbox: 0 });
      const r = X.hook(sc, file, event);
      row(label, ledger ? "yes (30 broken rows)" : "no (no-ledger line)", level, r.ctx, sc.w.within(() => drainOf(X.COPY, sc.sid)));
    }
  }
}

function writerRow(label, qcd, level, fn) {
  F.world(() => {
    const dir = path.join(TMP, `ledger-${rows.length}`);
    fs.mkdirSync(path.join(dir, "logs"), { recursive: true });
    if (qcd) fs.writeFileSync(path.join(dir, "logs", "qcd-kpi-ledger.jsonl"), B.ledgerRows(B.bigLedgerSpec()).map((x) => JSON.stringify(x)).join("\n") + "\n");
    const saved = process.env.AGENTS_STATE_DIR;
    process.env.AGENTS_STATE_DIR = dir;
    process.env.PM_INSTRUCTIONS_MD_PATH = B.W8.SSOT_MD;
    try {
      const r = fn();
      row(label, qcd ? "yes (30 broken rows)" : "no (no-ledger line)", level, typeof r.context === "string" ? r.context : "", r.sid ? drainOf(F.P.ROOT, r.sid) : null);
    } finally {
      if (saved === undefined) delete process.env.AGENTS_STATE_DIR; else process.env.AGENTS_STATE_DIR = saved;
      delete process.env.PM_INSTRUCTIONS_MD_PATH;
    }
  });
}
const inbox = () => [0, 1, 2].map((i) => ({ id: `nt-m-${i}`, kind: "lost", by_name: "PM-z", by_id: "pm-zzzzzzzzz", repos: [`o/q${i}`], all: null, at: F.T(i) }));
const issues = [9301, 9302, 9303, 9304];
// seeded(pml2, act) -> act's writer result for a fresh PM-a (4 issues, 3 inbox notices), with that PM's sid.
const seeded = (pml2, act) => { const a = F.seed("PM-a", pml2, { issues: issues.slice() }); F.patchPm(a.sid, { pml2_notices: inbox() }); return Object.assign({}, act(a.sid, "--repo x"), { sid: a.sid }); };
for (const qcd of [true, false]) {
  writerRow("promote", qcd, "pml1 -> pml2", () => seeded(undefined, F.promote));
  writerRow("promote", qcd, "pml2 -> pml2", () => seeded(F.rec({ "o/y": 1 }), F.promote));
  writerRow("demote", qcd, "pml2 -> pml1", () => seeded(F.rec({ "o/x": 1 }), F.demote));
  writerRow("demote", qcd, "pml2 -> pml2", () => seeded(F.rec({ "o/x": 1, "o/y": 2 }), F.demote));
  // detail S0: the two typed routes that give a session the PM role, /pm-init (always PML1) and --from (the origin's level).
  writerRow("/pm-init", qcd, "none -> pml1", () => { const sid = F.W.nextSid(); return Object.assign({}, F.run(sid, "pm-init", `PM-m${rows.length} #${9310 + rows.length} measure`), { sid }); });
  for (const [level, pml2] of [["pml1", undefined], ["pml2", F.rec({ "o/x": 1 })]]) {
    writerRow("--from", qcd, `${level} (inherited)`, () => {
      const old = seeded(pml2, () => ({})).sid;
      const sid = F.W.nextSid();
      return Object.assign({}, F.run(sid, "resume-session", `--from ${old}`), { sid });
    });
  }
}

const head = ["path", "QCD-KPI", "level", "hook output bytes", "PM block bytes", "pointer", "over marker", "PM body lines kept", "PML2 delta lines kept",
  "queued chunks", "max chunk bytes", "PM body lines kept (+queue)", "PML2 delta lines kept (+queue)"];
console.log(`| ${head.join(" | ")} |`);
console.log(`|${head.map(() => "---").join("|")}|`);
for (const r of rows) console.log(`| ${r.join(" | ")} |`);

// #3056 p3 S1 split delivery on SessionStart(startup|compact): part 0 bytes (the hook body), the slot parts the
// notice announces, and whether every PM body / PML2 delta line reaches the session over part 0 + slots + drain.
// Before S1 there is no slot entry: the parts columns print "-".
const srows = [];
for (const source of ["startup", "compact"]) {
  for (const ledger of [B.bigLedgerSpec(), null]) {
    for (const level of ["pml1", "pml2"]) {
      const sc = X.scenario({ level, issues: 8, ledger, ui: 0, inbox: 3 });
      const r = X.hook(sc, "session-start.js", "SessionStart", { source });
      const m = r.ctx.match(B.PARTS_NOTICE_RE);
      const n = m ? Number(m[1]) : 0;
      const parts = m ? X.slots(sc, "SessionStart", { source }, n) : null;
      const chunks = sc.w.within(() => drainOf(X.COPY, sc.sid)) || [];
      const all = [r.ctx].concat(parts || [], chunks).join("\n");
      srows.push([source, ledger ? "yes (30 broken rows)" : "no", level, B.bytes(r.ctx), parts ? parts.map(B.bytes).reduce((a, b) => a + b, 0) : "-",
        m ? n : "-", parts ? Math.max(0, ...parts.map(B.bytes)) : "-", kept(all, PM_BODY), kept(all, DELTA)]);
    }
  }
}
const shead = ["SessionStart source", "QCD-KPI", "level", "part 0 bytes", "parts total bytes", "parts", "max part bytes", "PM body lines reached", "PML2 delta lines reached"];
console.log("");
console.log(`| ${shead.join(" | ")} |`);
console.log(`|${shead.map(() => "---").join("|")}|`);
for (const r of srows) console.log(`| ${r.join(" | ")} |`);

// Title hook cost. A scan is one fs.readdirSync of a state root (as in feature-3056-pm-level-cost.js T10); a state
// read is one file opened for reading under WORKFLOW_STATE_DIR (state, control record). Each scene warms up once.
const N = 21;
const REPO = path.resolve(__dirname, "..", "..", "..");
const TITLE_REL = "hooks/user-prompt-submit-issue-title/title.js";
function mainTree() {
  const dir = path.join(TMP, "main-tree");
  fs.mkdirSync(dir);
  const a = cp.spawnSync("git", ["-C", REPO, "archive", "--format=tar", "main", "hooks", "bin"], { maxBuffer: 1 << 28, timeout: 60000 });
  if (a.status !== 0) return null;
  const x = cp.spawnSync("tar", ["-xf", "-"], { cwd: dir, input: a.stdout, timeout: 60000 });
  return x.status === 0 ? dir : null;
}
function counted(body) {
  const state = path.resolve(process.env.WORKFLOW_STATE_DIR);
  const roots = new Set(require(path.join(F.P.ROOT, "hooks", "workflow-state", "state-io", "state-root")).listStateRoots().map((r) => path.resolve(r)));
  const inState = (p) => typeof p === "string" && path.resolve(p).startsWith(state + path.sep);
  const saved = { rd: fs.readdirSync, rf: fs.readFileSync, op: fs.openSync };
  let scans = 0;
  let reads = 0;
  let inner = 0;
  fs.readdirSync = function (p, ...rest) { if (typeof p === "string" && roots.has(path.resolve(p))) scans++; return saved.rd.call(fs, p, ...rest); };
  fs.readFileSync = function (p, ...rest) {
    if (inState(p)) reads++;
    inner++;
    try { return saved.rf.call(fs, p, ...rest); } finally { inner--; }
  };
  fs.openSync = function (p, flags, ...rest) { if (!inner && inState(p) && (flags === undefined || flags === "r")) reads++; return saved.op.call(fs, p, flags, ...rest); };
  const t0 = process.hrtime.bigint();
  try { body(); } finally { Object.assign(fs, { readdirSync: saved.rd, readFileSync: saved.rf, openSync: saved.op }); }
  return { scans, reads, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
}
const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const span = (xs) => (Math.min(...xs) === Math.max(...xs) ? String(xs[0]) : `${median(xs)} (${Math.min(...xs)}-${Math.max(...xs)})`);
const TRANSCRIPT = path.join(TMP, "transcript.jsonl");
fs.writeFileSync(TRANSCRIPT, "");
function titleRows(tree, root) {
  const out = [];
  const scenes = [
    ["PML1 steady", undefined, null],
    ["PML2 steady", F.rec({ "o/x": 1 }), null],
    ["level changed (pml1 <-> pml2 each prompt)", undefined, (i) => (i % 2 ? undefined : F.rec({ "o/x": 1 }))],
  ];
  for (const [scene, pml2, flip] of scenes) {
    F.world(() => {
      const a = F.seed("PM-a", pml2);
      const st = F.P.raw(a.sid);
      st.session_start_context = Object.assign({}, st.session_start_context, { transcript_path: TRANSCRIPT });
      F.P.writeRaw(a.sid, st);
      const title = require(path.join(root, TITLE_REL));
      const prompt = () => title.run({ session_id: a.sid, hook_event_name: "UserPromptSubmit", prompt: "next", cwd: F.W.home, __origin: "https://github.com/o/r.git" },
        { fetchTitle: () => "Fixture title", now: () => Date.now() });
      prompt();
      const xs = [];
      for (let i = 0; i < N; i++) {
        if (flip) F.patchPm(a.sid, { pml2: flip(i) });
        xs.push(counted(prompt));
      }
      out.push([scene, tree, span(xs.map((x) => x.scans)), span(xs.map((x) => x.reads)), median(xs.map((x) => x.ms)).toFixed(3)]);
    });
  }
  return out;
}
const main = mainTree();
const trows = titleRows("branch", F.P.ROOT).concat(main ? titleRows("main", main) : []);
trows.sort((a, b) => (a[0] === b[0] ? 0 : a[0] < b[0] ? -1 : 1));
const thead = ["scene", "tree", "state root scans / prompt", "state file reads / prompt", `median ms (N=${N})`];
console.log("");
if (!main) console.log("(main baseline unavailable: git archive main or tar failed)");
console.log(`| ${thead.join(" | ")} |`);
console.log(`|${thead.map(() => "---").join("|")}|`);
for (const r of trows) console.log(`| ${r.join(" | ")} |`);
process.chdir(savedCwd);
try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); } catch (_) { /* Windows may hold it */ }
restore();
