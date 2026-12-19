"use strict";
// Fixture of tests/hooks/feature-2240-user-instructions.js (#2240 Change 4, #2731 rename). No case markers.
// setup() runs once after isolate(): hooks/ and bin/ are copied into a temp checkout so user-instructions.md
// never touches the real repo root; the check/verdict pair counts the checks of every case.
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { noNewFailures } = require("../../lib/case-verdict");
const { contextOf } = require("../../lib/hook-context");

const ROOT = path.join(__dirname, "..", "..", "..");
const HEADER = "[user-instructions]";
const MARK = "[user-instructions truncated at 4096 bytes]";
const UI_BODY = "UI-MARKER-2731 keep replies short.";
const show = (v) => (v === undefined ? "undefined" : JSON.stringify(v));
const count = (s, needle) => String(s).split(needle).length - 1;
function eq(got, want, what) {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what || "value"}: want=${show(want)} got=${show(got)}`);
}

function setup() {
  const F = { ROOT, HEADER, MARK, UI_BODY, show, count, eq, passed: 0, failed: 0 };
  F.TMP = fs.mkdtempSync(path.join(os.tmpdir(), "user-instr-"));
  F.CFG = path.join(F.TMP, "cfg");
  F.HOME = path.join(F.TMP, "home");
  F.PROJECT = path.join(F.TMP, "project");
  F.TRANSCRIPTS = path.join(F.TMP, "transcript-base");
  for (const d of [F.CFG, F.HOME, F.PROJECT, F.TRANSCRIPTS]) fs.mkdirSync(d);
  process.env.AGENTS_MAIN_ROOT = F.CFG;
  process.env.CLAUDE_TRANSCRIPT_BASE_DIR = F.TRANSCRIPTS;
  delete process.env.CONV_LANG;
  delete process.env.PLAN_LANG;
  F.COPY = path.join(F.TMP, "agents");
  // bin/ too: hooks/lib/confirm-gate/plan-gate.js requires bin/workflow/lib/next-step/gate-line.
  for (const d of ["hooks", "bin"]) fs.cpSync(path.join(ROOT, d), path.join(F.COPY, d), { recursive: true, filter: (src) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(src) });
  F.UI_FILE = path.join(F.COPY, "user-instructions.md");
  F.UI_LIB = path.join(F.COPY, "hooks", "lib", "user-instructions.js");

  F.check = (name, fn) => {
    let why = null;
    try {
      const r = fn();
      if (typeof r === "string") why = r;
    } catch (e) {
      why = e && e.message ? e.message : String(e);
    }
    if (why === null) {
      F.passed += 1;
      process.stdout.write(`PASS: ${name}\n`);
    } else {
      F.failed += 1;
      process.stdout.write(`FAIL: ${name} — ${why}\n`);
    }
  };
  // verdict(fn) -> the node:test body of one case: it fails when a check inside fn failed.
  F.verdict = (fn) => () => noNewFailures(() => F.failed, fn);
  // setFile(content) — null removes the file; otherwise writes it byte-exact.
  F.setFile = (content) => {
    fs.rmSync(F.UI_FILE, { force: true });
    if (content !== null) fs.writeFileSync(F.UI_FILE, content);
  };
  // inject() -> getUserInstructionsInjection() from a fresh load of the copied module.
  F.inject = () => {
    if (!fs.existsSync(F.UI_LIB)) throw new Error("hooks/lib/user-instructions.js does not exist");
    delete require.cache[require.resolve(F.UI_LIB)];
    return require(F.UI_LIB).getUserInstructionsInjection();
  };
  // run(hook, input, env) -> the hook's additionalContext ("" when it printed {}).
  F.run = (hook, input, env) => {
    const e = Object.assign({}, process.env, { HOME: F.HOME, USERPROFILE: F.HOME, CLAUDE_PROJECT_DIR: F.PROJECT, CONV_LANG: "japanese" }, env || {});
    const r = spawnSync(process.execPath, [path.join(F.COPY, "hooks", hook)], { input, cwd: F.PROJECT, env: e, encoding: "utf8", timeout: 90000 });
    if (r.error || r.status !== 0) throw new Error(`${hook} exit=${r.status} err=${r.error} stderr=${String(r.stderr).slice(0, 300)}`);
    const out = String(r.stdout).trim() || "{}";
    const ctx = contextOf(hook, JSON.parse(input).hook_event_name, out);
    if (ctx === "" && out !== "{}") throw new Error(`${hook} printed no context the model receives: ${out.slice(0, 300)}`);
    return ctx;
  };
  F.ev = (sid, name) => JSON.stringify({ session_id: sid, hook_event_name: name, source: "startup", prompt: "hi", cwd: F.PROJECT, transcript_path: path.join(F.TRANSCRIPTS, `${sid}.jsonl`) });

  // #2240 Change 1 helpers: markStep reads the approval gates from $AGENTS_MAIN_ROOT/.env, never process.env.
  fs.writeFileSync(path.join(F.CFG, ".env"), "CONFIRM_INTENT=off\nCONFIRM_OUTLINE=off\nCONFIRM_DETAIL=off\n");
  const PC_HOOK = path.join(ROOT, "hooks", "post-compact.js");
  F.S = require(path.join(ROOT, "hooks", "workflow-state", "state-io"));
  F.PLAN_HEAD = (l) => `Write planning artifacts (files under the plans directory) in ${l}.`;
  F.CONV_HEAD = (l) => `Respond to the user in ${l}.`;
  F.seed = (sid, statuses) => {
    F.S.writeState(sid, F.S.createInitialState(sid, { cwd: "/x", git_branch: "feature/x" }));
    F.S.markStep(sid, "workflow_init", "complete");
    for (const [step, status] of Object.entries(statuses || {})) F.S.markStep(sid, step, status);
  };
  F.DONE = { clarify_intent: "skipped", outline: "skipped", detail: "skipped" };
  // compact(sid, env) -> the additionalContext lines of one post-compact run (throws on a bad run).
  F.compact = (sid, env) => {
    const e = Object.assign({}, process.env, { HOME: F.HOME, USERPROFILE: F.HOME }, env || {});
    const r = spawnSync(process.execPath, [PC_HOOK], { input: JSON.stringify({ session_id: sid }), cwd: F.TMP, env: e, encoding: "utf8", timeout: 60000 });
    if (r.error || r.status !== 0) throw new Error(`hook exit=${r.status} err=${r.error} stderr=${String(r.stderr).slice(0, 300)}`);
    const j = JSON.parse(String(r.stdout).trim() || "{}");
    if (typeof j.additionalContext !== "string") throw new Error(`no additionalContext: ${String(r.stdout).slice(0, 300)}`);
    return j.additionalContext.split("\n");
  };
  F.planLines = (lines, l) => lines.filter((x) => x.startsWith(F.PLAN_HEAD(l)));
  return F;
}

module.exports = { ROOT, setup };
