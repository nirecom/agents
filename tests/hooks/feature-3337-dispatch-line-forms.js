"use strict";
// Tests: hooks/subagent-dispatch-prompt.js, hooks/lib/rules-policy-reader.js, hooks/lib/rules-injection-policy.js
// Tags: TL2, hooks, subagent, dispatch, rules-injection, scope:issue-specific
// #3337: a dispatch prompt gets the "already loaded" line when its agent type is declared as
// having the rules injected, and the "Read" line for every other type.
// TL3 gap: whether Claude Code really injects the rules into each declared type, and whether it
// applies updatedInput, shows only in a live session (tests/hooks/TL3-hook-subagent-dispatch-prompt.sh).
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3337-dispatch-")));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const REPO = path.join(__dirname, "..", "..");
const REAL_HOOK = path.join(REPO, "hooks", "subagent-dispatch-prompt.js");
const REAL_POLICY = path.join(REPO, "hooks", "lib", "rules-injection-policy.js");
const hook = require(REAL_HOOK);
const { loadPolicyAsData } = require(path.join(REPO, "hooks", "lib", "rules-policy-reader.js"));

const TAIL = "end with `Command-form deviations` counting every blocked or rejected command (or `0`), unless your reply format is fixed.";
const READ_TEMPLATE = `Read \`{RULE_PATH}\` before Bash or file writes; ${TAIL}`;
const LOADED_TEMPLATE = `Follow \`{RULE_PATH}\` (already loaded); ${TAIL}`;
const OLD_LINE = "Read `C:/elsewhere/agents/rules/shell-commands.md` before the first Bash command and before writing a file, follow its Subagent Dispatch Prompts section, and end the final report with a `Command-form deviations` section counting every blocked or rejected command (write `0` when none) unless your own output contract fixes the exact shape of your reply.";

const ruleIn = (checkout) => `${checkout.replace(/\\/g, "/")}/rules/shell-commands.md`;
const formLine = (form, checkout = path.resolve(REPO)) =>
  (form === "loaded" ? LOADED_TEMPLATE : READ_TEMPLATE).split("{RULE_PATH}").join(ruleIn(checkout));

function writeFile(rel, body) {
  const file = path.join(TMP, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
  return file;
}

const agentsDir = path.join(TMP, "agents");
const agentFile = (name, tools) => writeFile(`agents/${name}.md`, `---\nname: ${name}\ndescription: d\ntools: ${tools}\n---\nbody\n`);
agentFile("declared-agent", "Read, Bash");
agentFile("declared-readonly", "Read, Grep");
agentFile("other-readonly", "Read, Grep");
const DECLARATION = 'const RULES_INJECTED_AGENT_TYPES = ["declared-agent", "declared-readonly"];\n';
const policyPath = writeFile("policy/ok.js", `"use strict";\n${DECLARATION}module.exports = { RULES_INJECTED_AGENT_TYPES };\n`);

const toolInputFor = (prompt, type) => ({
  description: "a task", prompt, model: "sonnet", run_in_background: true,
  ...(type === undefined ? {} : { subagent_type: type }),
});
const decide = (toolInput, opts) => hook.decide({ tool_name: "Agent", tool_input: toolInput }, { agentsDir, policyPath, ...opts });

// addedPrompt(out, toolInput) — the rewritten prompt, after checking every other tool_input key is kept.
function addedPrompt(out, toolInput) {
  const updated = out.hookSpecificOutput && out.hookSpecificOutput.updatedInput;
  assert.ok(updated, `an updatedInput: ${JSON.stringify(out)}`);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, undefined);
  assert.deepStrictEqual({ ...updated, prompt: null }, { ...toolInput, prompt: null });
  return updated.prompt;
}
function assertTextAdded(next, prompt, line) {
  assert.ok(next.startsWith(prompt), `the original prompt is kept: ${next}`);
  assert.strictEqual(next.split("\n").filter((l) => l === line).length, 1, `the line once [${line}] in: ${next}`);
  assert.strictEqual(next.slice(prompt.length).trim(), line, "nothing but the line is added");
}
function assertJsonAdded(next, obj, line) {
  const parsed = JSON.parse(next);
  assert.strictEqual(parsed.dispatch_directive, line);
  assert.deepStrictEqual({ ...parsed, dispatch_directive: null }, { ...obj, dispatch_directive: null });
}

// --- every agent-type kind x every pre-existing line x text and JSON ---

const TYPES = [
  { kind: "a declared type", type: "declared-agent", declared: true },
  { kind: "no subagent_type", type: undefined },
  { kind: "an unknown type", type: "nobody-knows" },
  { kind: "Explore", type: "Explore" },
  { kind: "Plan", type: "Plan" },
  { kind: "a declared name in another case", type: "Declared-Agent" },
  { kind: "a prefix of a declared name", type: "declared" },
  { kind: "a declared type under an unreadable policy", type: "declared-agent", opts: { policyPath: path.join(TMP, "policy", "absent.js") } },
];
const OTHER = "C:/elsewhere/agents";
const EXISTING = [
  { has: "no line", lines: [] },
  { has: "the Read form", lines: [formLine("read")], read: true },
  { has: "the Read form of another checkout", lines: [formLine("read", OTHER)], read: true },
  { has: "the loaded form", lines: [formLine("loaded")], loaded: true },
  { has: "the loaded form of another checkout", lines: [formLine("loaded", OTHER)], loaded: true },
  { has: "only the retired wording", lines: [OLD_LINE] },
];

