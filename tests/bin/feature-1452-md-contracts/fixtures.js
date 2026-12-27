"use strict";
// Mock-tree builder of tests/bin/feature-1452-md-contracts.js (#1452). Holds no case markers.
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const REPO = path.join(__dirname, "..", "..", "..");
const CHECKER = path.join(REPO, "bin", "check-md-contracts", "main.js");

function makeFixtures(tmpRoot, gitInit) {
  let seq = 0;
  const dir = () => {
    seq += 1;
    const d = path.join(tmpRoot, `t-${seq}`);
    fs.mkdirSync(d);
    return d;
  };
  const write = (root, files) => {
    for (const [rel, body] of Object.entries(files)) {
      const file = path.join(root, rel);
      if (body === null) {
        fs.rmSync(file, { force: true });
        continue;
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, body);
    }
    return root;
  };
  const tree = (files) => write(dir(), files);
  const git = (cwd, args) => {
    const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  };
  // repo(files) — a git repository with every file staged and nothing committed.
  const repo = (files) => {
    const d = dir();
    gitInit(d);
    git(d, ["config", "core.autocrlf", "false"]);
    write(d, files);
    git(d, ["add", "-A"]);
    return d;
  };
  // run(argv, extra) — the checker in process, with its two streams captured.
  const run = (argv, extra = {}) => {
    const out = [];
    const err = [];
    const rc = require(CHECKER).run({
      argv, stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, ...extra,
    });
    return { rc, out: out.join(""), err: err.join("") };
  };
  return { REPO, CHECKER, dir, write, tree, git, repo, run };
}

// The spelling a mock prompt uses; kept apart from the path so no line here reads as a real join.
const ROOT_REF = "$AGENTS_MAIN_ROOT";

// The two dispatch-line forms of the dispatch-line-not-copied check, as the hook spells them.
const DISPATCH_TAIL = "end with `Command-form deviations` counting every blocked or rejected command (or `0`), unless your reply format is fixed.";
const DISPATCH = {
  read: `Read \`{RULE_PATH}\` before Bash or file writes; ${DISPATCH_TAIL}`,
  loaded: `Follow \`{RULE_PATH}\` (already loaded); ${DISPATCH_TAIL}`,
};
// inRule(template) — the template as the rule file spells it, with its slot filled.
const inRule = (template) => template.split("{RULE_PATH}").join("<AGENTS_MAIN_ROOT>/rules/shell-commands.md");
const dispatchRule = (...templates) => ({ "rules/shell-commands.md": `# Rule\n\n${templates.map(inRule).join("\n\n")}\n` });
const DISPATCH_MARKER = "counting every blocked or rejected command";
// The hook fails when it is loaded: the check reads the data file and runs no hook code.
const dispatchHook = ({ read, loaded, marker = DISPATCH_MARKER }) => ({
  "hooks/subagent-dispatch-prompt.js": 'throw new Error("the check ran the hook");\n',
  "hooks/lib/dispatch-line-templates.json": JSON.stringify({ CANONICAL_TEMPLATE: read, LOADED_TEMPLATE: loaded, MARKER: marker }),
});

module.exports = { makeFixtures, ROOT_REF, DISPATCH, DISPATCH_MARKER, inRule, dispatchRule, dispatchHook };
