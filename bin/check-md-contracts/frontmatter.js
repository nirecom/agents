"use strict";

// Frontmatter checks: a skill's name is its directory, every skill describes itself, and the
// agents whose tool list is a contract keep it.

const md = require("./md");

const TOOL_CONTRACTS = [
  { file: "agents/plan-skip-judge.md", exactly: ["Read"] },
  { file: "agents/plan-impact-judge.md", exactly: ["Read", "Grep", "Glob"] },
  { file: "agents/security-scanner.md", without: ["WebSearch", "WebFetch"] },
  { file: "agents/web-researcher.md", with: ["WebSearch"] },
];

function skillFrontmatter(tree) {
  const out = [];
  for (const file of tree.files.filter((rel) => /^skills\/[^/_][^/]*\/SKILL\.md$/.test(rel))) {
    const fm = md.frontmatter(tree.read(file) || "");
    const dir = file.split("/")[1];
    if (fm === null) out.push({ file, message: "no frontmatter" });
    else {
      if (fm.name !== dir) out.push({ file, message: `frontmatter name is ${JSON.stringify(fm.name || "")}, the directory is ${dir}` });
      if (!fm.description) out.push({ file, message: "frontmatter has no description" });
    }
  }
  return out;
}

const toolList = (v) => [].concat(v || []).flatMap((s) => String(s).split(",")).map((s) => s.trim()).filter(Boolean);

function agentTools(tree) {
  const out = [];
  for (const c of TOOL_CONTRACTS) {
    const fm = md.frontmatter(tree.need(c.file));
    const tools = toolList(fm && fm.tools);
    const add = (message) => out.push({ file: c.file, message });
    if (c.exactly && (tools.length !== c.exactly.length || !c.exactly.every((t) => tools.includes(t)))) add(`tools are [${tools.join(", ")}], the contract is exactly [${c.exactly.join(", ")}]`);
    for (const t of c.without || []) if (tools.includes(t)) add(`tools include ${t}, which this agent must not have`);
    for (const t of c.with || []) if (!tools.includes(t)) add(`tools lack ${t}`);
  }
  return out;
}

// Skills a human starts by name, so the key that makes them reachable is pinned.
const HUMAN_STARTED = ["skills/issue-close-verified/SKILL.md"];

function userInvocable(tree) {
  return HUMAN_STARTED.filter((file) => md.frontmatter(tree.need(file))?.["user-invocable"] !== "true")
    .map((file) => ({ file, message: "a human-started skill must declare user-invocable: true" }));
}

module.exports = { checks: { "skill-frontmatter": skillFrontmatter, "agent-tools": agentTools, "user-invocable": userInvocable } };
