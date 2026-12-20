"use strict";
// Tests: hooks/lib/session-wait/list.js, hooks/lib/pm-instructions/inject.js, hooks/lib/pm-instructions/render.js, hooks/lib/hook-output-budget.js
// Tags: TL2, scope:issue-specific, issue-3228, pm-session, session-wait, pm-instructions, fail-open, pm-duties-delivery
// #3228 detail S7: the PM face lists the waiting sessions it owns (pm_owner_records pm_id = the PM's id; a PML2 also
// the no-owner waits of its repo). Part 0 carries one summary line `Waiting sessions: N; list: bin/pm-state waits`
// (none when N=0, `unknown` when the census is); detail lines `Waiting: <name|sid8> (<own issue>) on <ref>[ (closed)]`
// (at most 5, then `… +K more`) sit in face.waitLead; a full render shows them after the summary, a split
// (finishOutput split) queues them through splitDelivery ahead of parts 1..n. Forge: the fake gh (fake-gh.js).
// A ref is shown as the facts line shows the PM's own o/r issue (refDisplay with the role's home).
// Assumed: the own issue is the waiting session's pm_owner_records key; face.waitLead is a line list or a string.
// TL3 gap: the real SessionStart hook process and a slot printing the queued chunk are not run here.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const W = require("./feature-2941-pm-writer/fixture");
const P = W.P;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "session-wait-inject-"));
const SAVED = ["CLAUDE_CONFIG_DIR", "HOME", "USERPROFILE", "AGENTS_MAIN_ROOT", "AGENTS_STATE_DIR", "CLAUDE_TRANSCRIPT_BASE_DIR", "MAX_SESSIONS_PER_HOST"].map((k) => [k, process.env[k]]);
const HOME = path.join(TMP, "home");
const ENV_ROOT = path.join(TMP, "env-root");
const STATE = path.join(TMP, "agents-state");
for (const d of [HOME, ENV_ROOT, path.join(STATE, "logs"), path.join(TMP, "transcripts")]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(ENV_ROOT, ".env"), "MAX_SESSIONS_PER_HOST=7\n");
delete process.env.MAX_SESSIONS_PER_HOST;
Object.assign(process.env, { HOME, USERPROFILE: HOME, AGENTS_MAIN_ROOT: ENV_ROOT, AGENTS_STATE_DIR: STATE, CLAUDE_TRANSCRIPT_BASE_DIR: path.join(TMP, "transcripts") });
const RES_DIR = path.join(HOME, ".agents", "session-reservations");
after(() => {
  for (const [k, v] of SAVED) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  fs.rmSync(TMP, { recursive: true, force: true });
  restore();
});
beforeEach(() => { W.G.mode(""); W.G.setMap({}); fs.rmSync(RES_DIR, { recursive: true, force: true }); });

