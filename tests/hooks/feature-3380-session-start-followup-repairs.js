"use strict";
// Tests: hooks/session-start-followup.js, hooks/lib/temporary-migrations/legacy-session-id-relay-purge.js, hooks/lib/settings-drift.js, hooks/lib/shell-snapshot-repair.js, hooks/lib/hook-deadline.js, hooks/workflow-state/state-io/zombie-cleanup.js
// Tags: TL2, scope:issue-specific, issue-3380, issue-1091, issue-846, issue-2264, session-start, session-id, settings, drift, shell-snapshot, windows-path, deadline
// #3380: the repairs of the second SessionStart hook: relay lines (#1091), settings drift (#846, #2264), Windows-form
// snapshots, and the sweep of stale state files.
// The modules behind them keep their own tests; these cases run the real hook over a fixture home.
// TL3 gap (what this test does NOT catch):
// - a live SessionStart running the hook through the settings.json registration, with a CLAUDE_ENV_FILE of its own
// Closest-to-action mitigation: tests/hooks/TL3-hook-session-start.sh registers the hook for a live session.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3380-fr-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 }); });

const F = require("./feature-3380-session-start-split/fixture");
const HOOK = path.join(F.ROOT, F.LATER);
const REPO = F.makeRepo(path.join(TMP, "repo"));
let seq = 0;
const world = () => F.world(TMP, REPO);
const preload = (body) => {
  const p = path.join(TMP, `preload-${++seq}.js`);
  fs.writeFileSync(p, body);
  return `--require ${F.fwd(p)}`;
};

// hook(w, input, env, file) -> the second hook over w's home; a nested SessionStart context is always required.
function hook(w, input, env, file = HOOK) {
  const t0 = Date.now();
  const done = cp.spawnSync(process.execPath, [file], {
    cwd: REPO, env: { ...w.env, ...env }, input: JSON.stringify({ hook_event_name: "SessionStart", ...input }), encoding: "utf8", timeout: 30000,
  });
  const ms = Date.now() - t0;
  assert.strictEqual(done.status, 0, `exit=${done.status}: ${String(done.stderr).slice(0, 500)}`);
  const out = JSON.parse(done.stdout);
  assert.deepStrictEqual([out.hookSpecificOutput.hookEventName, typeof out.hookSpecificOutput.additionalContext], ["SessionStart", "string"]);
  return { ctx: out.hookSpecificOutput.additionalContext, ms };
}
const started = (w, source, over, env) => hook(w, { session_id: F.newSid(), source, ...over }, env);

caseBegin("relay-lines-in-the-env-file", "hooks/session-start-followup.js");
const STALE = "CLAUDE_SESSION_ID=stale-1\nexport KEEP_ME=1\nCLAUDE_SESSION_ID=stale-2\n";
const RELAY = [
  ["every relay line goes and the rest stays", STALE, { session_id: "test-sid" }, "export KEEP_ME=1\n"],
  ["no session_id field: purged all the same", STALE, {}, "export KEEP_ME=1\n"],
  ["an empty session_id: purged all the same", STALE, { session_id: "" }, "export KEEP_ME=1\n"],
  ["an empty env file stays empty", "", { session_id: "test-sid" }, ""],
  ["a missing env file is not created", null, { session_id: "test-sid" }, null],
];
for (const [label, before, input, want] of RELAY) {
  test(label, () => {
    const w = world();
    const file = path.join(w.base, "session.env");
    if (before !== null) fs.writeFileSync(file, before);
    hook(w, input, { CLAUDE_ENV_FILE: file });
    assert.strictEqual(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null, want);
  });
}
test("no CLAUDE_ENV_FILE: the hook still answers", () => { hook(world(), { session_id: "test-sid" }); });
test("an env file that cannot be written: the hook still answers and the file is unchanged", () => {
  const w = world();
  const file = path.join(w.base, "session.env");
  fs.writeFileSync(file, STALE);
  const reached = path.join(w.base, "write-refused");
  const refuse = preload(`const fs = require("fs");
const real = fs.writeFileSync;
fs.writeFileSync = function (p, ...rest) {
  if (!String(p).endsWith("session.env")) return real.call(fs, p, ...rest);
  real.call(fs, ${JSON.stringify(reached)}, "x");
  throw Object.assign(new Error("EACCES: injected"), { code: "EACCES" });
};
`);
  hook(w, { session_id: "test-sid" }, { CLAUDE_ENV_FILE: file, NODE_OPTIONS: refuse });
  assert.strictEqual(fs.existsSync(reached), true, "fixture: the purge tried to write");
  assert.strictEqual(fs.readFileSync(file, "utf8"), STALE);
});
caseEnd();