function lineChoice(row, had) {
  const keep = had.read || (row.declared && had.loaded);
  const line = keep ? null : formLine(row.declared ? "loaded" : "read");
  const text = ["Do the task.", ...had.lines, "Then stop."].join("\n");
  const textInput = toolInputFor(text, row.type);
  const textOut = decide(textInput, row.opts);
  if (keep) assert.deepStrictEqual(textOut, {}, "a text prompt is left alone");
  else assertTextAdded(addedPrompt(textOut, textInput), text, line);

  const obj = { task: "do it", nested: { a: [1, "x"] }, ...(had.lines.length ? { dispatch_directive: had.lines[0] } : {}) };
  const jsonInput = toolInputFor(JSON.stringify(obj), row.type);
  const jsonOut = decide(jsonInput, row.opts);
  if (keep) assert.deepStrictEqual(jsonOut, {}, "a JSON prompt is left alone");
  else assertJsonAdded(addedPrompt(jsonOut, jsonInput), obj, line);
}

caseBegin("line-choice-by-type-and-existing-line", "hooks/subagent-dispatch-prompt.js");
for (const row of TYPES) {
  for (const had of EXISTING) test(`${row.kind}, prompt with ${had.has}`, () => lineChoice(row, had));
}
caseEnd();

caseBegin("templates-are-exported", "hooks/subagent-dispatch-prompt.js");
test("CANONICAL_TEMPLATE is the Read form and LOADED_TEMPLATE the already-loaded form", () => {
  assert.strictEqual(hook.CANONICAL_TEMPLATE, READ_TEMPLATE);
  assert.strictEqual(hook.LOADED_TEMPLATE, LOADED_TEMPLATE);
});
caseEnd();

caseBegin("agents-without-write-tools-stay-exempt", "hooks/subagent-dispatch-prompt.js");
for (const type of ["declared-readonly", "other-readonly"]) {
  test(`${type} gets no line in a text or a JSON prompt`, () => {
    assert.deepStrictEqual(decide(toolInputFor("Do it.", type)), {});
    assert.deepStrictEqual(decide(toolInputFor('{"task":"x"}', type)), {});
  });
}
caseEnd();

// --- a policy that cannot be used ---

const BROKEN = {
  "an empty file": "",
  "no such declaration": 'const OTHER = ["declared-agent"];\n',
  "only a commented-out declaration": `// ${DECLARATION}`,
  "an unterminated array": 'const RULES_INJECTED_AGENT_TYPES = ["declared-agent",\n',
  "a value that is no array": 'const RULES_INJECTED_AGENT_TYPES = "declared-agent";\n',
};

caseBegin("unusable-policy-falls-back-to-read", "hooks/subagent-dispatch-prompt.js");
const assertReadFallback = (badPath) => {
  const input = toolInputFor("Do it.", "declared-agent");
  assertTextAdded(addedPrompt(decide(input, { policyPath: badPath }), input), "Do it.", formLine("read"));
};
Object.entries(BROKEN).forEach(([what, body], i) => {
  test(`a policy with ${what} gives the Read form`, () => assertReadFallback(writeFile(`policy/broken-${i}.js`, body)));
});
test("a directory in place of the policy gives the Read form", () => assertReadFallback(path.join(TMP, "policy")));
caseEnd();

// --- the declaration as data ---

caseBegin("declaration-is-read-as-data", "hooks/lib/rules-policy-reader.js");
const LOADS = [
  ["a declaration", DECLARATION, ["declared-agent", "declared-readonly"]],
  ["a multi-line declaration with a trailing comma", "const RULES_INJECTED_AGENT_TYPES = [\n  'a-one',\n  \"b-two\",\n];\n", ["a-one", "b-two"]],
  ["an empty array", "const RULES_INJECTED_AGENT_TYPES = [];\n", []],
  ["no declaration", "const OTHER = 1;\n", []],
  ["only a commented-out declaration", `// ${DECLARATION}`, []],
  ["a commented-out declaration above the live one", `// const RULES_INJECTED_AGENT_TYPES = ["ghost"];\n${DECLARATION}`, ["declared-agent", "declared-readonly"]],
];
LOADS.forEach(([what, body, want], i) => {
  test(`loadPolicyAsData with ${what}`, () => {
    assert.deepStrictEqual(loadPolicyAsData(writeFile(`load/p-${i}.js`, body)).RULES_INJECTED_AGENT_TYPES, want);
  });
});
caseEnd();

// --- the hook as a process ---

