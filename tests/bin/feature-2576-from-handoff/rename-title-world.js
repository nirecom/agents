"use strict";
// World of rename-title.js (#3326): session-upstream / this-session pairs. No case markers.
// ENTRYPOINT, SESSION_ATTENDED and CLAUDE_CONFIG_DIR are pinned only inside hook(), from() and plain(), so the other
// parts of this group keep their environment. A PM here has no issue: its name ends in the objective, no tracker is asked.
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const C = require("./common");
const PS = require("../../lib/pm-state-fixture");
const R = require("../../hooks/feature-3326-session-title/rows");
const { withEnv } = require("../../hooks/feature-3326-session-title/world");

const CONFIG = path.join(C.SCRATCH, "claude-config");
const CAPABLE = { CLAUDE_CODE_ENTRYPOINT: "claude-vscode", CLAUDE_CODE_SESSION_ATTENDED: "1", CLAUDE_CONFIG_DIR: CONFIG };
// setup() — the sessions directory and the finished PM id migration; called once, by the first case that runs.
let ready = false;
function setup() {
  if (ready) return;
  ready = true;
  fs.mkdirSync(path.join(CONFIG, "sessions"), { recursive: true });
  const done = "2026-10-01T00:00:00.000Z";
  fs.writeFileSync(path.join(C.STATE_DIR, "pm-id-migration.json"), JSON.stringify({ version: 1, local_done_at: done, notes_done_at: done, done_at: done }));
}

let clock = Date.UTC(2026, 9, 31, 12);
const tick = () => (clock += 1000);
const RECORDS = ["issue-title.json", "issue-title-own.json"];
const control = (sid, file) => path.join(C.STATE_DIR, `${sid}.control`, file);
const putOwn = (sid, o) => C.plant(control(sid, RECORDS[1]), JSON.stringify(Object.assign({ v: 1, last_emitted: null, copied: null, retired_done: false }, o)));
const putShared = (sid, o) => C.plant(control(sid, RECORDS[0]), JSON.stringify(Object.assign({ v: 1, last_emitted: null, titles: {}, failures: {} }, o)));
const recordsOf = (...sids) => sids.flatMap((sid) => RECORDS.map((f) => (fs.existsSync(control(sid, f)) ? fs.readFileSync(control(sid, f), "utf8") : null)));

let pms = 0;
const B32 = "abcdefghijklmnopqrstuvwxyz234567";
const pmValue = (name = "PM-here", fields) => { const n = pms++; return Object.assign(PS.pm({ id: `pm-rt3326aa${B32[n >> 5]}${B32[n & 31]}`, name, objective: "theme" }), fields); };

function base(sid, tp) {
  C.plant(tp, "");
  const patch = (fn) => { const st = PS.raw(sid); fn(st); PS.writeRaw(sid, st); };
  const append = (rows) => fs.appendFileSync(tp, R.text(rows));
  return {
    sid, tp, patch, append, sfx: PS.suffix(sid),
    title: (name) => append([R.titleRow(sid, name)]),
    typed: (name) => append(R.typedRenameRows(sid, name, tick())),
    rename: (name, o) => append(R.renameRows(sid, name, Object.assign({ at: tick() }, o))),
  };
}

const located = (sid) => path.join(C.TBASE, "proj", `${sid}.jsonl`);

// upstream(titleOf, o) -> a session-upstream whose title is titleOf(its " sid-…" suffix). o: by ("hook": both records
// hold it; "user": they hold another name), own / shared (more fields of its records), pm, wait (it waits for o/r#7600,
// which the inheritance hands on), located (the transcript is found by sid only, not by the recorded path), untitled, bare (no title
// record: the hook never ran there).
function upstream(titleOf, o = {}) {
  setup();
  const sid = crypto.randomUUID();
  C.seedActive(sid);
  const u = base(sid, o.located ? located(sid) : path.join(C.SCRATCH, "up", `${sid}.jsonl`));
  u.patch((st) => {
    st.session_start_context = Object.assign({}, st.session_start_context, { transcript_path: o.located ? path.join(C.SCRATCH, "gone.jsonl") : u.tp });
    if (o.pm) st.pm = o.pm;
  });
  if (o.wait) {
    const r = PS.load("hooks/lib/session-wait/write.js").setWait(sid, [{ repo: "o/r", number: 7600 }], "pm-cli");
    assert.ok(r && r.ok, `fixture: setWait refused: ${JSON.stringify(r)}`);
  }
  u.name = titleOf(u.sfx);
  const last = o.by === "user" ? `r${u.sfx}` : u.name;
  if (!o.bare) {
    putShared(sid, Object.assign({ last_emitted: last }, o.shared));
    putOwn(sid, Object.assign({ last_emitted: last }, o.own));
  }
  if (!o.untitled) u.title(u.name);
  return u;
}

