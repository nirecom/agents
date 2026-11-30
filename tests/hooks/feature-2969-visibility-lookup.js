"use strict";
// Tests: hooks/lib/is-private-repo.js, hooks/lib/forge/github.js, hooks/lib/forge/gitlab.js
// Tags: TL2, hooks, is-private-repo, forge, github, gitlab, glossary, provenance, translation, scope:issue-specific
// #2969: repoVisibilityOf(repoDir) through the real forge-router and codehost descriptors down to
// the gh / glab argv; only those two processes are fakes. A broken path answers null, and a null
// visibility blocks the commit of a translated Definition. Origins other than github.com are .invalid.
// # TL3 gap
// Not run: the real gh / glab CLIs and their network lookup, so whether they accept this argv and
// print this output shape stays unproven.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const assert = require("node:assert");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..");
const GITLAB_HOST = "gitlab.f2969.invalid";

const restoreIsolation = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2969-lookup-"));
const REPO = path.join(TMP, "repo");
const SETTINGS = path.join(TMP, "settings");
const BIN = path.join(TMP, "bin");
const FAKE = path.join(TMP, "fake-cli.js").replace(/\\/g, "/");
const SPEC = path.join(TMP, "spec.json");
const LOG = path.join(TMP, "calls.jsonl");
const GIT_GLOBAL = path.join(TMP, "gitconfig");
for (const dir of [REPO, SETTINGS, BIN]) fs.mkdirSync(dir);
fs.writeFileSync(GIT_GLOBAL, "");

// One file serves both launch forms: on Windows a node copy named gh.exe / glab.exe loads it as a
// preload; elsewhere the gh / glab shell script runs it as the main module.
fs.writeFileSync(FAKE, String.raw`"use strict";
const fs = require("node:fs");
const path = require("node:path");
function answer(tool, args) {
  const spec = JSON.parse(fs.readFileSync(process.env.F2969_CLI_SPEC, "utf8"));
  fs.appendFileSync(process.env.F2969_CLI_LOG, JSON.stringify({ tool, args }) + "\n");
  fs.writeSync(1, spec.stdout);
  process.exit(spec.exit);
}
const launcher = path.basename(process.execPath).replace(/\.exe$/i, "").toLowerCase();
if (launcher === "gh" || launcher === "glab") answer(launcher, [path.basename(process.argv[1]), ...process.argv.slice(2)]);
else if (require.main === module) answer(process.argv[2], process.argv.slice(3));
`);
for (const tool of ["gh", "glab"]) {
  if (process.platform === "win32") {
    const exe = path.join(BIN, `${tool}.exe`);
    try {
      fs.linkSync(process.execPath, exe);
    } catch {
      fs.copyFileSync(process.execPath, exe);
    }
  } else {
    const script = `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} ${tool} "$@"\n`;
    fs.writeFileSync(path.join(BIN, tool), script, { mode: 0o755 });
  }
}

// Every variable the lookup or its git child reads is fixed here; undefined means removed.
const PINS = {
  PATH: `${BIN}${path.delimiter}${process.env.PATH}`,
  NODE_OPTIONS: process.platform === "win32" ? `--require "${FAKE}"` : undefined,
  F2969_CLI_SPEC: SPEC,
  F2969_CLI_LOG: LOG,
  AGENTS_MAIN_ROOT: SETTINGS,
  CLAUDE_PROJECT_DIR: SETTINGS,
  GITLAB_HOSTNAME: GITLAB_HOST,
  GITLAB_SSH_HOSTNAME: undefined,
  GIT_CONFIG_GLOBAL: GIT_GLOBAL,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: undefined,
  GIT_CONFIG_PARAMETERS: undefined,
  GIT_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_COMMON_DIR: undefined,
};
const applyEnv = (values) => {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
};
const savedEnv = Object.fromEntries(Object.keys(PINS).map((name) => [name, process.env[name]]));
const savedCwd = process.cwd();
applyEnv(PINS);
process.chdir(TMP);
after(() => {
  process.chdir(savedCwd);
  applyEnv(savedEnv);
  restoreIsolation();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
});

const setAnswer = (stdout, exit) => {
  fs.writeFileSync(SPEC, JSON.stringify({ stdout, exit }));
  fs.rmSync(LOG, { force: true });
};
const readCalls = () => (fs.existsSync(LOG)
  ? fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line))
  : []);

// Stops the file before any case when a bare gh / glab would not reach the fake.
for (const tool of ["gh", "glab"]) {
  setAnswer(`fake-${tool}`, 0);
  const probe = childProcess.spawnSync(tool, ["__probe"], { encoding: "utf8", timeout: 30000 });
  assert.deepStrictEqual([probe.status, probe.stdout], [0, `fake-${tool}`], `${tool} resolves to the fake: ${probe.stderr}`);
  assert.deepStrictEqual(readCalls(), [{ tool, args: ["__probe"] }]);
}

gitInit(REPO);
const { repoVisibilityOf } = require(path.join(ROOT, "hooks/lib/is-private-repo.js"));

const git = (...args) => {
  const done = childProcess.spawnSync("git", ["-C", REPO, ...args], { encoding: "utf8", timeout: 30000 });
  assert.strictEqual(done.status, 0, `git ${args.join(" ")}: ${done.stderr || done.error}`);
  return done.stdout.trim();
};
// The read-back keeps a null answer from passing only because the origin was never set.
const useOrigin = (url) => {
  git("config", "remote.origin.url", url);
  assert.strictEqual(git("remote", "get-url", "origin"), url);
};
const lookUp = (stdout, exit = 0) => {
  setAnswer(stdout, exit);
  const visibility = repoVisibilityOf(REPO);
  return { visibility, calls: readCalls() };
};

