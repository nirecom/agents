"use strict";
// Fixture helpers for feature-1452-prose-read-gate.js (#1452): bash test bodies with and without a
// read of a prompt/docs .md, session markers, the edit-time hook and the pre-commit runner with a
// chosen environment. This module holds no case markers. Fixture bodies are string literals, so
// the prose-read detector reads their operation names as quoted text.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const C = require("../feature-3207-move-source-pool/common");

const { CHECKOUT, HOOK, sh, MM_HDR } = C;
const RUNNER = path.join(CHECKOUT, "tests", "lib", "precommit-check-runner.js");
const PCD = path.join(CHECKOUT, "hooks", "pre-commit.d");

const L1 = 'grep -q x "$SCRIPT_CHECKOUT_ROOT/rules/test.md"';
const L1B = 'grep -c y "$SCRIPT_CHECKOUT_ROOT/rules/test.md"';
const L2 = 'cat "$SCRIPT_CHECKOUT_ROOT/README.md"';

// body(pre) — a bash test of bin/foo.sh with one marked case; pre holds the raw lines.
const body = (pre = []) => sh("bin/foo.sh", [["a", "bin/foo.sh"]], { pre });
// mismatchBody(pre) — a bash test whose header names a JS file too (TEST_LANGUAGE_MISMATCH).
const mismatchBody = (pre = []) => sh(MM_HDR, [["a", "bin/foo.sh"], ["j", "bin/foo.js"], ["b", "bin/bar.sh"]], { pre });

// jsBody(pre) — a node:test JS test of bin/foo.js with one marked case; pre holds raw lines after
// the requires (ROOT is the file's own checkout). The marker names are split as in the 3207 helpers.
const JB = "case" + "Begin";
const JE = "case" + "End";
const jsBody = (pre = []) => [
  "// Tests: bin/foo.js", "// Tags: scope:common", `const { ${JB}, ${JE} } = require("../lib/harness");`,
  'const { test } = require("node:test");', 'const fs = require("node:fs");', 'const path = require("node:path");',
  'const ROOT = path.resolve(__dirname, "..", "..");', ...pre,
  `${JB}("a", "bin/foo.js");`, 'test("a", () => {});', `${JE}();`,
].join("\n") + "\n";
const JS_READ = 'const txt = fs.readFileSync(path.join(ROOT, "rules", "test.md"), "utf8");';

const EXIT_WORDS =["WORKFLOW_OFF", "/enforce-workflow-off"];
const SECTION = "Static Content of Prompts and Docs";

// marker(sid, kind) — a session marker (`workflow-off` or `worktree-off`) in the pinned state dir.
function marker(sid, kind) {
  const { getSessionStateDir } = require(path.join(CHECKOUT, "hooks", "workflow-state"));
  const dir = getSessionStateDir(sid);
  const pinned = path.resolve(process.env.WORKFLOW_STATE_DIR || "");
  if (!process.env.WORKFLOW_STATE_DIR || !path.resolve(dir).startsWith(pinned)) {
    throw new Error(`the session state dir is not pinned: ${dir}`);
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.${kind}`), "reason: fixture\n");
}

// makeIo({ NEUTRAL, EMPTY }) — the hook and runner bound to one entrypoint's neutral dirs.
function makeIo({ NEUTRAL, EMPTY }) {
  const baseEnv = (env) => ({ ...process.env, CLAUDE_TRANSCRIPT_BASE_DIR: EMPTY, ...env });

  // hook(input, env) — the edit-time hook from NEUTRAL; {decision, reason, context, show}.
  function hook(input, env = {}) {
    const r = spawnSync(process.execPath, [HOOK], {
      cwd: NEUTRAL, input: JSON.stringify(input), encoding: "utf8", env: baseEnv(env), timeout: 180000,
    });
    let out = null;
    try { out = JSON.parse(String(r.stdout || "").trim().split(/\r?\n/).pop()); } catch (_e) { out = null; }
    const o = out || {};
    const res = {
      decision: o.decision || "none",
      reason: o.reason || "",
      context: (o.hookSpecificOutput && o.hookSpecificOutput.additionalContext) || o.additionalContext || "",
    };
    res.show = `hook decision=${res.decision} reason=[${res.reason}] context=[${res.context}] stdout=[${r.stdout}] stderr=[${r.stderr}]`;
    return res;
  }

  // write / edit — a Write or an Edit PreToolUse input for rel in repo (sid: the input's session_id).
  const abs = (repo, rel) => path.join(repo, ...rel.split("/"));
  const write = (repo, rel, content, sid, env) => hook({
    tool_name: "Write", cwd: repo, ...(sid ? { session_id: sid } : {}), tool_input: { file_path: abs(repo, rel), content },
  }, env);
  const edit = (repo, rel, oldS, newS, sid, env) => hook({
    tool_name: "Edit", cwd: repo, ...(sid ? { session_id: sid } : {}),
    tool_input: { file_path: abs(repo, rel), old_string: oldS, new_string: newS },
  }, env);

  // pc(repo, gate, env) — the tests-frontmatter check (gate null: every gate) over repo's index.
  function pc(repo, gate, env = {}) {
    const args = [RUNNER, "--cfg", CHECKOUT, "tests-frontmatter"];
    if (gate) args.push(gate);
    const r = spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8", env: baseEnv(env), timeout: 180000 });
    const text = `${r.stdout || ""}\n${r.stderr || ""}`;
    return { rc: r.status, text, stderr: r.stderr || "", show: `${gate || "all"} rc=${r.status} output=[${text}]` };
  }

  return { hook, write, edit, pc };
}

// gateInProcess(repo, tweak) — the prose-read gate in process; tweak(context) breaks one
// dependency and returns its undo. {block, text}.
async function gateInProcess(repo, tweak) {
  const { buildContext } = require(path.join(PCD, "context.js"));
  const { createSnapshot } = require(path.join(PCD, "snapshot.js"));
  const { gate } = require(path.join(PCD, "checks", "tests-frontmatter", "prose-read-gate.js"));
  const R = require(path.join(CHECKOUT, "hooks", "lib", "test-gates", "registry.js"));
  const context = await buildContext({ cfgDir: CHECKOUT, repoTop: repo, env: process.env, isTTY: false });
  const snapshot = await createSnapshot({ repoTop: repo, env: process.env });
  const files = await snapshot.files();
  for (const f of files) snapshot.content(f);
  snapshot.hasHead();
  const undo = tweak(context);
  try {
    const r = await R.withEnv(process.env, () => gate({ context, snapshot, files }));
    return { block: r.block, text: r.messages.map((m) => `${m.stream}: ${m.text}`).join("\n") };
  } finally {
    undo();
  }
}

// proseHighs(text, code) — the HIGH lines of a prose-read code.
const proseHighs = (text, code = "PROSE_TEXT_READ") => text.split(/\r?\n/).filter((l) => /^HIGH:/.test(l) && l.includes(`code=${code}`));

module.exports = {
  ...C, L1, L1B, L2, body, mismatchBody, jsBody, JS_READ, EXIT_WORDS, SECTION, marker, makeIo, gateInProcess, proseHighs,
};
