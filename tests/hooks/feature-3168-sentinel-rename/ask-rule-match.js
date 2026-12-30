"use strict";
// Fragment of tests/hooks/feature-3168-sentinel-rename.js (#3262); register() is called from there after
// the caller's isolate() pinned WORKFLOW_STATE_DIR and WORKFLOW_PLANS_DIR.
// An ask-protected sentinel takes effect only in a form the permissions.ask row matches. A model of the
// Bash(...) rule matcher (tool name equality, `*` as a glob over the whole command) shows every form built
// from the SSOT acceptedForms is hit by an ask row. Forms no ask row hits (runInTerminal, runCommands,
// PowerShell) and the `&&` chain (the glob model cannot tell it apart, so only the hooks' refusal is
// asserted for it) leave workflow-mark's state unchanged, and workflow-gate blocks them with a pointer to
// the standalone Bash echo. Accepted forms ⊆ detected forms.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile, spawnSync } = require("node:child_process");
const { caseBegin, caseEnd } = require("../../lib/harness");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SSOT = "hooks/lib/sentinel-patterns/ask-protected.js";
const SETTINGS = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
const ASK_ROWS = SETTINGS.permissions.ask.filter((r) => r.includes("<<WORKFLOW_"));
const PAUSE = 'echo "<<WORKFLOW_NEXT_STEP_PAUSE: probe pause>>"';

