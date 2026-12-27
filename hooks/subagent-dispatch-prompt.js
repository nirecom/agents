#!/usr/bin/env node
"use strict";
// hooks/subagent-dispatch-prompt.js — PreToolUse (Agent|Task) hook. Appends the canonical line of
// rules/shell-commands.md "Subagent Dispatch Prompts" to a dispatch prompt that lacks it, via
// updatedInput; a JSON-object prompt gets it under the reserved dispatch_directive key instead.
// An agent type declared in RULES_INJECTED_AGENT_TYPES gets the already-loaded form, any other the Read form.
// Never returns a permission decision; every failure is a passthrough (fail-open).

const fs = require("fs");
const path = require("path");
const { readHookInput } = require("./lib/read-stdin");
const { toWindowsPath } = require("./lib/branch-diff");
const { loadPolicyAsData } = require("./lib/rules-policy-reader");
const { CANONICAL_TEMPLATE, LOADED_TEMPLATE } = require("./lib/dispatch-line-templates.json");

const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..");
const RULE_PATH = path.join(SCRIPT_CHECKOUT_ROOT, "rules", "shell-commands.md").replace(/\\/g, "/");
const POLICY_PATH = path.join(__dirname, "lib", "rules-injection-policy.js");

const RULE_PATH_SLOT = "{RULE_PATH}";
const DIRECTIVE_KEY = "dispatch_directive";
const WRITE_CAPABLE_TOOLS = new Set(["Bash", "Write", "Edit"]);
const DISPATCH_TOOLS = new Set(["Agent", "Task"]);
const AGENT_NAME_RE = /^[a-z0-9-]+$/;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function lineForm(template) {
  const parts = template.split(RULE_PATH_SLOT);
  const absoluteRulePath = "(?:[A-Za-z]:)?/(?:\\S*/)?rules/shell-commands\\.md";
  return {
    line: parts.join(RULE_PATH),
    re: new RegExp("^" + parts.map(escapeRe).join(absoluteRulePath) + "$"),
  };
}

const READ_FORM = lineForm(CANONICAL_TEMPLATE);
const LOADED_FORM = lineForm(LOADED_TEMPLATE);

function passthrough() {
  return {};
}

// The Read form suits every agent type; the already-loaded form only one the rules are injected into.
function isAcceptedLine(line, rulesInjected) {
  if (typeof line !== "string") return false;
  const text = line.trim();
  return READ_FORM.re.test(text) || (rulesInjected && LOADED_FORM.re.test(text));
}

function isRulesInjected(subagentType, policyPath) {
  try {
    return loadPolicyAsData(policyPath).RULES_INJECTED_AGENT_TYPES.includes(subagentType);
  } catch (_e) {
    return false;
  }
}

function agentToolList(agentFile) {
  const text = fs.readFileSync(agentFile, "utf8");
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!m) return null;
  const tools = /^tools:[ \t]*(.*)$/m.exec(m[1]);
  if (!tools) return null;
  return tools[1].split(",").map((t) => t.trim().replace(/^[[\s"']+|[\]\s"']+$/g, "")).filter(Boolean);
}

function isExemptAgent(subagentType, agentsDir) {
  if (typeof subagentType !== "string" || !AGENT_NAME_RE.test(subagentType)) return false;
  let tools;
  try {
    tools = agentToolList(path.join(agentsDir, subagentType + ".md"));
  } catch (_e) {
    return false;
  }
  if (!tools) return false;
  return !tools.some((t) => WRITE_CAPABLE_TOOLS.has(t));
}

function parseJsonObject(prompt) {
  if (!prompt.trim().startsWith("{")) return null;
  let parsed;
  try { parsed = JSON.parse(prompt); } catch (_e) { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed;
}

function rewrittenPrompt(prompt, rulesInjected) {
  const { line } = rulesInjected ? LOADED_FORM : READ_FORM;
  const obj = parseJsonObject(prompt);
  if (obj) {
    if (isAcceptedLine(obj[DIRECTIVE_KEY], rulesInjected)) return null;
    return JSON.stringify({ ...obj, [DIRECTIVE_KEY]: line });
  }
  if (prompt.split(/\r?\n/).some((l) => isAcceptedLine(l, rulesInjected))) return null;
  return prompt + "\n\n" + line;
}

function decide(input, opts = {}) {
  try {
    if (!input || !DISPATCH_TOOLS.has(input.tool_name)) return passthrough();
    const toolInput = input.tool_input;
    if (!toolInput || typeof toolInput !== "object" || Array.isArray(toolInput)) return passthrough();
    const prompt = toolInput.prompt;
    if (typeof prompt !== "string" || !prompt.trim()) return passthrough();
    const agentsDir = opts.agentsDir
      ? toWindowsPath(opts.agentsDir)
      : path.join(SCRIPT_CHECKOUT_ROOT, "agents");
    if (isExemptAgent(toolInput.subagent_type, agentsDir)) return passthrough();
    const policyPath = opts.policyPath ? toWindowsPath(opts.policyPath) : POLICY_PATH;
    const next = rewrittenPrompt(prompt, isRulesInjected(toolInput.subagent_type, policyPath));
    if (next === null) return passthrough();
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        updatedInput: { ...toolInput, prompt: next },
      },
    };
  } catch (_e) {
    return passthrough();
  }
}

function main() {
  let out = passthrough();
  try {
    const r = readHookInput();
    if (r.kind === "ok") out = decide(r.input);
  } catch (_e) {
    out = passthrough();
  }
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}

module.exports = { decide, passthrough, CANONICAL_TEMPLATE, LOADED_TEMPLATE, DIRECTIVE_KEY };

if (require.main === module) main();