// downstream(o) -> this session: a state no step was recorded in, and its sessions entry. o: pm, entry (false: none; an
// object: its fields), stateless (no state file; its transcript is found by sid).
function downstream(o = {}) {
  setup();
  const sid = crypto.randomUUID();
  if (!o.stateless) C.seedDownstream(sid);
  const d = base(sid, o.stateless ? located(sid) : path.join(C.SCRATCH, "down", `${sid}.jsonl`));
  if (!o.stateless) {
    d.patch((st) => {
      st.session_start_context = Object.assign({}, st.session_start_context, { transcript_path: d.tp });
      if (o.pm) st.pm = o.pm;
    });
  }
  if (o.entry !== false) {
    fs.writeFileSync(path.join(CONFIG, "sessions", `${sid}.json`), JSON.stringify(Object.assign({ pid: 4242, sessionId: sid, name: "x", updatedAt: 1000, entrypoint: "claude-vscode" }, o.entry)));
  }
  return d;
}

// hook(d, prompt, env) -> the title hook's answer for one prompt of this session, without git or a tracker.
function hook(d, prompt, env) {
  const deps = { now: tick, fetchTitle: () => null, spawnSync: () => ({ status: 1, stdout: "", stderr: "" }) };
  const input = { session_id: d.sid, hook_event_name: "UserPromptSubmit", prompt, cwd: C.SCRATCH, transcript_path: d.tp, __origin: "https://github.com/o/r.git" };
  return withEnv(Object.assign({}, CAPABLE, env), () => C.mod("hooks/user-prompt-submit-issue-title/title.js").respond(input, deps));
}

// homeRepo() -> a repo in the scratch directory whose origin is o/r: from there, the CLI shows o/r#N as #N.
let home = null;
function homeRepo() {
  if (home) return home;
  const dir = fs.mkdtempSync(path.join(C.SCRATCH, "o-r-"));
  for (const args of [["init", "-q"], ["config", "core.hooksPath", "/dev/null"], ["remote", "add", "origin", "https://github.com/o/r.git"]]) {
    const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 20000 });
    assert.strictEqual(r.status, 0, `fixture: git ${args[0]}: ${r.stderr}`);
  }
  return (home = dir);
}

const spawn = (d, args, env, cwd) => {
  const run = C.spawnNode([C.CLI, ...args], Object.assign({ CLAUDE_CODE_SESSION_ID: d.sid }, CAPABLE, env), cwd);
  assert.strictEqual(run.status, 0, run.stderr);
  return C.parseOut(run);
};

// from(u, d, o) -> the `rename` field of `resume-session-detect --from <u>` run by session d. o: env, cwd (default: outside
// any repo), waits (this session must be waiting after it), inherit ("ok"; "failed" or "unattempted": its expected end).
function from(u, d, o = {}) {
  const view = spawn(d, ["--from", u.sid], o.env, o.cwd);
  const { attempted, ok } = view.inherit_result;
  const end = attempted ? (ok ? "ok" : "failed") : "unattempted";
  assert.strictEqual(end, o.inherit || "ok", `fixture: ${JSON.stringify(view.inherit_result)}`);
  if (o.waits) assert.ok(C.mod("hooks/workflow-state").readState(d.sid).session_wait, "fixture: this session waits for nothing after the inheritance");
  return view.rename;
}
// plain(d) -> the whole answer of `resume-session-detect` without arguments.
const plain = (d) => spawn(d, []);

// is(got, name, asked) — in VS Code, `rename` is the one tool call that gives the title (#3396).
const is = (got, name, asked) => assert.deepStrictEqual(got, { tool: "mcp__claude-vscode__renameSession", input: { name, isAskedFor: asked } });

const RESUME = PS.wrapped("resume-session", "--from x");

module.exports = { CAPABLE, tick, control, spawn, is, C, SN: C.mod("hooks/lib/session-name.js"), upstream, downstream, located, pmValue, putOwn, homeRepo, hook, from, plain, recordsOf, RESUME, R };
