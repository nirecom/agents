"use strict";
// Tests: hooks/pre-commit.d/registry.js, hooks/pre-commit.d/checks/agents-repo-gates.js, bin/check-md-contracts/main.js
// Tags: TL2, pre-commit, md-contracts, commit-wiring, real-git, scope:issue-specific
// #1452: a real `git commit` in an agents-repo fixture runs the real contract checker through the
// pre-commit gate row. The fixture copies this checkout's prompt and doc trees; none is matched.
// TL3 gap: the fixture's hook is armed by core.hooksPath; the installed global hook of a developer
// machine is exercised only by a real commit there.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeTemplate, GATES, show } =require("./feature-2507-precommit-node/commit-template");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const REPO = path.join(__dirname, "..", "..");
const ROOT_REF = "$AGENTS_MAIN_ROOT";
const WHAT = "prompt and doc contracts that drift from the code owning them";

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f1452-md-gate-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const X = makeTemplate(TMP, gitInit);

// An agents-repo copy whose md-contracts gate is the real module over a complete tree.
function armed(name) {
  const dir = X.agents(name);
  for (const rel of ["skills", "agents", "rules", "docs", "settings.json", "CLAUDE.md", "bin/check-md-contracts"]) {
    fs.cpSync(path.join(REPO, rel), path.join(dir, rel), { recursive: true });
  }
  // The checker also reads the sources of the gates the template stubs, so each stub carries the
  // real text as line comments: it stays a clean no-op and the tree stays contract-complete.
  for (const [, mod] of GATES.filter(([, , n]) => n !== "check-md-contracts")) {
    const real = fs.readFileSync(path.join(REPO, mod), "utf8").replace(/\r/g, "").split("\n").filter((l) => !l.startsWith("#!"));
    fs.appendFileSync(path.join(dir, mod), real.map((l) => `// ${l}`).join("\n"));
  }
  X.git(dir, ["add", "-A"]);
  X.git(dir, ["-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", "tree"]);
  return dir;
}

caseBegin("commit-gate-blocks-a-contract-violation", "hooks/pre-commit.d/registry.js");
test("a staged prompt naming a missing tool blocks the commit; the fixed one commits", () => {
  const dir = armed("md-gate");
  // CLAUDE.md is a prompt file no other gate has a placement rule for; it is only appended to.
  const rel = "CLAUDE.md";
  const file = path.join(dir, rel);
  const original = fs.readFileSync(file, "utf8");
  fs.appendFileSync(file, `\nrun \`${ROOT_REF}/bin/no-such-tool-f1452\`\n`);
  X.stage(dir, [rel]);
  const before = X.headCount(dir);
  const blocked = X.commit(dir);
  assert.notStrictEqual(blocked.status, 0, show(blocked));
  assert.strictEqual(X.headCount(dir), before);
  assert.ok(blocked.stderr.includes(`referenced-paths: ${rel}: names ${ROOT_REF}/bin/no-such-tool-f1452, which does not exist`), show(blocked));
  assert.ok(blocked.stderr.includes(`Commit blocked: ${WHAT} (checker rc=1).`), show(blocked));
  assert.strictEqual(blocked.markers.at(-1), "agents-repo-gate-check-md-contracts", show(blocked));

  X.write(dir, rel, `${original}\nno tool is named\n`);
  X.stage(dir, [rel]);
  const clean = X.commit(dir);
  assert.strictEqual(clean.status, 0, show(clean));
  assert.strictEqual(X.headCount(dir), before + 1);
});
caseEnd();
