"use strict";
// Tests: hooks/lib/pm-instructions/continuation.js, hooks/lib/pm-instructions/delivery.js, hooks/lib/periodic-reinject.js, hooks/session-start.js
// Tags: TL2, scope:issue-specific, issue-3056, pm-level, pm-duties-delivery, continuation-sidecar, concurrency, utf8, fail-closed, sidecar, issue-3331, omitted-line
// #3056 p3 Step 2: the duties rest waits in <sid>.control/pm-duties-continuation.json; enqueue / consume run under withStateLock.
// Assumed contract (detail plan step 1-2; open names fixed here): continuation.enqueue(sid, chunks, {mode}) -> {ok:true} |
// {ok:false, reason}; consume(sid) -> the first chunk | null; delivery.enqueue splits to CHUNK_MAX_BYTES (< 8192) on bounds.
// TL3 gap (what this test does NOT catch):
// - two real Claude Code hook processes racing on one session (two node children stand in for them).
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pml-cont-"));
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const ROOT = path.resolve(__dirname, "..", "..");
const FILE = "pm-duties-continuation.json";
const LIMIT = 8192;
// mod(rel) -> the module, or a throw that names the missing module (red before the implementation exists).
function mod(rel) {
  try { return require(path.join(ROOT, rel)); } catch (e) { throw new Error(`${rel} could not be loaded (not implemented yet?): ${e.message}`, { cause: e }); }
}
const CT = () => mod("hooks/lib/pm-instructions/continuation.js");
const DL = () => mod("hooks/lib/pm-instructions/delivery.js");
const ctl = (sid) => require(path.join(ROOT, "hooks", "workflow-state", "state-io", "control-dir")).getSessionControlDir(sid);
const contPath = (sid) => path.join(ctl(sid), FILE);
const bytes = (s) => Buffer.byteLength(String(s), "utf8");
let seq = 0;
const newSid = () => `3056c0de-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
// drain(sid) -> every chunk consume gives, in order, until it gives null (at most 500).
function drain(sid) {
  const out = [];
  for (let i = 0; i < 500; i++) { const c = CT().consume(sid); if (c === null || c === undefined) break; out.push(c); }
  return out;
}

caseBegin("continuation-sidecar-shape", "hooks/lib/pm-instructions/continuation.js");
test("enqueue writes {v:1, id, made_at, delivered, chunks} in its own sidecar; consume takes the chunks in order", () => {
  const sid = newSid();
  const r = CT().enqueue(sid, ["c-one", "c-two", "c-three"], { mode: "replace" });
  assert.ok(r && r.ok === true, JSON.stringify(r));
  const raw = JSON.parse(fs.readFileSync(contPath(sid), "utf8"));
  assert.strictEqual(raw.v, 1, JSON.stringify(raw));
  assert.ok(typeof raw.id === "string" && raw.id !== "", `id: ${JSON.stringify(raw)}`);
  assert.ok(!Number.isNaN(Date.parse(raw.made_at)), `made_at: ${JSON.stringify(raw)}`);
  assert.ok(raw.delivered && typeof raw.delivered === "object", `delivered: ${JSON.stringify(raw)}`);
  assert.deepStrictEqual(raw.chunks, ["c-one", "c-two", "c-three"]);
  assert.deepStrictEqual(drain(sid), ["c-one", "c-two", "c-three"]);
  assert.strictEqual(CT().consume(sid), null, "an empty queue gives null");
});
test("the conv-lang-reinject.json sidecar is not touched by enqueue / consume", () => {
  const sid = newSid();
  fs.mkdirSync(ctl(sid), { recursive: true });
  const old = path.join(ctl(sid), "conv-lang-reinject.json");
  fs.writeFileSync(old, JSON.stringify({ baselineBytes: 1234, pendingOnce: ["pm"] }));
  CT().enqueue(sid, ["x1"], { mode: "replace" });
  drain(sid);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(old, "utf8")), { baselineBytes: 1234, pendingOnce: ["pm"] });
});
caseEnd();

caseBegin("continuation-append-vs-replace", "hooks/lib/pm-instructions/continuation.js");
test("append keeps the waiting chunks and adds after them; replace drops them", () => {
  const sid = newSid();
  CT().enqueue(sid, ["a1", "a2"], { mode: "replace" });
  CT().enqueue(sid, ["PML1-now"], { mode: "append" });
  assert.deepStrictEqual(drain(sid), ["a1", "a2", "PML1-now"]);
  CT().enqueue(sid, ["b1", "b2"], { mode: "replace" });
  CT().enqueue(sid, ["c1"], { mode: "replace" });
  assert.deepStrictEqual(drain(sid), ["c1"], "replace must drop the older queue");
});
test("append to a session with no sidecar starts a queue", () => {
  const sid = newSid();
  assert.ok(CT().enqueue(sid, ["only"], { mode: "append" }).ok);
  assert.deepStrictEqual(drain(sid), ["only"]);
});
caseEnd();

caseBegin("continuation-old-sidecar-readable", "hooks/lib/periodic-reinject.js");
// A legacy conv-lang-reinject.json ({baselineBytes, pendingOnce}) keeps working next to a queue payload: the once
// payload still comes and the queue payload gives one chunk per event. The #3280 ledger rewrites the sidecar in its
// own shape on the first settle (baselineBytes dropped, pendingOnce consumed).
test("run() with a legacy sidecar emits the once payload and one queued chunk per event; the ledger drops baselineBytes", () => {
  const lib = mod("hooks/lib/periodic-reinject.js");
  const sid = newSid();
  const tp = path.join(TMP, `${sid}.jsonl`);
  fs.writeFileSync(tp, "x".repeat(3000));
  fs.mkdirSync(ctl(sid), { recursive: true });
  const car = path.join(ctl(sid), "conv-lang-reinject.json");
  fs.writeFileSync(car, JSON.stringify({ baselineBytes: 3000, pendingOnce: ["pm"] }));
  CT().enqueue(sid, ["Q-ONE", "Q-TWO"], { mode: "replace" });
  const ONCE = { name: "pm", once: true, active: () => true, render: () => "ONCE-TEXT" };
  const QUEUE = { name: "pm-cont", queue: true, take: (s) => CT().consume(s) };
  let tu = 0;
  const ev = () => ({ session_id: sid, transcript_path: tp, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: `toolu_cont_${++tu}` });
  const first = String(lib.run(ev(), [ONCE, QUEUE]));
  assert.ok(first.includes("ONCE-TEXT"), first);
  assert.ok(first.includes("Q-ONE") && !first.includes("Q-TWO"), `one chunk per event: ${first}`);
  const second = String(lib.run(ev(), [ONCE, QUEUE]));
  assert.ok(second.includes("Q-TWO") && !second.includes("ONCE-TEXT"), second);
  assert.strictEqual(lib.run(ev(), [ONCE, QUEUE]), null, "an empty queue and a spent once give nothing");
  const c = JSON.parse(fs.readFileSync(car, "utf8"));
  assert.deepStrictEqual(["baselineBytes" in c, "pendingOnce" in c, Number.isInteger(c.count), Number.isInteger(c.epoch)],
    [false, false, true, true], `the ledger shape after the first settle: ${JSON.stringify(c)}`);
});
caseEnd();

// worker(kind, sid, n) -> a child node process that runs n enqueues ("replace" rounds of 3 tagged chunks, or "append" of
// one tagged chunk) or n consumes, printing the consumed chunks as JSON; the env pins the same state dir.
function worker(kind, sid, n) {
  const code = `