const I = P.load("hooks/lib/pm-instructions/inject.js");
const PM_ID = "pm-injwaitaa2";
const PM_SID = P.uuid(0x32284000);
P.seedPm(PM_SID, Object.assign(P.pm({ id: PM_ID, name: "PM-waitface", issues: [7700] }), { pml2: { repos: [{ repo: "o/r", at: "2026-11-01T00:00:00.000Z" }], all: null } }), { wfInit: "complete" });
let n = 0;
// waiter(own, refs, pmId, repo) -> {sid, name}: a workflow session owning <repo|o/r>#own (pm_owner_records pm_id = pmId)
// that waits on refs.
function waiter(own, refs, pmId, repo) {
  const sid = P.uuid(0x32284000 + ++n);
  const key = `${repo || "o/r"}#${own}`;
  P.seedState(sid, { wfInit: "complete" });
  const st = P.raw(sid);
  st.pm_owner_records = { [key]: { pm_id: pmId, at: new Date().toISOString() } };
  P.writeRaw(sid, st);
  fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-intent.md`), `## Issues\n\n- ${key} fixture\n`);
  P.load("hooks/lib/session-wait/write.js").setWait(sid, refs.map((r) => (typeof r === "number" ? { repo: "o/r", number: r } : r)), "pm-cli");
  return { sid, name: `wait-s${n}` };
}
// live(ws) -> a fresh CLAUDE_CONFIG_DIR whose sessions/ lists the PM and each waiter as live under its name.
function live(ws) {
  const dir = path.join(TMP, `cfg-${++n}`);
  fs.mkdirSync(path.join(dir, "sessions"), { recursive: true });
  [{ sid: PM_SID, name: "pm" }, ...ws].forEach((w, i) => fs.writeFileSync(path.join(dir, "sessions", `${i}.json`), JSON.stringify({ sessionId: w.sid, name: w.name, updatedAt: Date.now(), pid: process.pid })));
  process.env.CLAUDE_CONFIG_DIR = dir;
}
const face = () => {
  const f = I.preparePmInjection(PM_SID, { issues: [], cwd: W.home });
  assert.ok(f && typeof f.renderWithin === "function", `not a PM face: ${JSON.stringify(f)}`);
  return f;
};
const full = (f) => String(f.renderWithin(1 << 20)).split("\n");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// homePrefix() -> "" or "o/r": how the facts line shows the PM's own o/r#7700, the display every o/r ref must share.
let HOME_PFX = null;
function homePrefix() {
  if (HOME_PFX !== null) return HOME_PFX;
  const cfg = process.env.CLAUDE_CONFIG_DIR;
  live([]);
  const facts = full(face()).find((l) => l.includes("assigned issues: "));
  if (cfg === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = cfg;
  const m = facts && facts.match(/assigned issues: (\S*)#7700\b/);
  assert.ok(m, `fixture: no facts line naming #7700: ${facts}`);
  HOME_PFX = m[1];
  return HOME_PFX;
}
const ref = (num) => `${esc(homePrefix())}#${num}`;
const who = (w) => `(?:${w.name}|${w.sid.slice(0, 8)})`;
const lineRe = (w, own, on) => new RegExp(`^Waiting: ${who(w)} \\(${ref(own)}\\) on ${on}$`);
const SUMMARY = (k) => `Waiting sessions: ${k}; list: bin/pm-state waits`;
const leadText = (f) => (Array.isArray(f.waitLead) ? f.waitLead.join("\n") : String(f.waitLead || ""));

caseBegin("session-wait-face-lines", "hooks/lib/session-wait/list.js");
test("no waiting session at all: the PM face carries no Waiting line", () => {
  live([]);
  const lines = full(face());
  assert.ok(lines.some((l) => l.startsWith("[pm-instructions role=pm")), lines.join("\n"));
  assert.ok(!lines.some((l) => /^Waiting( sessions)?:/.test(l)), lines.join("\n"));
});
test("an owned waiting session: the summary line, then its detail line right after it", () => {
  const w = waiter(7701, [7710], PM_ID);
  live([w]);
  const lines = full(face());
  const at = lines.indexOf(SUMMARY(1));
  assert.ok(at >= 0, lines.join("\n"));
  assert.match(lines[at + 1], lineRe(w, 7701, ref(7710)));
});
test("a closed ref is marked (closed); several refs keep their order, comma-separated", () => {
  W.G.setMap({ "o/r#7711": { state: "CLOSED" }, "o/r#7712": { state: "OPEN" } });
  const w = waiter(7702, [7711, 7712], PM_ID);
  live([w]);
  const lines = full(face());
  assert.ok(lines.some((l) => lineRe(w, 7702, `${ref(7711)} \\(closed\\), ${ref(7712)}`).test(l)), lines.join("\n"));
});
test("a failed forge query marks every ref (?) and the injection still happens (fail-open)", () => {
  W.G.mode("fail");
  const w = waiter(7703, [7713, 7714], PM_ID);
  live([w]);
  const lines = full(face());
  assert.ok(lines.some((l) => lineRe(w, 7703, `${ref(7713)} \\(\\?\\), ${ref(7714)} \\(\\?\\)`).test(l)), lines.join("\n"));
});
// excludedBeside(other) -> lines of a face whose live set holds an owned wait (the positive control) and other.
function excludedBeside(other) {
  const own = 7760 + n;
  const mine = waiter(own, [own + 10], PM_ID);
  live([mine, other]);
  const lines = full(face());
  assert.ok(lines.includes(SUMMARY(1)), `control: only the owned wait is counted: ${lines.join("\n")}`);
  const detail = lines.filter((l) => l.startsWith("Waiting: "));
  assert.strictEqual(detail.length, 1, lines.join("\n"));
  assert.match(detail[0], lineRe(mine, own, ref(own + 10)));
  assert.ok(!lines.some((l) => l.includes(other.sid.slice(0, 8)) || l.includes(other.name)), lines.join("\n"));
}
test("a wait owned by another PM is not listed (the summary counts the owned one only)", () => excludedBeside(waiter(7704, [7715], "pm-otherpmaa2")));
test("a PML2 also lists a no-owner wait of its own repo", () => {
  const w = waiter(7705, [7716], null);
  live([w]);
  const lines = full(face());
  assert.ok(lines.includes(SUMMARY(1)), lines.join("\n"));
  assert.ok(lines.some((l) => lineRe(w, 7705, ref(7716)).test(l)), lines.join("\n"));
});
test("a PML2 does not list a no-owner wait of another repo", () => excludedBeside(waiter(7709, [7729], null, "o/x")));
test("seven owned waits: five detail lines, then one overflow line `… +2 more: bin/pm-state waits`", () => {
  const ws = Array.from({ length: 7 }, (_, i) => waiter(7720 + i, [7730 + i], PM_ID));
  live(ws);
  const lines = full(face());
  const at = lines.indexOf(SUMMARY(7));
  assert.ok(at >= 0, lines.join("\n"));
  assert.strictEqual(lines.filter((l) => l.startsWith("Waiting: ")).length, 5, lines.join("\n"));
  assert.ok(lines.includes("… +2 more: bin/pm-state waits"), lines.join("\n"));
});
caseEnd();

caseBegin("session-wait-face-part0", "hooks/lib/pm-instructions/inject.js");
test("part 0 carries the summary line only; the detail lines are face.waitLead", () => {
  const w = waiter(7706, [7717], PM_ID);
  live([w]);
  const f = face();
  const p0 = String(f.part0(null)).split("\n");
  assert.ok(p0.includes(SUMMARY(1)), p0.join("\n"));
  assert.ok(!p0.some((l) => l.startsWith("Waiting: ")), p0.join("\n"));
  assert.match(leadText(f), new RegExp(lineRe(w, 7706, ref(7717)).source, "m"));
});
caseEnd();

// detail S7-4: a split adds only the summary line to part 0 (its byte increase equals that line), and
// hook-output-budget's part0Face hands face.waitLead to splitDelivery, which queues it ahead of parts 1..n.
caseBegin("session-wait-face-split", "hooks/lib/hook-output-budget.js");
test("a split delivery: part 0 grows by the summary line only; the detail lines lead the continuation queue", () => {
  live([]);
  const base = Buffer.byteLength(String(face().part0(null)), "utf8");
  const w = waiter(7708, [7719], PM_ID);
  live([w]);
  const f = face();
  const p0 = String(f.part0(null));
  assert.strictEqual(Buffer.byteLength(p0, "utf8") - base, Buffer.byteLength(SUMMARY(1), "utf8") + 1, p0);
  const C = P.load("hooks/lib/pm-instructions/continuation.js");
  C.clear(PM_SID);
  const out = String(P.load("hooks/lib/hook-output-budget.js").finishOutput(["anchor"], 1, f, PM_SID, { split: true }));
  const lines = out.split("\n");
  assert.ok(Buffer.byteLength(out, "utf8") <= 8192, `part 0 over the 8192-byte hook output budget: ${Buffer.byteLength(out, "utf8")}`);
  assert.ok(lines.includes(SUMMARY(1)), out);
  assert.ok(!lines.some((l) => l.startsWith("Waiting: ")), `a detail line reached part 0: ${out}`);
  const q = C.queueOf(PM_SID);
  assert.ok(q && q.chunks.length >= 1, `nothing queued: ${JSON.stringify(q)}`);
  assert.match(String(q.chunks[0]).split("\n")[0], lineRe(w, 7708, ref(7719)), JSON.stringify(q.chunks).slice(0, 600));
});
caseEnd();

caseBegin("session-wait-face-unknown", "hooks/lib/pm-instructions/render.js");
test("an unknown census (unparsable reservations file) -> `Waiting sessions: unknown; list: bin/pm-state waits`", () => {
  const w = waiter(7707, [7718], PM_ID);
  live([w]);
  fs.mkdirSync(RES_DIR, { recursive: true });
  fs.writeFileSync(path.join(RES_DIR, "reservations.json"), "{not json");
  const lines = full(face());
  assert.ok(lines.includes("Waiting sessions: unknown; list: bin/pm-state waits"), lines.join("\n"));
});
caseEnd();
