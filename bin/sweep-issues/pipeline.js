#!/usr/bin/env node
"use strict";
// The one writer of the sweep-issues candidate store (#2708): survey, approval and execution.
//   pipeline.js <subcommand> [N] --repo OWNER/REPO --repo-root ABS --session SID [--store-dir ABS] ...
// Exit: 0 done, refusals included (a line names them) / 1 the store, GitHub or the lock failed / 2 usage.

const path = require("node:path");
const { parseArgs } = require("node:util");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");
const { OWNER_REPO_RE } = require("../lib/forge-issue-links");
const { withDefaults } = require("./sweep-io");
const { done } = require("./pipeline/actions");
const { present, decide } = require("./pipeline/approval");
const { begin, NO_SESSION } = require("./pipeline/begin");
const { UsageError, Failure, StoreBroken, slashed, warn } = require("./pipeline/context");
const { approved, claim, step, settle, resolve, reverify, repair } = require("./pipeline/execution");
const { ingest } = require("./pipeline/ingest");

const TEXT = { type: "string" };
const FLAG = { type: "boolean" };
const COMMON = { repo: TEXT, "repo-root": TEXT, session: TEXT, "store-dir": TEXT };

const SUBCOMMANDS = {
  begin: {
    run: begin, endsWithAction: true,
    options: {
      issues: TEXT, moves: TEXT, tier1: TEXT, tier2: TEXT, "deep-count": TEXT,
      light: FLAG, "survey-only": FLAG, "dry-run": FLAG, "list-incomplete": FLAG,
    },
  },
  ingest: { run: ingest, endsWithAction: true, options: { survey: TEXT } },
  present: { run: present, endsWithAction: true, options: {} },
  decide: { run: decide, endsWithAction: true, options: { token: TEXT, category: TEXT, answer: TEXT, numbers: TEXT } },
  approved: { run: approved, options: { "dry-run": FLAG } },
  claim: { run: claim, takesNumber: true, options: { "out-dir": TEXT } },
  step: { run: step, takesNumber: true, options: { revision: TEXT, name: TEXT } },
  settle: { run: settle, takesNumber: true, options: { revision: TEXT, outcome: TEXT, reason: TEXT } },
  resolve: { run: resolve, takesNumber: true, options: { reverify: FLAG } },
  reverify: { run: reverify, takesNumber: true, options: {} },
  repair: { run: repair, options: {} },
};

function absolute(options, name) {
  const dir = toWindowsPath(options[name] || "");
  if (!path.isAbsolute(dir)) throw new UsageError(`--${name} must be an absolute path: ${options[name]}`);
  return slashed(dir);
}

function parse(name, argv) {
  const { options, takesNumber = false } = SUBCOMMANDS[name];
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: { ...COMMON, ...options }, allowPositionals: true });
  } catch (e) {
    throw new UsageError(e.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== (takesNumber ? 1 : 0)) throw new UsageError(`${name} takes ${takesNumber ? "one issue number" : "no positional argument"}`);
  if (takesNumber && !/^[1-9]\d*$/.test(positionals[0])) throw new UsageError(`not an issue number: ${positionals[0]}`);
  if (!OWNER_REPO_RE.test(values.repo || "")) throw new UsageError(`--repo must be OWNER/REPO: ${values.repo}`);
  // The session id becomes part of file names.
  if (!/^[\w-]+$/.test(values.session || "")) throw new UsageError(`--session is missing or malformed: ${values.session}`);
  if (values.session === NO_SESSION && name !== "begin") throw new UsageError(`${name} needs a session id`);
  return {
    repo: values.repo, session: values.session, options: values, number: Number(positionals[0]), io: withDefaults(),
    repoRoot: absolute(values, "repo-root"), storeDir: values["store-dir"] === undefined ? undefined : absolute(values, "store-dir"),
  };
}

function main() {
  const [name, ...argv] = process.argv.slice(2);
  try {
    if (!Object.hasOwn(SUBCOMMANDS, name || "")) throw new UsageError(`unknown subcommand: ${name}; use one of ${Object.keys(SUBCOMMANDS).join(", ")}`);
    SUBCOMMANDS[name].run(parse(name, argv));
    return 0;
  } catch (e) {
    if (!(e instanceof UsageError || e instanceof Failure)) throw e;
    warn(`ERROR: ${e.message}`);
    if (e instanceof StoreBroken && SUBCOMMANDS[name].endsWithAction) done("store-broken");
    return e instanceof UsageError ? 2 : 1;
  }
}

if (require.main === module) process.exitCode = main();
