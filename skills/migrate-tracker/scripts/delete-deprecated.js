#!/usr/bin/env node
"use strict";
// The second stage of the pm field retirement (#3205): finds the retired `pm` field on one board and, only on the
// user's choice, deletes it (--apply) or records that the board keeps it (--keep; judge.js then stops making the
// board NEEDED). Without either flag it only names the field.
// CLI: delete-deprecated.js --board <owner>/<number> | --repo <owner>/<repo> [--apply|--keep]
//   --repo reads the board the repo links (a repo with no board is ABSENT=).
//   stdout: DEPRECATED_FIELD=<board> <field id> when the field is there, then DELETED= / KEPT= on --apply / --keep;
//   ABSENT= when it is not. exit 0 on success, 1 on a forge failure (REASON= names it), 2 on bad arguments.
// run-issue-setup.sh --step delete-deprecated runs it with --repo.

const { spawnSync } = require("child_process");
const { buildGhSpawn } = require("../../../bin/workflow/lib/workflow-init/spawn-env");
const { projectFields, boardFields } = require("../../../bin/lib/tracker-fields/judge");
const { OWNER_REPO_RE } = require("../../../bin/lib/forge-issue-links");
const { DEPRECATED_PM_FIELD_NAME } = require("../../../bin/lib/tracker-fields/expected");
const { recordKept } = require("../../../bin/lib/tracker-fields/pm-field-kept");

const GH_TIMEOUT_MS = 15000;
const BOARD_RE = /^([A-Za-z0-9_.][A-Za-z0-9_.-]*)\/([1-9][0-9]*)$/;

function gh(args) {
  const [cmd, argv, opts] = buildGhSpawn(args);
  const r = spawnSync(cmd, argv, Object.assign({}, opts, { encoding: "utf8", timeout: GH_TIMEOUT_MS, killSignal: "SIGKILL" }));
  if (r.error || r.status !== 0) return { error: r.error ? r.error.message : `gh ${args.slice(0, 2).join(" ")} exited ${r.status}` };
  try { return JSON.parse(r.stdout); } catch { return { error: `gh ${args.slice(0, 2).join(" ")}: unparsable output` }; }
}

const valueOf = (argv, flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] || "" : null; };

function parseArgs(argv) {
  const board = valueOf(argv, "--board");
  const repo = valueOf(argv, "--repo");
  const apply = argv.includes("--apply");
  const keep = argv.includes("--keep");
  if ((apply && keep) || (board === null) === (repo === null)) return null;
  if (repo !== null) return OWNER_REPO_RE.test(repo) ? { repo, apply, keep } : null;
  const m = BOARD_RE.exec(board);
  return m ? { board, owner: m[1], number: m[2], apply, keep } : null;
}

// fieldsOf(a) -> {ok:true, nodes, board} | {ok:false, reason, noBoard?}: by the board itself, or by the board the repo links.
function fieldsOf(a) {
  if (a.repo) return boardFields(a.repo, GH_TIMEOUT_MS);
  const view = gh(["project", "view", a.number, "--owner", a.owner, "--format", "json"]);
  if (view.error || !view.id) return { ok: false, reason: view.error || "the board id could not be read" };
  const f = projectFields(view.id, GH_TIMEOUT_MS);
  return f.ok ? Object.assign(f, { board: a.board }) : f;
}

function main(argv) {
  const a = parseArgs(argv);
  if (!a) {
    process.stderr.write("usage: delete-deprecated.js --board <owner>/<number> | --repo <owner>/<repo> [--apply|--keep]\n");
    return 2;
  }
  const fail = (reason) => { process.stdout.write(`REASON=${reason}\n`); return 1; };
  const f = fieldsOf(a);
  if (f.noBoard) {
    process.stdout.write("ABSENT=\n");
    return 0;
  }
  if (!f.ok) return fail(f.reason);
  a.board = f.board;
  const field = f.nodes.find((n) => n && n.name === DEPRECATED_PM_FIELD_NAME && n.id);
  if (!field) {
    process.stdout.write("ABSENT=\n");
    return 0;
  }
  process.stdout.write(`DEPRECATED_FIELD=${a.board} ${field.id}\n`);
  if (a.apply) {
    const d = gh(["project", "field-delete", "--id", field.id, "--format", "json"]);
    if (d.error) return fail(d.error);
    process.stdout.write("DELETED=\n");
  } else if (a.keep) {
    recordKept(a.board);
    process.stdout.write("KEPT=\n");
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { main };
