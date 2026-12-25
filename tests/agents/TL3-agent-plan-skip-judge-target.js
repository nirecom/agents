"use strict";
// Tests: agents/plan-skip-judge.md, hooks/lib/jev/two-stage/jev-input.js, skills/_shared/judge-plan-skip.md, bin/workflow/lib/jev-skip-adapter/answer.js
// Tags: TL3, claude-e2e, agents, jev, plan-skip-judge, judgment-header, answer-file, test-lang-exception:e2e, scope:issue-specific, pwsh-not-required
// A real plan-skip-judge answers the checklist the Jev input header's `target` names. Fixture: the
// shape of ticket 14060103a3801e1e (outline-skip, stage complexity, intent only), built by the
// production buildJevInput with the judgment header; the prompt names no target, as JJ-2 does.
// TL3 gap: the TL2 runners (tests/hooks/feature-2985-jev-judgment-header.js and
// tests/agents/feature-2985-judge-header-contract.js) cannot show a real model picking the so_*
// checklist from the header; this run shows it for one fixture and one sample, with `claude -p`
// and the agent body as system prompt standing in for the live host's Agent-tool dispatch.
const { caseBegin, caseEnd, isolate, tl3Enabled } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");
const { spawnSyncTl3 } = require("../lib/tl3-claude");

const REPO = path.resolve(__dirname, "..", "..");
const SID = "14060103-0000-4000-8000-000000002985";
const TID = "14060103a3801e1e";

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "tl3-psj-target-"));
const savedAgentsState = process.env.AGENTS_STATE_DIR;
process.env.AGENTS_STATE_DIR = path.join(ROOT, "state");
after(() => {
  if (savedAgentsState === undefined) delete process.env.AGENTS_STATE_DIR;
  else process.env.AGENTS_STATE_DIR = savedAgentsState;
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const hasClaude = () => {
  const p = spawnSync("claude", ["--version"], { encoding: "utf8", timeout: 30000 });
  return !p.error && p.status === 0;
};
const TL3_SKIP = !tl3Enabled() || !hasClaude();

// The agent definition's body (frontmatter removed): the system prompt of the run.
function agentBody() {
  const text = fs.readFileSync(path.join(REPO, "agents", "plan-skip-judge.md"), "utf8").replace(/\r\n/g, "\n");
  return text.replace(/^---\n[\s\S]*?\n---\n/, "");
}

// The 14060103a3801e1e shape: intent and issue body only, the task leaves room for a detail stage.
function writePlans() {
  const plans = process.env.WORKFLOW_PLANS_DIR;
  fs.writeFileSync(path.join(plans, `${SID}-intent.md`), [
    "# Intent", "",
    "## Goal", "",
    "Show the skip judgment of each planning stage in the session report, so a reader sees why",
    "the outline or detail stage was skipped.", "",
    "## Scope", "",
    "- Add the skip judgment (keys and values) to the report section of `bin/session-report`.",
    "- Out of scope: changing how the judgment is made.", "",
  ].join("\n"));
  fs.writeFileSync(path.join(plans, `${SID}-context.md`),
    "# Context\n\n## Issue body\n\nThe session report does not say why a planning stage was skipped.\n");
}

caseBegin("tl3-plan-skip-judge-answers-the-header-target", "agents/plan-skip-judge.md");
test("tl3: plan-skip-judge answers the outline checklist the header names", { skip: TL3_SKIP, timeout: 200000 }, () => {
  writePlans();
  const { buildJevInput } = require(path.join(REPO, "hooks", "lib", "jev", "two-stage", "jev-input.js"));
  const built = buildJevInput(SID, "complexity", TID, ["intent", "issue body"],
    { repoRoot: null, planSections: [], point: "outline-skip", target: "outline" });
  const header = built.text.split("\n\n")[0].split("\n");
  assert.deepStrictEqual(header.slice(0, 3), ["stage: complexity", "point: outline-skip", "target: outline"],
    `premise: the Jev input carries the judgment header: ${header.join(" / ")}`);

  const cwd = path.join(ROOT, "cwd");
  fs.mkdirSync(path.join(cwd, "skills", "_shared"), { recursive: true });
  fs.mkdirSync(path.join(cwd, ".claude"), { recursive: true });
  fs.copyFileSync(path.join(REPO, "skills", "_shared", "judge-plan-skip.md"), path.join(cwd, "skills", "_shared", "judge-plan-skip.md"));
  fs.writeFileSync(path.join(cwd, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Read"] } }, null, 2));

  const fwd = (p) => p.replace(/\\/g, "/");
  const prompt = [
    `JEV_INPUT_FILE: ${fwd(built.file)} — read it first.`,
    `SOURCES_DIR: ${fwd(built.sources_dir)} — read the full copies the header's sources lists, inside it, only when the`,
    "Jev input marks a section truncated or absent or cannot decide alone; read no other file.",
    "Answer undecidable when a section under sources_unavailable is truncated or absent and needed.",
    "Return the answer on your last line.",
  ].join("\n");
  const env = Object.assign({}, process.env);
  for (const k of ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "NODE_OPTIONS"]) delete env[k];
  const r = spawnSyncTl3(["-p", prompt, "--system-prompt", agentBody(), "--allowedTools", "Read",
    "--output-format", "json", "--max-turns", "8"],
  { model: "sonnet", tools: "Read", cwd, env, encoding: "utf8", timeoutMs: 180000 });
  const show = `rc=${r.status} error=${r.error && r.error.code} out=${String(r.stdout).slice(0, 1500)} err=${String(r.stderr).slice(0, 600)}`;
  let result;
  try { result = JSON.parse(String(r.stdout)).result; } catch (_e) { assert.fail(`claude -p gave a JSON result: ${show}`); }
  const last = String(result || "").split("\n").map((l) => l.trim()).filter(Boolean).pop() || "";

  const { parseSubagent } = require(path.join(REPO, "bin", "workflow", "lib", "jev-skip-adapter", "answer.js"));
  const parsed = parseSubagent(last, "outline");
  assert.strictEqual(parsed.status, "ok", `the answer reads as the outline checklist: ${JSON.stringify(last)} (${show})`);
  assert.deepStrictEqual(Object.keys(parsed.answered).sort(), ["so_c1", "so_c2"]);
});
caseEnd();