caseBegin("settings-drift-notice", "hooks/session-start-followup.js");
const settingsOf = (w) => path.join(w.home, ".claude", "settings.json");
const DRIFT = /settings\.json drift detected|out of sync|assembler stale/i;
test("a stale settings.json is reported and left as it is", () => {
  const w = world();
  fs.writeFileSync(settingsOf(w), "{}\n");
  assert.match(started(w, "startup").ctx, /drift|settings\.json|out of sync|assemble-settings/i);
  assert.strictEqual(fs.readFileSync(settingsOf(w), "utf8"), "{}\n");
});
test("a freshly assembled settings.json is not reported", () => {
  const w = world();
  const done = cp.spawnSync(process.execPath, [path.join(F.ROOT, "install", "assemble-settings.js")], { env: w.env, encoding: "utf8", timeout: 30000 });
  assert.ok(fs.existsSync(settingsOf(w)), `fixture: assembled: ${done.stderr}`);
  assert.doesNotMatch(started(w, "startup").ctx, DRIFT);
});
caseEnd();

caseBegin("broken-allow-list-is-not-a-settings-finding", "hooks/session-start-followup.js");
// #2264: the allow list feeds bash-guard, not the deployed settings, so its breakage is nothing to report here.
// The hook runs from a copied tree: the settings it compares against are the ones beside its own file.
const BASE_RULE = "Bash(base-hand-written *)";
const EXT_RULE = "Bash(ext-hand-written *)";
const rules = (...allow) => `${JSON.stringify({ permissions: { allow } })}\n`;
const GENERATOR = /gen-settings-allow|generator/i;
let copied = null;
function brokenListTree() {
  if (copied) return copied;
  copied = path.join(TMP, "copied-tree");
  for (const d of ["hooks", "bin", "install"]) fs.cpSync(path.join(F.ROOT, d), path.join(copied, d), { recursive: true });
  const list = path.join(copied, "install", "settings-allow-commands.txt");
  fs.rmSync(list);
  fs.mkdirSync(list);
  fs.writeFileSync(path.join(copied, "settings.json"), rules(BASE_RULE));
  fs.writeFileSync(path.join(copied, "settings-extension.json"), rules(EXT_RULE));
  return copied;
}
for (const [label, deployed, reported] of [
  ["a base rule missing from the deployed file is still reported, so the check ran", [EXT_RULE], true],
  ["nothing drifted: no settings notice at all", [BASE_RULE, EXT_RULE], false],
]) {
  test(`${label}, with no generator warning`, () => {
    const w = world();
    fs.writeFileSync(settingsOf(w), rules(...deployed));
    const { ctx } = hook(w, { session_id: F.newSid(), source: "startup" }, {}, path.join(brokenListTree(), F.LATER));
    assert.deepStrictEqual([/settings\.json drift detected/.test(ctx), GENERATOR.test(ctx)], [reported, false], ctx);
  });
}
caseEnd();

caseBegin("stale-state-sweep", "hooks/session-start-followup.js");
// idleState(w, days) -> a state file whose creation and only event are that many days old.
function idleState(w, days) {
  const sid = F.newSid();
  const at = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  fs.writeFileSync(F.statePath(w, sid), JSON.stringify({
    version: 2, session_id: sid, created_at: at, current: { steps: {} },
    events: [{ seq: 1, at, kind: "step_status", step: "run_tests", status: "in_progress", provenance: "observed", origin: "test-fixture" }],
  }));
  return sid;
}
test("one run removes the state idle for 40 days and keeps the one idle for 3", () => {
  const w = world();
  const [old, recent] = [idleState(w, 40), idleState(w, 3)];
  started(w, "startup");
  assert.deepStrictEqual([F.hasState(w, old), F.hasState(w, recent)], [false, true]);
});
test("no state directory at all: the hook still answers and leaves no state file", () => {
  const w = world();
  fs.rmdirSync(w.state);
  const sid = F.newSid();
  hook(w, { session_id: sid, source: "startup" });
  assert.strictEqual(F.hasState(w, sid), false);
});
caseEnd();

const WIN = "C:\\Windows\\System32;C:\\Windows";
// Node re-derives %ProgramFiles% at process start, so the last cygpath candidate is hidden in the hook itself.
const HIDE_CYGPATH = `const fs = require("fs");
const real = fs.existsSync;
fs.existsSync = (p) => (/[\\\\/]cygpath(\\.exe)?$/i.test(String(p)) ? false : real(p));
`;
const HAS_CYGPATH = require(path.join(F.ROOT, "hooks", "lib", "cygpath-locate.js")).resolveCygpath() !== null;

// snapshot(w, ageMs, tag, value) -> one shell snapshot whose name says it is ageMs old.
function snapshot(w, ageMs, tag, value) {
  const dir = path.join(w.home, ".claude", "shell-snapshots");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `snapshot-bash-${Date.now() - ageMs}-${tag}.sh`);
  fs.writeFileSync(file, ["# Snapshot file", "unalias -a 2>/dev/null || true", "shopt -s expand_aliases", `export PATH='${value}'`, "alias ll='ls -l'", ""].join("\n"));
  return file;
}
const read = (file) => fs.readFileSync(file, "utf8");
const reachesCore = (file) => /^export PATH='(.*)'$/m.exec(read(file))[1].split(":").some((e) => /^\/(usr\/)?bin\/?$/.test(e));
const snapshotLines = (r) => r.ctx.split("\n").filter((l) => /snapshot|PATH has been repaired/i.test(l)).join("\n");
const noCygpath = (w) => ({
  PATH: path.join(w.base, "empty"), Path: path.join(w.base, "empty"),
  CLAUDE_CODE_GIT_BASH_PATH: path.join(w.base, "empty", "bash.exe"), NODE_OPTIONS: preload(HIDE_CYGPATH),
});