const CT = require(${JSON.stringify(path.join(ROOT, "hooks", "lib", "pm-instructions", "continuation.js"))});
const got = [];
for (let i = 0; i < ${n}; i++) {
  if (${JSON.stringify(kind)} === "replace") CT.enqueue(${JSON.stringify(sid)}, ["r" + i + "-0", "r" + i + "-1", "r" + i + "-2"], { mode: "replace" });
  else if (${JSON.stringify(kind)} === "append") CT.enqueue(${JSON.stringify(sid)}, ["a" + i], { mode: "append" });
  else { const c = CT.consume(${JSON.stringify(sid)}); if (c !== null && c !== undefined) got.push(c); }
}
process.stdout.write(JSON.stringify(got));`;
  return new Promise((resolve) => {
    const env = Object.assign({}, process.env);
    delete env.CLAUDE_CODE_SESSION_ID;
    const ch = cp.spawn(process.execPath, ["-e", code], { cwd: TMP, env });
    let out = "";
    let err = "";
    ch.stdout.on("data", (d) => { out += d; });
    ch.stderr.on("data", (d) => { err += d; });
    ch.on("close", (status) => resolve({ status, out, err }));
  });
}
const parsed = (r) => { assert.strictEqual(r.status, 0, r.err); return JSON.parse(r.out || "[]"); };

caseBegin("continuation-concurrent-no-loss", "hooks/lib/pm-instructions/continuation.js");
test("append racing consume (2 processes): consumed + left is every appended chunk once, in order", { timeout: 110000 }, async () => {
  CT();
  const sid = newSid();
  const N = 40;
  const [a, b] = await Promise.all([worker("append", sid, N), worker("consume", sid, N)]);
  parsed(a);
  const all = parsed(b).concat(drain(sid));
  assert.deepStrictEqual(all, Array.from({ length: N }, (_, i) => `a${i}`), "a chunk was lost or repeated");
});
test("replace racing consume (2 processes): the last round's consumed prefix plus what is left is the whole last round", { timeout: 110000 }, async () => {
  CT();
  const sid = newSid();
  const N = 30;
  const [a, b] = await Promise.all([worker("replace", sid, N), worker("consume", sid, N * 2)]);
  parsed(a);
  const consumed = parsed(b);
  for (const c of consumed) assert.match(c, /^r\d+-[012]$/, `unknown chunk: ${c}`);
  const last = `r${N - 1}-`;
  const left = drain(sid);
  for (const c of left) assert.ok(c.startsWith(last), `a stale round survived the last replace: ${JSON.stringify(left)}`);
  const ofLast = consumed.filter((c) => c.startsWith(last));
  assert.deepStrictEqual(ofLast.concat(left), [`${last}0`, `${last}1`, `${last}2`], `consumed ${JSON.stringify(ofLast)} left ${JSON.stringify(left)}`);
});
caseEnd();

caseBegin("continuation-lock-fail-closed", "hooks/lib/pm-instructions/continuation.js");
// holdLock(sid) -> a fresh <path>.lock dir owned by nobody (not stale for 10 s): withStateLock cannot take it.
function holdLock(sid) {
  fs.mkdirSync(ctl(sid), { recursive: true });
  const d = `${contPath(sid)}.lock`;
  fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, "owner"), "fixture-holder");
  return () => fs.rmSync(d, { recursive: true, force: true });
}
test("enqueue under a held lock returns ok:false and writes nothing", () => {
  const sid = newSid();
  CT();
  const free = holdLock(sid);
  let r;
  try { r = CT().enqueue(sid, ["held"], { mode: "replace" }); } finally { free(); }
  assert.ok(r && r.ok === false && typeof r.reason === "string" && r.reason !== "", JSON.stringify(r));
  assert.ok(!fs.existsSync(contPath(sid)), "enqueue wrote the sidecar without the lock");
});
test("consume under a held lock gives null and keeps the queue for the next event", () => {
  const sid = newSid();
  CT().enqueue(sid, ["k1", "k2"], { mode: "replace" });
  const free = holdLock(sid);
  let c;
  try { c = CT().consume(sid); } finally { free(); }
  assert.strictEqual(c, null);
  assert.deepStrictEqual(drain(sid), ["k1", "k2"]);
});
caseEnd();

caseBegin("continuation-pointer-on-lock-failure", "hooks/session-start.js");
// End to end: an over-budget SessionStart whose continuation lock is held cannot arm the rest, so the last PM line is
// POINTER (read the full duties by CLI), not the teaser of a continuation that will never come.
test("SessionStart over budget with the continuation lock held ends the PM block with POINTER", () => {
  const B = require(path.join(__dirname, "feature-3056-pm-level", "budget-world.js"));
  const X = B.make(path.join(TMP, "budget"));
  const sc = X.scenario({ level: "pml2", issues: 12, ledger: B.bigLedgerSpec(), ui: 3000, inbox: 3 });
  const lockDir = sc.w.within(() => {
    const p = contPath(sc.sid);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.mkdirSync(`${p}.lock`);
    fs.writeFileSync(path.join(`${p}.lock`, "owner"), "fixture-holder");
    return `${p}.lock`;
  });
  let r;
  try { r = X.hook(sc, "session-start.js", "SessionStart"); } finally { fs.rmSync(lockDir, { recursive: true, force: true }); }
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(B.bytes(r.ctx) <= LIMIT, B.brief(r));
  const block = B.pmBlock(r.ctx).split("\n").filter((l) => l.trim());
  assert.strictEqual(block[block.length - 1], B.POINTER, `the PM block must end with POINTER: ${JSON.stringify(block.slice(-3))}`);
  assert.ok(!sc.w.within(() => fs.existsSync(contPath(sc.sid))), "a continuation was written without the lock");
  // Control: the same scenario with the lock free must arm the rest, so POINTER above is the lock failure, not p2.
  const free = X.scenario({ level: "pml2", issues: 12, ledger: B.bigLedgerSpec(), ui: 3000, inbox: 3 });
  const r2 = X.hook(free, "session-start.js", "SessionStart");
  assert.strictEqual(r2.code, 0, r2.err);
  const queued = free.w.within(() => (fs.existsSync(contPath(free.sid)) ? JSON.parse(fs.readFileSync(contPath(free.sid), "utf8")) : null));
  assert.ok(queued && Array.isArray(queued.chunks) && queued.chunks.length > 0, `lock free: no continuation in ${FILE}: ${JSON.stringify(queued)}`);
  const block2 = B.pmBlock(r2.ctx).split("\n").filter((l) => l.trim());
  assert.notStrictEqual(block2[block2.length - 1], B.POINTER, "lock free: the PM block must end with the parts notice, not POINTER");
  assert.match(block2[block2.length - 1], PARTS_NOTICE_RE, "lock free: the part 0 ends with the parts notice (S1-2)");
});
test("3331: a part 0 left alone by a held lock names every WARN row with its kind, owner and full time", () => {
  const B = require(path.join(__dirname, "feature-3056-pm-level", "budget-world.js"));
  const O = require(path.join(__dirname, "feature-3228-qcd-kpi", "omitted-line.js"));
  const X = B.make(path.join(TMP, "budget-omitted"));
  const spec = O.smallSpec(1, 4);
  const r = X.hookLocked(X.scenario({ level: "pml2", issues: 4, ledger: spec, ui: 0, inbox: 0 }), "session-start.js", "SessionStart");
  assert.strictEqual(r.code, 0, r.err);
  const block = B.pmBlock(r.ctx);
  assert.ok(block.split("\n").includes(B.POINTER), `not the part 0 of a failed arm: ${block.slice(-300)}`);
  assert.strictEqual(O.checkCover(block, O.wantOf(spec), "part 0").omitted.length, 4, block.slice(-900));
});
// p3 S1-3: SessionStart emits a fresh part 0 and replaces the queue with parts 1..n of partsOf (a stale chunk is dropped).
const PARTS_NOTICE_RE = /parts 1\.\.(\d+) \(set=([0-9a-f]{12})\)/;
const PART_HEAD_RE = /^\[PM duties part (\d+)\/(\d+) set=([0-9a-f]{12})\]/;
test("SessionStart emits part 0 with the parts notice and enqueue(replace)s exactly the parts 1..n of partsOf", () => {
  const B = require(path.join(__dirname, "feature-3056-pm-level", "budget-world.js"));
  const X = B.make(path.join(TMP, "budget-replace"));
  const sc = X.scenario({ level: "pml2", issues: 8, ledger: B.bigLedgerSpec(), ui: 0, inbox: 3 });
  sc.w.within(() => { assert.ok(CT().enqueue(sc.sid, ["STALE-CHUNK from an earlier event"], { mode: "replace" }).ok, "fixture: stale queue"); });
  const r = X.hook(sc, "session-start.js", "SessionStart");
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(B.bytes(r.ctx) <= LIMIT, B.brief(r));
  const m = r.ctx.match(PARTS_NOTICE_RE);
  assert.ok(m, `part 0 carries the parts notice (parts 1..n (set=<set>)): ${B.brief(r)}`);
  const q = X.queueOf(sc) || { chunks: [] };
  assert.ok(!q.chunks.some((c) => String(c).includes("STALE-CHUNK")), "enqueue(replace) drops the stale chunk");
  const heads = q.chunks.map((c) => String(c).split("\n")[0].match(PART_HEAD_RE));
  assert.ok(heads.length > 0 && heads.every(Boolean), `every queued chunk is a part with its head line: ${JSON.stringify(q.chunks.map((c) => String(c).slice(0, 80)))}`);
  assert.deepStrictEqual(heads.map((h) => Number(h[1])), heads.map((_, i) => i + 1), "parts 1..n in order");
  for (const h of heads) assert.deepStrictEqual([h[2], h[3]], [m[1], m[2]], "each part's n and set match the part 0 notice");
});
caseEnd();

caseBegin("delivery-enqueue-utf8-bounds", "hooks/lib/pm-instructions/delivery.js");
test("delivery.enqueue splits on line bounds within CHUNK_MAX_BYTES and keeps every line", () => {
  const sid = newSid();
  const max = DL().CHUNK_MAX_BYTES;
  assert.ok(Number.isInteger(max) && max > 0 && max < LIMIT, `CHUNK_MAX_BYTES ${max}`);
  const lines = Array.from({ length: 120 }, (_, i) => `duty line ${i} ${"d".repeat(90)}`);
  assert.ok(DL().enqueue(sid, [lines.join("\n")], { mode: "replace" }).ok);
  const got = drain(sid);
  assert.ok(got.length >= 2, `expected several chunks, got ${got.length}`);
  for (const c of got) {
    assert.ok(bytes(c) <= max, `chunk of ${bytes(c)} bytes > ${max}`);
    for (const l of c.split("\n").filter(Boolean)) assert.ok(lines.includes(l), `a line was cut mid-line: ${l.slice(0, 60)}`);
  }
  assert.deepStrictEqual(got.join("\n").split("\n").filter(Boolean), lines);
});
test("a single line longer than CHUNK_MAX_BYTES of 3-byte characters is cut on UTF-8 character bounds only", () => {
  const sid = newSid();
  const max = DL().CHUNK_MAX_BYTES;
  const line = String.fromCodePoint(0x3042).repeat(Math.ceil((max * 2.5) / 3)) + "\u{1F600}" + "x".repeat(7);
  assert.ok(DL().enqueue(sid, [line], { mode: "replace" }).ok);
  const got = drain(sid);
  assert.ok(got.length >= 3, `expected at least 3 chunks, got ${got.length}`);
  for (const c of got) {
    assert.ok(bytes(c) <= max, `chunk of ${bytes(c)} bytes > ${max}`);
    assert.ok(!c.includes("�"), "a chunk holds a broken UTF-8 sequence");
    assert.strictEqual(Buffer.from(c, "utf8").toString("utf8"), c);
  }
  assert.strictEqual(got.join(""), line, "the pieces do not join back to the line");
});
caseEnd();

caseBegin("continuation-deadline", "hooks/lib/pm-instructions/continuation.js");
// #3380: with deadlineAt a held lock is given up at that time; without it the wait stays at about 2 s (50 ms x 40).
const FACE = { minimalBytes: 7, renderWithin: () => "POINTER", part0: (notice) => (notice ? "PART0" : "POINTER") };
const LOCK_USERS = [
  ["enqueue", (sid, o) => CT().enqueue(sid, ["new"], { mode: "replace", ...o }).ok, false],
  ["clear", (sid, o) => CT().clear(sid, o), false],
  ["delivery.splitDelivery", (sid, o) => DL().splitDelivery(sid, FACE, { ...o }), { queued: false, text: "POINTER" }],
];
for (const [name, call, failed] of LOCK_USERS) {
  for (const [label, wait, min, max] of [["deadlineAt in 200 ms", 200, 0, 1200], ["no deadlineAt", null, 1800, 6000]]) {
    test(`${name}, ${label}: gives up within ${min}..${max} ms and keeps the waiting chunks`, () => {
      const sid = newSid();
      CT().enqueue(sid, ["waiting"], { mode: "replace" });
      const free = holdLock(sid);
      const t0 = Date.now();
      let got;
      try { got = call(sid, wait === null ? undefined : { deadlineAt: Date.now() + wait }); } finally { free(); }
      const took = Date.now() - t0;
      assert.deepStrictEqual(got, failed);
      assert.ok(took >= min && took <= max, `waited ${took} ms`);
      assert.deepStrictEqual(drain(sid), ["waiting"]);
    });
  }
}
caseEnd();
