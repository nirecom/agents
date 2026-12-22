"use strict";
// tests/hooks/feature-3056-pm-level-inject.js
// Tests: hooks/lib/pm-instructions/inject.js
// Tags: TL2, scope:issue-specific, pm-instructions, pm-level, qcd-kpi, issue-3228, fail-open
// #3056 plan step 7: through the three callers (session-start.js, post-compact.js, bin/pm-instructions) a PML2 PM gets
// the pm and pml2 sections under a level=pml2 header with its scope in the facts; a PML1 PM and a PM holding only
// a losing record get the pm section alone under level=pml1; the real md's PML2 block stays within MAX_BYTES.
// Uses the #3019 world (children run from a fixture repo, fake gh first on PATH, pinned state per world).
// TL3 gap: the hooks run as node children here, not under a live Claude Code SessionStart / PostCompact.

const { isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-inject-"));
const savedCwd = process.cwd();
process.chdir(TMP);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts-top");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(TMP, { recursive: true, force: true }); restore(); });

const W8 = require("./feature-3019-pm-instructions/world");
const { P, MD_ENV, MAX_BYTES, byKey, mark, fixtureMd, makeShared, makeWorld, brief } = W8;
const T = (n) => new Date(Date.UTC(2026, 10, 1) + n * 1000).toISOString();

const S = makeShared(TMP);
const md = { [MD_ENV]: S.md("pm-level-inject", fixtureMd()) };
const w = makeWorld(S, "pm-level-inject");
const pmVal = (id, name, pml2, issue) => Object.assign(P.pm({ id, name, issues: [issue] }), pml2 ? { pml2 } : {});
const SID = { two: P.uuid(0x30561001), one: P.uuid(0x30561002), lost: P.uuid(0x30561003), win: P.uuid(0x30561004), mark: P.uuid(0x30561005) };
w.pm(SID.two, pmVal("pm-twoaaaaaaa", "PM-two", { repos: [{ repo: "o/x", at: T(5) }], all: null }, 7101));
w.pm(SID.one, pmVal("pm-oneaaaaaaa", "PM-one", null, 7102));
w.pm(SID.lost, pmVal("pm-lostaaaaaa", "PM-lost", { repos: [{ repo: "o/y", at: T(1) }], all: null }, 7103));
w.pm(SID.win, pmVal("pm-winaaaaaaa", "PM-win", { repos: [{ repo: "o/y", at: T(3) }], all: null }, 7104));

// CALLERS: name -> (sid, extra) -> the injected text (the PM block somewhere inside a hook's context).
const CALLERS = {
  // #3056 p3 S1: SessionStart delivers part 0 from the body hook and the PM session body in the slot parts of the event.
  "session-start.js": (sid, extra) => w.eventCtx("session-start.js", sid, "SessionStart", extra),
  "post-compact.js": (sid, extra) => w.hook("post-compact.js", sid, "PostCompact", extra),
  "bin/pm-instructions": (sid, extra) => w.cli(["--timing", "session-start", "--session", sid], extra),
};
const textOf = (name, r) => (name === "bin/pm-instructions" ? r.out : r.ctx);
const block = (text) => { const i = String(text).indexOf("[pm-instructions "); return i < 0 ? "" : String(text).slice(i); };
const H = (level) => `[pm-instructions role=pm level=${level} timing=session-start]`;
const PM_BODY = mark(byKey("pm", "session-start"));
const PML2_BODY = mark(byKey("pml2", "session-start"));

// A hook's budgeted block puts the PML2 delta before the PM session body (#3056 p3: header, facts, PML2 delta,
// QCD-KPI, PM body); the unbudgeted CLI keeps the md order, pm then pml2.
const DELTA_FIRST = new Set(["session-start.js", "post-compact.js"]);

for (const [name, call] of Object.entries(CALLERS)) {
  const order = DELTA_FIRST.has(name) ? "the pml2 then the pm section" : "the pm then the pml2 section";
  test(`I1 ${name}: a PML2 PM gets ${order}, both h2s on the Source line, its scope in the facts`, () => {
    const r = call(SID.two, md);
    const b = block(textOf(name, r));
    assert.ok(b.startsWith(H("pml2")), brief(r));
    const i = b.indexOf(PM_BODY);
    const j = b.indexOf(PML2_BODY);
    const [first, second] = DELTA_FIRST.has(name) ? [j, i] : [i, j];
    assert.ok(first >= 0 && second > first, `${order} expected: ${b.slice(0, 600)}`);
    const source = b.split("\n").find((l) => l.startsWith("Source: ")) || "";
    assert.ok(source.includes("## PM session") && source.includes("## PML2 delta"), source);
    assert.match(b, /repos=o\/x/);
  });
  test(`I2 ${name}: a PML1 PM and a PM holding only a losing record get the pm section alone`, () => {
    for (const sid of [SID.one, SID.lost]) {
      const r = call(sid, md);
      const b = block(textOf(name, r));
      assert.ok(b.startsWith(H("pml1")), brief(r));
      assert.ok(b.includes(PM_BODY), brief(r));
      assert.ok(!b.includes(PML2_BODY), `pml2 section leaked: ${brief(r)}`);
    }
  });
}

test("I3 a mark shows all=yes and its exclusions in the facts", () => {
  w.pm(SID.mark, pmVal("pm-markaaaaaa", "PM-mark", { repos: [], all: { at: T(9), excluded: ["o/q", "o/x", "o/y"] } }, 7105));
  const r = CALLERS["bin/pm-instructions"](SID.mark, md);
  assert.ok(r.out.startsWith(H("pml2")), brief(r));
  assert.match(r.out, /all=yes/);
  assert.match(r.out, /excluded=o\/q\b/);
});

test("I4 the real md's PML2 block stays within MAX_BYTES and carries the PML2 delta section", () => {
  const r = CALLERS["bin/pm-instructions"](SID.two);
  assert.strictEqual(r.code, 0, brief(r));
  assert.ok(r.out.startsWith(H("pml2")), brief(r));
  assert.ok(Buffer.byteLength(r.out.trimEnd(), "utf8") <= MAX_BYTES, `${Buffer.byteLength(r.out, "utf8")} bytes`);
  assert.ok(r.out.includes("## PML2 delta"), brief(r));
  assert.ok(!/\[interim: #3056\]/.test(r.out), "the interim marker remains");
});

// pml2Bullets() -> the bullet lines of the real md's ## PML2 delta section (in its part file after #3328 S6).
function pml2Bullets() {
  const text = W8.contractText();
  const i = text.indexOf("\n## PML2 delta");
  assert.ok(i >= 0, "the real md has no ## PML2 delta");
  const rest = text.slice(i + 1);
  const j = rest.indexOf("\n## ", 3);
  return (j < 0 ? rest : rest.slice(0, j)).split(/\r?\n/).filter((l) => /^\s*- /.test(l)).map((l) => l.replace(/^\s*- /, "").trim());
}

// #3056 p3: the hook shows the recorded PML2 repos and delivers the unread notices; the delta keeps only model-run duties.
test("I5 the injected PML2 delta is per repo: it names the repo duty, says the hook has shown the recorded repos and delivered the unread notices, and marks the rest model-run", () => {
  const r = CALLERS["bin/pm-instructions"](SID.two);
  assert.strictEqual(r.code, 0, brief(r));
  const bullets = pml2Bullets();
  assert.ok(bullets.length > 0, "no bullet in ## PML2 delta");
  for (const b of bullets) assert.ok(r.out.includes(b), `not injected: ${b}`);
  const body = bullets.join("\n");
  assert.ok(bullets.some((b) => /\bPML2\b/.test(b) && /\brepos?\b/i.test(b)), `no per-repo duty: ${body}`);
  assert.ok(!body.includes("bin/pm-state pml2 --repo"), `the recorded-repo lookup is still a model step: ${body}`);
  assert.ok(bullets.some((b) => /\bhook\b/i.test(b) && /\bshown\b/i.test(b) && /\brecorded PML2 repos\b/.test(b)), `no hook-shown recorded repos line: ${body}`);
  assert.ok(bullets.some((b) => /\bhook\b/i.test(b) && /\bdelivered\b/i.test(b) && /\bunread\b/i.test(b) && /\bnotices?\b/i.test(b)), `no hook-delivered notices line: ${body}`);
  assert.ok(/\bmodel-run\b/.test(body), `the remaining duties are not marked model-run: ${body}`);
  assert.ok(!/\bthe one PML2\b/.test(body) && !/\ball PMs on this host\b/.test(body), `the host-wide wording remains: ${body}`);
});

// #3228 p3-9: the hook faces pass the level to the QCD-KPI block, so a PML2 PM gets the KPI list line right after the
// block header (no ledger here, so the block is header + list + no-ledger line); PML1 gets no list line. With the KPI
// set unreadable (sets-stub.js through NODE_OPTIONS) the list line is left out and the hook still ends 0.
const LATEST = require(path.join(W8.ROOT, "bin", "lib", "qcd-kpi", "set")).shippedSets().pop();
const LIST = `KPIs (v${LATEST.version}): ${LATEST.kpis.map((k) => k.id).join(" ")} — read with \`bin/qcd-kpi show\``;
const STUB = path.join(__dirname, "feature-3228-qcd-kpi", "sets-stub.js");
const NO_LEDGER_STATE = path.join(TMP, "agents-state-no-ledger");
fs.mkdirSync(path.join(NO_LEDGER_STATE, "logs"), { recursive: true });
// The W8 world's CLAUDE_CONFIG_DIR has no sessions dir, so the #3228 census of a PML2 PM is unknown.
const QCD_HEADER_RE = /\[qcd-kpi[ \]]/;
const UNKNOWN_HEADER = "[qcd-kpi qcd_max_fixer_sessions=unknown max=7]";
// MAX_SESSIONS_PER_HOST comes from the world's AGENTS_MAIN_ROOT (S.cfg)/.env only; the child env never carries it.
const CFG_ENV = path.join(S.cfg, ".env");
const BASE_CFG_ENV = "MAX_SESSIONS_PER_HOST=7\n";
fs.writeFileSync(CFG_ENV, BASE_CFG_ENV);
const qcd = (extra) => Object.assign({}, md, { AGENTS_STATE_DIR: NO_LEDGER_STATE, QCD_TEST_SETS_MODE: null, QCD_TEST_SETS_DIR: null, MAX_SESSIONS_PER_HOST: null }, extra || {});
const qcdLines = (text) => { const s = String(text); const i = s.search(QCD_HEADER_RE); return i < 0 ? [] : s.slice(i).split("\n"); };
for (const name of ["session-start.js", "post-compact.js"]) {
  test(`I6 ${name}: a PML2 PM's QCD-KPI block has the KPI list line right after its header (#3228 p3-9)`, () => {
    const r = CALLERS[name](SID.two, qcd());
    assert.strictEqual(r.code, 0, brief(r));
    const q = qcdLines(r.ctx);
    assert.ok(q.length > 0, `no QCD-KPI block: ${brief(r)}`);
    assert.strictEqual(q[0], UNKNOWN_HEADER, q.slice(0, 3).join("\n"));
    assert.strictEqual(q[1], LIST, q.slice(0, 3).join("\n"));
    assert.strictEqual(r.ctx.split(LIST).length - 1, 1, "the list line is not there exactly once");
  });
  test(`I6 ${name}: a PML1 PM gets no KPI list line (#3228 p3-9 counterpart)`, () => {
    const r = CALLERS[name](SID.one, qcd());
    assert.strictEqual(r.code, 0, brief(r));
    assert.ok(qcdLines(r.ctx).length > 0, `no QCD-KPI block: ${brief(r)}`);
    assert.strictEqual(qcdLines(r.ctx)[0], "[qcd-kpi]", "a PML1 header carries census fields");
    assert.ok(!r.ctx.includes("KPIs ("), qcdLines(r.ctx).slice(0, 3).join("\n"));
  });
  test(`I6 ${name}: an unreadable KPI set drops the list line only; the hook ends 0 with the PML2 block (#3228 p3-9)`, () => {
    const r = CALLERS[name](SID.two, qcd({ NODE_OPTIONS: `--require ${STUB}`, QCD_TEST_SETS_MODE: "throw" }));
    assert.strictEqual(r.code, 0, brief(r));
    assert.ok(block(r.ctx).startsWith(H("pml2")), brief(r));
    assert.ok(!r.ctx.includes("KPIs ("), "a list line from an unreadable set");
    assert.ok(qcdLines(r.ctx).includes("no QCD-KPI ledger (nightly jobs not installed)"), qcdLines(r.ctx).join("\n"));
  });
}
// #3228 C4: the census reads MAX_SESSIONS_PER_HOST from the global AGENTS_MAIN_ROOT/.env (readDefaultEnvFile), never
// from process.env, so a value in the hook's env cannot move the PML2 header.
function withCfgEnv(text, fn) {
  fs.writeFileSync(CFG_ENV, text);
  try { return fn(); } finally { fs.writeFileSync(CFG_ENV, BASE_CFG_ENV); }
}
for (const name of ["session-start.js", "post-compact.js"]) {
  test(`I7 ${name}: MAX_SESSIONS_PER_HOST in the config .env reaches the PML2 QCD header (#3228 C4)`, () => {
    withCfgEnv("MAX_SESSIONS_PER_HOST=4\n", () => {
      const r = CALLERS[name](SID.two, qcd());
      assert.strictEqual(r.code, 0, brief(r));
      assert.strictEqual(qcdLines(r.ctx)[0], "[qcd-kpi qcd_max_fixer_sessions=unknown max=4]", qcdLines(r.ctx).slice(0, 3).join("\n"));
    });
  });
  test(`I7 ${name}: a MAX_SESSIONS_PER_HOST in the env is ignored; the config .env value is used (#3228 C4 counterpart)`, () => {
    withCfgEnv("MAX_SESSIONS_PER_HOST=4\n", () => {
      const r = CALLERS[name](SID.two, qcd({ MAX_SESSIONS_PER_HOST: "9" }));
      assert.strictEqual(r.code, 0, brief(r));
      assert.strictEqual(qcdLines(r.ctx)[0], "[qcd-kpi qcd_max_fixer_sessions=unknown max=4]", qcdLines(r.ctx).slice(0, 3).join("\n"));
    });
  });
}
test("I6 bin/pm-instructions stays duties-only: no QCD-KPI block, no list line (#3228 p3-9 counterpart)", () => {
  const r = CALLERS["bin/pm-instructions"](SID.two, qcd());
  assert.strictEqual(r.code, 0, brief(r));
  assert.ok(!QCD_HEADER_RE.test(r.out) && !r.out.includes("KPIs ("), brief(r));
});