function need(rel, name) {
  let mod;
  try {
    mod = require(path.join(ROOT, rel));
  } catch (e) {
    assert.fail(`${rel} is not loadable (not implemented yet?): ${e.message.split("\n")[0]}`);
  }
  assert.ok(mod && mod[name] !== undefined, `${rel} must export ${name}`);
  return mod[name];
}
// ruleMatches("Bash(pattern)", tool, command) — tool equality plus a whole-command glob.
function ruleMatches(rule, tool, command) {
  const m = rule.match(/^([A-Za-z]+)\((.*)\)$/s);
  if (!m || m[1] !== tool || typeof command !== "string") return false;
  const re = new RegExp(`^${m[2].split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "s");
  return re.test(command);
}
const askHit = (tool, command) => ASK_ROWS.some((r) => ruleMatches(r, tool, command));
// invocation(entry, form) — the concrete call an accepted form describes.
function invocation(entry, form) {
  const name = String(entry.name).replace(/^WORKFLOW_/, "") + (entry.prefix ? "run_tests" : "");
  assert.strictEqual(form.shape, "standalone-echo", `${entry.name}: unknown shape ${form.shape}`);
  return [form.tool, { command: `echo "<<WORKFLOW_${name}: the user approved this probe>>"` }];
}

const MARK_ROWS = [
  ["user_verification", 'echo "<<WORKFLOW_USER_VERIFIED: the change was verified in the app>>"'],
  ["clarify_intent", 'echo "<<WORKFLOW_CLARIFY_INTENT_NOT_NEEDED: the issue body is already precise>>"'],
  ["review_security", 'echo "<<WORKFLOW_REVIEW_SECURITY_NOT_NEEDED: docs only change no code>>"'],
  ["outline", 'echo "<<WORKFLOW_CONFIRM_INTENT: the user approved the intent>>"'],
];
const FORMS = {
  chain: (c) => ["Bash", { command: `${PAUSE} && ${c}` }],
  runInTerminal: (c) => ["runInTerminal", { command: c }],
  runCommands: (c) => ["runCommands", { commands: [c] }],
  runCommandsPair: (c) => ["runCommands", { commands: [PAUSE, c] }],
  PowerShell: (c) => ["PowerShell", { command: c }],
};

function register() {
  delete process.env.CLAUDE_CODE_SESSION_ID;
  const F = require("../feature-2852-reset-allowance/fixture");
  const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3262r-"));
  fs.mkdirSync(path.join(SCRATCH, "transcripts"));
  after(() => fs.rmSync(SCRATCH, { recursive: true, force: true }));
  const hook = (file, payload) => {
    const env = { ...process.env, CLAUDE_TRANSCRIPT_BASE_DIR: path.join(SCRATCH, "transcripts") };
    delete env.CLAUDE_CODE_SESSION_ID;
    const r = spawnSync(process.execPath, [path.join(ROOT, "hooks", file)], {
      input: JSON.stringify(payload), encoding: "utf8", cwd: SCRATCH, env, timeout: 60000,
    });
    let out = {};
    try { out = JSON.parse(r.stdout || "{}"); } catch (_) { out = {}; }
    return { rc: r.status, out, stdout: r.stdout || "", stderr: r.stderr || "" };
  };
  let n = 0;
  const seeded = (step) => {
    const sid = `f3262r-${step}-${++n}`;
    F.seed(sid, F.completeRange("workflow_init", step));
    return sid;
  };

  caseBegin("permission-rule-model-self-check", "settings.json");
  test("#3262 the rule model matches the standalone Bash echo and misses other tool names", () => {
    const uv = 'echo "<<WORKFLOW_USER_VERIFIED: verified in the app>>"';
    assert.strictEqual(askHit("Bash", uv), true, "Bash standalone hits the ask row");
    assert.strictEqual(askHit("runInTerminal", uv), false);
    assert.strictEqual(askHit("PowerShell", uv), false);
    assert.strictEqual(askHit("Bash", "git status"), false);
    assert.strictEqual(askHit("Bash", 'echo "<<WORKFLOW_REENTRY_APPROVED_run_tests: step=run_tests ok>>"'), true);
  });
  caseEnd();

  caseBegin("accepted-forms-hit-an-ask-row", "hooks/lib/sentinel-patterns/ask-protected.js");
  test("#3262 every SSOT accepted form is hit by an ask row and is accepted and detected by the SSOT", () => {
    const entries = [].concat(Object.values(need(SSOT, "ASK_PROTECTED")));
    const violation = need(SSOT, "acceptedFormViolation");
    const namesIn = need(SSOT, "askProtectedNamesIn");
    assert.strictEqual(entries.length, 24);
    for (const e of entries) {
      for (const form of e.acceptedForms) {
        const [tool, input] = invocation(e, form);
        assert.ok(askHit(tool, input.command), `${e.name}: no ask row hits ${tool} ${input.command}`);
        assert.ok(!violation(tool, input), `${e.name}: accepted form is reported as a violation`);
        assert.ok([...namesIn(input.command)].length > 0, `${e.name}: accepted form is not detected`);
      }
    }
  });
  caseEnd();

  caseBegin("mark-applies-standalone-bash", "hooks/workflow-mark.js");
  test("#3262 control: the standalone Bash echo still changes workflow-mark state", () => {
    for (const [step, cmd] of MARK_ROWS) {
      const sid = seeded(step);
      const before = JSON.stringify(F.raw(sid).events);
      hook("workflow-mark.js", { tool_name: "Bash", tool_input: { command: cmd }, session_id: sid, tool_response: { exit_code: 0 } });
      assert.notStrictEqual(JSON.stringify(F.raw(sid).events), before, `${step}: standalone Bash applied`);
    }
  });
  caseEnd();

  caseBegin("mark-ignores-unasked-forms", "hooks/workflow-mark.js");
  test("#3262 a form no ask row hits (or a && chain) leaves workflow-mark state unchanged", () => {
    const changed = [];
    for (const [step, cmd] of MARK_ROWS) {
      for (const [label, form] of Object.entries(FORMS)) {
        const [tool, input] = form(cmd);
        if (label !== "chain") assert.strictEqual(askHit(tool, (input.commands || [input.command]).join("\n")), false, label);
        const sid = seeded(step);
        const before = JSON.stringify(F.raw(sid).events);
        hook("workflow-mark.js", { tool_name: tool, tool_input: input, session_id: sid, tool_response: { exit_code: 0 } });
        if (JSON.stringify(F.raw(sid).events) !== before) changed.push(`${step}/${label}`);
      }
    }
    assert.deepStrictEqual(changed, [], "state changed by a form the ask row does not cover");
  });
  caseEnd();

  // Async spawns: one workflow-mark process per SSOT entry per form, run 8 at a time.
  const markAsync = (tool, input, sid) => new Promise((resolve) => {
    const env = { ...process.env, CLAUDE_TRANSCRIPT_BASE_DIR: path.join(SCRATCH, "transcripts") };
    delete env.CLAUDE_CODE_SESSION_ID;
    const child = execFile(process.execPath, [path.join(ROOT, "hooks", "workflow-mark.js")],
      { encoding: "utf8", cwd: SCRATCH, env, timeout: 60000 },
      (err, stdout, stderr) => resolve({ rc: err ? err.code : 0, text: `${stdout}${stderr}` }));
    child.stdin.end(JSON.stringify({
      tool_name: tool, tool_input: input, session_id: sid, tool_use_id: `t-${sid}`, tool_response: { exit_code: 0 },
    }));
  });
  const pooled = async (items, work) => {
    const queue = [...items];
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (queue.length) await work(queue.shift());
    }));
  };
  // The session's state events plus every file it owns (override markers, control records), receipts aside.
  const snapshot = (sid) => {
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true })
      .flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
    const files = [process.env.WORKFLOW_STATE_DIR, process.env.WORKFLOW_PLANS_DIR].flatMap(walk)
      .filter((f) => f.includes(sid) && !f.endsWith("sentinel-receipts.jsonl") && !f.endsWith(`${sid}.json`));
    return JSON.stringify([F.raw(sid).events, files.sort()]);
  };
  const ssotRows = () => [].concat(Object.values(need(SSOT, "ASK_PROTECTED"))).map((e) => {
    const [, input] = invocation(e, e.acceptedForms[0]);
    return { name: e.name, cmd: input.command };
  });

  caseBegin("mark-dispatches-standalone-bash-all-ssot-entries", "hooks/workflow-mark.js");
  test("#3262 control: every SSOT entry's standalone Bash echo reaches a workflow-mark handler", async () => {
    const rows = ssotRows();
    assert.strictEqual(rows.length, 24);
    const refused = [];
    const effective = [];
    await pooled(rows, async ({ name, cmd }) => {
      const sid = seeded("user_verification");
      const before = snapshot(sid);
      const r = await markAsync("Bash", { command: cmd }, sid);
      // A handler may still reject the probe body; the form check and the dispatch loop must not.
      if (/is ask-protected|no handler for this sentinel/.test(r.text)) refused.push(`${name}: ${r.text.slice(0, 160)}`);
      if (snapshot(sid) !== before) effective.push(name);
    });
    assert.deepStrictEqual(refused, [], "the accepted form did not reach a handler");
    for (const name of ["USER_VERIFIED", "ENFORCE_WORKFLOW_OFF", "ISSUE_CLOSE_VERIFIED", "CONFIRM_DETAIL"]) {
      assert.ok(effective.includes(name), `${name}: the snapshot sees no effect, so "unchanged" would be vacuous`);
    }
  });
  caseEnd();

  caseBegin("mark-ignores-unasked-forms-all-ssot-entries", "hooks/workflow-mark.js");
  test("#3262 every SSOT entry: a form no ask row hits (or a && chain) leaves the session unchanged", async () => {
    const jobs = ssotRows().flatMap((row) => Object.entries(FORMS).map(([label, form]) => ({ ...row, label, form })));
    assert.strictEqual(jobs.length, 24 * Object.keys(FORMS).length);
    const misses = [];
    await pooled(jobs, async ({ name, cmd, label, form }) => {
      const [tool, input] = form(cmd);
      if (label !== "chain") assert.strictEqual(askHit(tool, (input.commands || [input.command]).join("\n")), false, label);
      const sid = seeded("user_verification");
      const before = snapshot(sid);
      const r = await markAsync(tool, input, sid);
      if (snapshot(sid) !== before) misses.push(`${name}/${label}: changed`);
      // PowerShell is not a command tool: workflow-mark exits before judging it. The others must be
      // refused by the form check, not by a handler's own body validation.
      const expected = tool === "PowerShell"
        ? r.rc === 0 && r.text.trim() === "{}"
        : r.text.includes("is ask-protected") && r.text.includes("NOT applied");
      if (!expected) misses.push(`${name}/${label}: rc=${r.rc} ${r.text.slice(0, 160)}`);
    });
    assert.deepStrictEqual(misses.sort(), []);
  });
  caseEnd();

  caseBegin("gate-blocks-unasked-forms", "hooks/workflow-gate.js");
  test("#3262 workflow-gate blocks the unasked forms and points at the standalone Bash echo", () => {
    const ROWS = [
      ["clarify_intent", 'echo "<<WORKFLOW_CLARIFY_INTENT_NOT_NEEDED: the issue body is already precise>>"'],
      ["review_security", 'echo "<<WORKFLOW_REVIEW_SECURITY_NOT_NEEDED: docs only change no code>>"'],
    ];
    const misses = [];
    for (const [step, cmd] of ROWS) {
      for (const [label, form] of Object.entries(FORMS)) {
        if (label === "PowerShell") continue; // workflow-gate's matcher has no PowerShell
        const [tool, input] = form(cmd);
        const r = hook("workflow-gate.js", { tool_name: tool, tool_input: input, session_id: seeded(step), cwd: SCRATCH });
        const reason = String(r.out.reason || "");
        if (r.out.decision !== "block" || !/Bash/.test(reason) || !/standalone|\u5358\u72ec/.test(reason)) {
          misses.push(`${step}/${label}: ${r.out.decision || "none"} ${reason.slice(0, 120)}`);
        }
      }
    }
    assert.deepStrictEqual(misses, [], "forms not blocked with the standalone-Bash pointer");
  });
  caseEnd();
}

module.exports = { register };