const MAPPING = [["public", "public"], ["private", "private"], ["internal", "private"]];
const GITHUB_ORIGINS = [
  "https://github.com/f2969-owner/f2969-repo.git",
  "git@github.com:f2969-owner/f2969-repo.git",
  "ssh://git@github.com/f2969-owner/f2969-repo.git",
];
const GH_CALL = { tool: "gh", args: ["api", "repos/f2969-owner/f2969-repo", "--jq", ".visibility"] };
const GITLAB_ORIGINS = [
  `https://${GITLAB_HOST}/group/subgroup/project.git`,
  `git@${GITLAB_HOST}:group/subgroup/project.git`,
  `ssh://git@${GITLAB_HOST}/group/subgroup/project.git`,
];
const GLAB_CALL = { tool: "glab", args: ["api", "--hostname", GITLAB_HOST, "projects/group%2Fsubgroup%2Fproject"] };

caseBegin("github https and ssh origins ask gh for .visibility and map each answer", "hooks/lib/forge/github.js");
test("github https and ssh origins ask gh for .visibility and map each answer", () => {
  for (const url of GITHUB_ORIGINS) {
    useOrigin(url);
    for (const [reported, expected] of MAPPING) {
      assert.deepStrictEqual(lookUp(`${reported}\n`), { visibility: expected, calls: [GH_CALL] }, `${url} ${reported}`);
    }
  }
});
caseEnd();

caseBegin("a failing gh or an unrecognised gh answer is null", "hooks/lib/forge/github.js");
test("a failing gh or an unrecognised gh answer is null", () => {
  useOrigin(GITHUB_ORIGINS[0]);
  const rows = [
    ["public\n", 1],
    ["", 1],
    ["", 0],
    ["secret\n", 0],
    ["true\n", 0],
    ['{"visibility":"public"}\n', 0],
  ];
  for (const [stdout, exit] of rows) {
    assert.deepStrictEqual(lookUp(stdout, exit), { visibility: null, calls: [GH_CALL] }, JSON.stringify([stdout, exit]));
  }
});
caseEnd();

caseBegin("a gh that cannot be launched is null", "hooks/lib/is-private-repo.js");
test("a gh that cannot be launched is null", () => {
  useOrigin(GITHUB_ORIGINS[0]);
  assert.deepStrictEqual(lookUp("public\n"), { visibility: "public", calls: [GH_CALL] }, "control with a launchable gh");
  setAnswer("public\n", 0);
  const real = childProcess.spawnSync;
  const attempts = [];
  let visibility;
  // Only the gh launch is redirected to a missing file, so the spawn itself fails with ENOENT.
  childProcess.spawnSync = (command, args, options) => {
    if (command !== "gh") return real(command, args, options);
    const result = real(path.join(TMP, "absent", "gh"), args, options);
    attempts.push({ args, code: result.error && result.error.code });
    return result;
  };
  try {
    visibility = repoVisibilityOf(REPO);
  } finally {
    childProcess.spawnSync = real;
  }
  assert.deepStrictEqual(attempts, [{ args: GH_CALL.args, code: "ENOENT" }]);
  assert.deepStrictEqual({ visibility, calls: readCalls() }, { visibility: null, calls: [] });
});
caseEnd();

caseBegin("gitlab nested-group origins ask glab on the declared host and map each answer", "hooks/lib/forge/gitlab.js");
test("gitlab nested-group origins ask glab on the declared host and map each answer", () => {
  for (const url of GITLAB_ORIGINS) {
    useOrigin(url);
    for (const [reported, expected] of MAPPING) {
      const body = `${JSON.stringify({ id: 1, visibility: reported })}\n`;
      assert.deepStrictEqual(lookUp(body), { visibility: expected, calls: [GLAB_CALL] }, `${url} ${reported}`);
    }
  }
});
caseEnd();

caseBegin("a failing glab or a glab body without a usable visibility is null", "hooks/lib/forge/gitlab.js");
test("a failing glab or a glab body without a usable visibility is null", () => {
  useOrigin(GITLAB_ORIGINS[0]);
  const rows = [
    ['{"visibility":"public"}\n', 1],
    ["", 0],
    ['{"visibility":', 0],
    ["public\n", 0],
    ['{"id":1}\n', 0],
    ['{"visibility":null}\n', 0],
    ['{"visibility":"secret"}\n', 0],
    ['[{"visibility":"public"}]\n', 0],
    ["null\n", 0],
  ];
  for (const [stdout, exit] of rows) {
    assert.deepStrictEqual(lookUp(stdout, exit), { visibility: null, calls: [GLAB_CALL] }, JSON.stringify([stdout, exit]));
  }
});
caseEnd();

caseBegin("an origin on an unknown host is null and calls neither gh nor glab", "hooks/lib/is-private-repo.js");
test("an origin on an unknown host is null and calls neither gh nor glab", () => {
  for (const url of ["https://code.f2969.invalid/group/project.git", "git@code.f2969.invalid:group/project.git"]) {
    useOrigin(url);
    assert.deepStrictEqual(lookUp('{"visibility":"public"}\n'), { visibility: null, calls: [] }, url);
  }
});
caseEnd();
