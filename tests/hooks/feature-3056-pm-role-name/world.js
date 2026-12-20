"use strict";
// Fixture of tests/hooks/feature-3056-pm-role-name.js (#3056 p3 S3 / S4). No case markers.
// Loading it isolates the process (isolate(), a neutral cwd, an empty transcript base); every helper writes under TMP.
// Assumed contract (listed in the test report):
//   role.js roleOf(sid) -> "pml2" | "pml1" | "workflow" | a retired value carrying its level; roleName() accepts a string,
//   {role|kind, level} or "retired:<level>". session-name parseHead(name) -> {level, state} | null.
//   stale-name-notice noticeFor({oldSid, role}) -> string | null; respond().notice carries it on the 5 routes.

const { isolate } = require("../../lib/harness");
const { after } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pm-role-name-"));
const savedCwd = process.cwd();
process.chdir(TMP);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); } catch (_) { /* Windows may hold it */ } restore(); });

const F = require("../feature-3056-pm-level/fixture.js");
const { W, P } = F;
const ORIGIN = "https://github.com/o/r.git";
const ROLE = "hooks/pm-session/role.js";
const NOTICE = "hooks/pm-session/stale-name-notice.js";
const SN = () => P.load("hooks/lib/session-name.js");
const T = () => P.load("hooks/user-prompt-submit-issue-title/title.js");
const roleMod = () => P.load(ROLE);
// show(v) -> a short JSON view for assertion messages; a respond() result keeps only block / notice / title.
const show = (v) => {
  const o = v && typeof v === "object" && "context" in v ? { block: v.block, notice: v.notice, title: v.title } : v;
  const s = JSON.stringify(o);
  return s && s.length > 400 ? `${s.slice(0, 400)}…` : s;
};

// roleName(r) -> {role, level}: the 4 values of roleOf in one comparable shape, whatever form the module returns.
function roleName(r) {
  if (typeof r === "string") {
    const m = r.match(/^retired[:{ ]*(pml[12])?/);
    return m ? { role: "retired", level: m[1] || null } : { role: r, level: null };
  }
  if (r && typeof r === "object") return { role: r.role || r.kind || null, level: r.level || null };
  return { role: null, level: null };
}
const roleOf = (sid) => roleName(roleMod().roleOf(sid));

// transcriptOf(sid) -> the session's own transcript (created empty); root(sid) makes sid a confirmed root reading it.
const transcriptOf = (sid) => { const p = path.join(TMP, `t-${sid}.jsonl`); if (!fs.existsSync(p)) fs.writeFileSync(p, ""); return p; };
function root(sid) {
  const st = P.raw(sid);
  st.session_start_context = Object.assign({}, st.session_start_context, { transcript_path: transcriptOf(sid) });
  P.writeRaw(sid, st);
}
// customTitle(sid, name) -> appends a custom-title record (a /rename, or the name Claude Code shows) to sid's transcript.
const customTitle = (sid, name) => fs.appendFileSync(transcriptOf(sid), JSON.stringify({ type: "custom-title", customTitle: name, sessionId: sid }) + "\n");
// pm(name, pml2) -> a seeded PM that is a confirmed root.
const pm = (name, pml2) => { const s = F.seed(name, pml2); root(s.sid); return s; };
// workflow() -> a confirmed-root session without the pm key.
const workflow = () => { const sid = W.nextSid(); P.seedState(sid); root(sid); return sid; };
const input = (sid, prompt) => ({ session_id: sid, hook_event_name: "UserPromptSubmit", prompt: prompt || "next", cwd: W.home, __origin: ORIGIN, transcript_path: transcriptOf(sid) });
const deps = () => ({ fetchTitle: () => "Fixture title", now: () => Date.now() });
// nameNow(sid) -> the name title.run gives on the next ordinary prompt (null: unchanged or none).
const nameNow = (sid) => T().run(input(sid), deps());
// shown(sid) -> nameNow, also written to the transcript as the custom-title Claude Code shows (the "last name").
const shown = (sid) => { const n = nameNow(sid); if (typeof n === "string") customTitle(sid, n); return n; };
// respond(sid, prompt) -> title.respond for a typed prompt (P.wrapped(name, args)) or a plain one.
const respond = (sid, prompt) => T().respond(input(sid, prompt), deps());
const typed = (sid, name, args) => respond(sid, P.wrapped(name, args || ""));
const head = (name) => (typeof name === "string" ? name.split(" ")[0] : name);
const suffix8 = (sid) => `sid-${sid.slice(0, 8)}`;

module.exports = { TMP, F, W, P, ORIGIN, ROLE, NOTICE, SN, T, roleMod, roleName, roleOf, show, transcriptOf, root, customTitle, pm, workflow, input, deps, nameNow, shown, respond, typed, head, suffix8 };
