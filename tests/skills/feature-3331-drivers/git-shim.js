"use strict";
// Fault-injecting git for harness.js (#3331): a call whose joined arguments match F3331_GIT_FAIL fails,
// every other call goes to the real git. Used only by runs that ask for a failure.
// On Windows git.exe is a copy of node and this file its preload, so node parses the first arguments:
// a call must start with a subcommand or `-C <dir>`; `-c k=v` and `--git-dir` before it do not work.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const fwd = (p) => p.replace(/\\/g, "/");
const MESSAGE = "fixture git failure";
const WIN = process.platform === "win32";

function runShim(args) {
  if (new RegExp(process.env.F3331_GIT_FAIL).test(args.join(" "))) {
    fs.writeSync(2, `${MESSAGE}\n`);
    process.exit(128);
  }
  const done = spawnSync(process.env.F3331_GIT_REAL, args, { stdio: "inherit" });
  process.exit(done.status === null ? 1 : done.status);
}

function realGit() {
  const name = WIN ? "git.exe" : "git";
  const dir = process.env.PATH.split(path.delimiter).find((d) => d && fs.existsSync(path.join(d, name)));
  if (!dir) throw new Error("git is not on PATH");
  return path.join(dir, name);
}

// makeGitShim(dir) -> env(failRegex, base): base plus what makes the matching git calls fail.
function makeGitShim(dir) {
  const bin = path.join(dir, "git-bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "git"), `#!/usr/bin/env bash\nexec node "${fwd(__filename)}" run "$@"\n`, { mode: 0o755 });
  if (WIN) {
    const exe = path.join(bin, "git.exe");
    try { fs.linkSync(process.execPath, exe); } catch { fs.copyFileSync(process.execPath, exe); }
  }
  const real = realGit();
  return (fail, base) => ({
    PATH: `${bin}${path.delimiter}${base.PATH}`,
    NODE_OPTIONS: `${base.NODE_OPTIONS || ""} --require "${fwd(__filename)}"`.trim(),
    F3331_GIT_FAIL: fail,
    F3331_GIT_REAL: real,
  });
}

module.exports = { makeGitShim, MESSAGE };

if (WIN && path.basename(process.execPath).toLowerCase() === "git.exe") {
  const first = process.argv[1] ? [path.relative(process.cwd(), process.argv[1])] : [];
  runShim(process.execArgv.concat(first, process.argv.slice(2)));
} else if (process.argv[1] && path.resolve(process.argv[1]) === __filename && process.argv[2] === "run") {
  // Not `require.main === module`: the NODE_OPTIONS preload loads this file first, and node never runs it again as main.
  runShim(process.argv.slice(3));
}