function spawnHook(hookFile, type) {
  const input = toolInputFor("Do it.", type);
  const r = spawnSync(process.execPath, [hookFile], {
    input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: input }),
    encoding: "utf8", cwd: TMP, timeout: 60000,
  });
  assert.strictEqual(r.status, 0, r.stderr);
  return addedPrompt(JSON.parse(r.stdout), input);
}

const BUILT_IN_TYPES = ["claude", "general-purpose", "statusline-setup"];
const WRITE_TOOLS = ["Bash", "Write", "Edit"];

// frontmatterField(text, key) — one single-line frontmatter value; a file without it fails the test, never skips.
function frontmatterField(text, key) {
  const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const field = block && new RegExp(`^${key}:[ \\t]*(\\S.*?)[ \\t]*\\r?$`, "m").exec(block[1]);
  assert.ok(field, `the frontmatter has ${key}`);
  return field[1];
}
function writeCapableAgents(dir) {
  const texts = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => fs.readFileSync(path.join(dir, f), "utf8"));
  return texts
    .filter((text) => frontmatterField(text, "tools").split(",").some((t) => WRITE_TOOLS.includes(t.trim())))
    .map((text) => frontmatterField(text, "name"));
}

// Agents with a write tool whose rules injection was never measured; they may stay undeclared.
const UNMEASURED = ["issue-create-reviewer"];
const UNDECLARED_HELP = "measure whether the rules reach each one, then add it to RULES_INJECTED_AGENT_TYPES or to UNMEASURED in this test";
// declarationProblems — declared types that are nothing real, and types that must be declared and are not.
const declarationProblems = (types, agents, unmeasured) => ({
  unknown: types.filter((t) => !agents.includes(t) && !BUILT_IN_TYPES.includes(t)),
  undeclared: [...agents.filter((a) => !unmeasured.includes(a)), ...BUILT_IN_TYPES].filter((t) => !types.includes(t)),
});

caseBegin("shipped-declaration-through-the-hook-process", "hooks/lib/rules-injection-policy.js");
test("the shipped declaration names real types only and misses no write-capable agent or built-in type", () => {
  const agents = writeCapableAgents(path.join(REPO, "agents"));
  assert.ok(agents.length > 0, "agents/ yields at least one agent with a write tool");
  const types = loadPolicyAsData(REAL_POLICY).RULES_INJECTED_AGENT_TYPES;
  assert.ok(Array.isArray(types), "RULES_INJECTED_AGENT_TYPES is loaded");
  const { unknown, undeclared } = declarationProblems(types, agents, UNMEASURED);
  assert.deepStrictEqual(unknown, [], "declared, but neither an agent with a write tool nor a built-in type");
  assert.deepStrictEqual(undeclared, [], `not declared: ${undeclared.join(", ")}; ${UNDECLARED_HELP}`);
});
test("the declaration check reports a dropped type and lets an unmeasured agent stay out", () => {
  const all = ["measured", ...BUILT_IN_TYPES];
  const check = (types, unmeasured = []) => declarationProblems(types, ["measured", "new-agent"], unmeasured);
  assert.deepStrictEqual(check(all, ["new-agent"]), { unknown: [], undeclared: [] });
  assert.deepStrictEqual(check(all), { unknown: [], undeclared: ["new-agent"] });
  assert.deepStrictEqual(check(BUILT_IN_TYPES, ["new-agent"]).undeclared, ["measured"]);
  for (const gone of BUILT_IN_TYPES) {
    assert.deepStrictEqual(check(all.filter((t) => t !== gone), ["new-agent", gone]).undeclared, [gone]);
  }
  assert.deepStrictEqual(check([...all, "ghost"], ["new-agent"]).unknown, ["ghost"]);
});
for (const [type, form] of [["Explore", "read"], ["Plan", "read"], ["code-writer", "loaded"], ["general-purpose", "loaded"]]) {
  test(`the hook process gives ${type} the ${form} form`, () => {
    assertTextAdded(spawnHook(REAL_HOOK, type), "Do it.", formLine(form));
  });
}
caseEnd();

caseBegin("hook-process-survives-a-broken-policy", "hooks/subagent-dispatch-prompt.js");
test("a copied hook follows its own policy; with it gone or broken it exits 0 with the Read form", () => {
  const checkout = path.join(TMP, "checkout");
  fs.cpSync(path.join(REPO, "hooks"), path.join(checkout, "hooks"), { recursive: true });
  const copy = path.join(checkout, "hooks", "subagent-dispatch-prompt.js");
  const policy = path.join(checkout, "hooks", "lib", "rules-injection-policy.js");
  const expectForm = (form) => assertTextAdded(spawnHook(copy, "declared-agent"), "Do it.", formLine(form, checkout));
  fs.writeFileSync(policy, "const RULES_INJECTED_AGENT_TYPES = [ ((( not js\n");
  expectForm("read");
  fs.rmSync(policy);
  expectForm("read");
  fs.writeFileSync(policy, DECLARATION);
  expectForm("loaded");
});
caseEnd();
