"use strict";
// The hosts of #3396 as measured on real sessions: the environment Claude Code sets, the sessions entry it writes and
// the rename tool it offers. No case markers. Used with world.js by the #3326 and #3396 tests.
const fs = require("node:fs");
const path = require("node:path");
const { withEnv, R } = require("./world");

const DESKTOP_TOOL = "mcp__ccd_session_mgmt__set_session_title";
const PENDING = "issue-title-pending.json";
const host = (entrypoint, attended, kind) => ({
  env: { CLAUDE_CODE_ENTRYPOINT: entrypoint, CLAUDE_CODE_SESSION_ATTENDED: attended },
  entry: { entrypoint, kind },
});
const HOSTS = {
  vscode: host("claude-vscode", "1", "interactive"),
  desktop: host("claude-desktop", "1", "interactive"),
  cli: host("cli", "1", "interactive"),
  background: host("cli", "0", "background"),
  print: host("sdk-cli", "0", "interactive"),
};

let moved = 5000;
let ids = 0;

// at(W, name, o) -> {s, ask, shown, …}: a session of W.session(o) whose every prompt runs in that host.
function at(W, name, o = {}) {
  let env = HOSTS[name].env;
  const s = W.session(Object.assign({}, o, { entry: HOSTS[name].entry }));
  const file = path.join(process.env.WORKFLOW_STATE_DIR, `${s.sid}.control`, PENDING);
  const ask = (prompt, a) => withEnv(env, () => s.ask(prompt, a));
  const h = {
    s, ask,
    // shown(prompt, a) -> ask, with the emitted name written back as the title row Claude Code writes.
    shown(prompt, a) { const r = ask(prompt, a); if (typeof r.title === "string") s.title(r.title); return r; },
    // reopen(name) -> the same session opened again in another host.
    reopen(next) { env = HOSTS[next].env; W.entry(s.sid, Object.assign({}, HOSTS[next].entry, { updatedAt: ++moved })); },
    unattended: (fn) => { const kept = env; env = Object.assign({}, env, { CLAUDE_CODE_SESSION_ATTENDED: "0" }); try { return fn(); } finally { env = kept; } },
    // desktopRename(name, r) -> one run of the Desktop tool, which cannot say who asked for it.
    desktopRename: (title, r) => s.rename(title, Object.assign({ tool: DESKTOP_TOOL, input: { session_id: "self", title } }, r)),
    // record(name, r) -> the pending record the two CLIs write; the time is later than every earlier prompt and row.
    record(title, r) {
      const rec = Object.assign({ id: `rec-3396-${++ids}`, name: title, asked: false, at: W.tick(), kind: "summary" }, r);
      h.putRaw(JSON.stringify(rec));
      return rec;
    },
    putRaw: (text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); },
    pending: () => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (_) { return null; } },
    pendingFile: file,
  };
  return h;
}

// recordNoteOf(r) -> "none" | "same" | "summary": which record-session-title command the context asks for.
function recordNoteOf(r) {
  const m = /record-session-title["']?\s+--(summary|noted)\b/.exec((r && r.context) || "");
  if (!m) return "none";
  return m[1] === "noted" ? "same" : "summary";
}

module.exports = { HOSTS, DESKTOP_TOOL, PENDING, at, recordNoteOf, R };
