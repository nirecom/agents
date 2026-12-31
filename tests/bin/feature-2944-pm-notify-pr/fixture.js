"use strict";
// Shared fixture of tests/bin/feature-2944-pm-notify-pr.js and tests/bin/feature-2944-pm-completion.js. No case markers.
// Requires the caller's isolate() first. Puts ./fake-gh.js before the shared fake gh on this process's PATH.
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");
const X = require("../../lib/pm-s3-fixture");
const { P, G } = X;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pm-2944-"));
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); delete process.env.PM2944_PRS; });
const bin = path.join(tmp, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "gh"), `#!/bin/bash\nexec node '${P.fwd(path.join(__dirname, "fake-gh.js"))}' "$@"\n`, { mode: 0o755 });
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
process.env.PM2944_PRS = path.join(tmp, "prs.json");
process.chdir(X.F.home);

// forge({issues, prs, links}) — what the fake gh answers from now on; an issue value is its state.
function forge(o = {}) {
  const map = {};
  for (const [k, state] of Object.entries(o.issues || {})) map[k] = { parent: null, labels: [], state };
  G.setMap(map);
  fs.writeFileSync(process.env.PM2944_PRS, JSON.stringify({ prs: o.prs || {}, links: o.links || {} }));
}
forge();

let n = 0;
const sid = () => P.uuid(0x29440300 + (++n));
const wf = () => { const s = sid(); P.seedState(s); return s; };
const B32 = "abcdefghijklmnopqrstuvwxyz234567";
// pmFor(num) -> {sid, id} of a fresh PM that holds o/r#num.
function pmFor(num) {
  const s = sid();
  const id = `pm-cccccccc${B32[(n >> 5) & 31]}${B32[n & 31]}`;
  P.seedPm(s, P.pm({ id, name: `PM-c${n}`, issues: [num] }));
  return { sid: s, id };
}

// run(argv, sid?) -> X.notify's shape from bin/lib/pm-notify/cli.js main, in this process (the exit code, stdout
// and the text main hands to deps.err; use X.notify where the real stderr matters).
function run(argv, s) {
  let out = "";
  let err = "";
  if (s) process.env.CLAUDE_CODE_SESSION_ID = s;
  let code;
  try {
    code = P.load("bin/lib/pm-notify/cli.js").main(argv, { out: (t) => { out += t; }, err: (t) => { err += t; } });
  } finally { delete process.env.CLAUDE_CODE_SESSION_ID; }
  const lines = out.split(/\r?\n/).filter(Boolean);
  const kv = {};
  for (const l of lines) { const m = /^([A-Z_]+)=(.*)$/.exec(l); if (m) kv[m[1]] = m[2]; }
  return { code, out, err, kv, lines };
}
const brief = (r) => JSON.stringify({ code: r.code, out: r.out, err: r.err });
const ok = (r) => { assert.strictEqual(r.code, 0, brief(r)); return r; };

const record = (s, point, issue, pr) => ok(run(["record", "--point", point, "--issue", issue].concat(pr ? ["--pr", pr] : []), s));
const next = (s) => ok(run(["next"], s));
const settle = (s, id, result) => ok(run(["settle", "--id", id, "--result", result], s));
const noteOf = (s, id) => X.notes(s).find((e) => e.id === id);
// putNotes(s, notes) — replaces the state's pm_notifications as an older or later record would have left them.
function putNotes(s, notes) { const st = P.raw(s); st.pm_notifications = notes; P.writeRaw(s, st); }
// bodyOf(r) -> the lines between MESSAGE_BEGIN and MESSAGE_END of a next answer; fails when the pair is not there once.
function bodyOf(r) {
  const from = r.lines.indexOf("MESSAGE_BEGIN");
  const to = r.lines.indexOf("MESSAGE_END");
  assert.ok(from >= 0 && to > from + 1, `no message between MESSAGE_BEGIN and MESSAGE_END: ${brief(r)}`);
  assert.strictEqual(r.lines.filter((l) => l === "MESSAGE_END").length, 1, brief(r));
  return r.lines.slice(from + 1, to);
}

const prUrl = (key) => `https://github.com/${key.replace("#", "/pull/")}`;
const controlDir = (s) => P.load("hooks/workflow-state/state-io/control-dir.js").sessionControlDir(s, { forWrite: true });
const envFile = (s) => path.join(controlDir(s), "final-report-env.json");

let copies = 0;
// notesCopy(items) -> the path of a fresh notes backup holding items as its NextTasks (each a full entry text).
function notesCopy(items) {
  const dir = path.join(tmp, `notes-${++copies}`);
  fs.mkdirSync(dir);
  const file = path.join(dir, "WORKTREE_NOTES.md");
  fs.writeFileSync(file, notesText(items));
  return file;
}
// A terminal marker (disposed, promoted) counts only at the end of the line, so severity goes before it.
const entryOf = (t) => `- ${t.replace(/( <!-- .*)?$/, " <!-- severity: medium -->$1")}\n`;
const notesText = (items) => `# Notes\n\n## BugsFound\n\n## NextTasks\n${items.map(entryOf).join("")}\n## RelatedTasks\n`;

// report(s, o) — writes the completion report record of the current round with the script /worktree-end runs.
// o: pr ("owner/repo#N" or ""), title, state, notes (path), siblings (["owner/repo#N"]).
function report(s, o = {}) {
  const siblings = (o.siblings || []).map((k) => ({ repo: k.split("#")[0], worktree_path: "", pr_number: k.split("#")[1], merge_sha: "" }));
  const env = Object.assign({}, process.env, {
    PR_URL: o.pr ? prUrl(o.pr) : "", PR_NUMBER: o.pr ? o.pr.split("#")[1] : "", PR_TITLE: o.title || "fixture title",
    PR_STATE: o.state || "MERGED", BRANCH: "feature/fixture", NOTES_BACKUP_PATH: o.notes === undefined ? "" : o.notes,
    SIBLING_REPOS_JSON: siblings.length > 0 ? JSON.stringify(siblings) : "",
  });
  const r = cp.spawnSync(process.execPath, [path.join(P.ROOT, "skills", "worktree-end", "scripts", "write-env-json.js"), envFile(s)], { env, encoding: "utf8", timeout: 30000 });
  assert.strictEqual(r.status, 0, r.stderr);
}

// nextCycle(s) — completes the round and starts the next one: the record moves to cycle-archive/<n>/.
function nextCycle(s) {
  P.io().markStep(s, "final_report", "complete", {}, { provenance: "declared", origin: "fixture" });
  assert.strictEqual(P.load("hooks/workflow-state/cycle-state.js").closeCycleIfFinished(s, "reinit-entry"), true, "the cycle was not closed");
  assert.ok(!fs.existsSync(envFile(s)), "the record was not archived");
}

module.exports = {
  X, P, G, tmp, forge, sid, wf, pmFor, run, brief, ok, record, next, settle, noteOf, putNotes, bodyOf, prUrl,
  controlDir, envFile, notesCopy, notesText, report, nextCycle,
};