caseBegin("windows-form-shell-snapshots", "hooks/session-start-followup.js");
for (const [source, likely] of [["startup", false], ["compact", true]]) {
  test(`${source}: a Windows-form snapshot is repaired with a neutral warning`, { skip: !HAS_CYGPATH && "needs a real cygpath" }, () => {
    const w = world();
    const file = snapshot(w, 60000, "wf", WIN);
    const lines = snapshotLines(started(w, source));
    assert.strictEqual(reachesCore(file), true, read(file));
    assert.match(lines, /WARNING/);
    assert.match(lines, /PATH has been repaired/);
    assert.doesNotMatch(lines, /exited with code 127|exiting 127|previous command|re-run/);
    assert.strictEqual(/likely this session/i.test(lines), likely, lines);
  });
}
test("compact repairs a snapshot older than the session's own transcript", { skip: !HAS_CYGPATH && "needs a real cygpath" }, () => {
  const w = world();
  const sid = F.newSid();
  const at = new Date().toISOString();
  fs.writeFileSync(F.transcript(w, sid), `${JSON.stringify({ type: "user", timestamp: at })}\n`);
  const file = snapshot(w, 600000, "other", WIN);
  hook(w, { session_id: sid, source: "compact", transcript_path: F.transcript(w, sid) });
  assert.strictEqual(reachesCore(file), true, read(file));
});
test("unrepairable snapshots are counted with the reason and the advice, and stay byte-identical", () => {
  const w = world();
  const files = [snapshot(w, 120000, "u1", "C:\\a;relative\\dir"), snapshot(w, 110000, "u2", "C:\\repo\\dotfiles/bin:/c/x")];
  const before = files.map(read);
  const lines = snapshotLines(started(w, "startup"));
  assert.deepStrictEqual(files.map(read), before);
  for (const want of [/WARNING/, /windows-unrepairable/, /(^|[^0-9])2 snapshot/im, /restart/i, /\/sweep-shell-snapshots --dry-run/]) assert.match(lines, want);
  assert.doesNotMatch(lines, /will be deleted|will delete/i);
});
test("no cygpath: the snapshot is named as not rewritten and stays byte-identical", () => {
  const w = world();
  const file = snapshot(w, 60000, "nocyg", WIN);
  const before = read(file);
  const lines = snapshotLines(started(w, "startup", {}, noCygpath(w)));
  assert.strictEqual(read(file), before);
  assert.ok(lines.includes("WARNING (shell snapshot): 1 snapshot(s) not rewritten (windows-form, cygpath-unavailable)"), lines);
  assert.ok(lines.includes(path.basename(file)), lines);
  assert.doesNotMatch(lines, /PATH has been repaired|exited with code 127/);
});
test("healthy snapshots: silent and byte-identical", () => {
  const w = world();
  const mixed = "/c/WINDOWS/System32/OpenSSH:/mingw64/bin:/usr/bin:/bin:C:\\repo\\dotfiles/bin:/x";
  const files = [snapshot(w, 60000, "h1", mixed), snapshot(w, 50000, "h2", "/usr/bin:/bin")];
  const before = files.map(read);
  assert.strictEqual(snapshotLines(started(w, "startup")), "");
  assert.deepStrictEqual(files.map(read), before);
});
test("a repair module that throws: the hook still answers", () => {
  const w = world();
  snapshot(w, 60000, "thr", WIN);
  const reached = path.join(w.base, "repair-reached");
  started(w, "startup", {}, { NODE_OPTIONS: preload(`const M = require("module");
const fs = require("fs");
const real = M._load;
M._load = function (request, ...rest) {
  if (!/(^|[\\\\/])shell-snapshot-repair(\\.js)?$/.test(String(request))) return real.call(this, request, ...rest);
  return new Proxy({}, { get: () => () => {
    fs.writeFileSync(${JSON.stringify(reached)}, "x");
    throw new Error("injected failure");
  } });
};
`) });
  assert.strictEqual(fs.existsSync(reached), true, "the hook called the repair module");
});
caseEnd();

caseBegin("twenty-snapshots-stay-inside-the-deadline", "hooks/session-start-followup.js");
// 5000 ms hook timeout - 700 ms safety margin + 300 ms for the process itself.
test("20 Windows-form snapshots: the hook answers within 4600 ms", () => {
  const w = world();
  for (let i = 0; i < 20; i++) snapshot(w, 60000 + i * 1000, `rt${i}`, WIN);
  const r = started(w, "startup");
  assert.ok(r.ms <= 4600, `the hook took ${r.ms} ms`);
});
caseEnd();
