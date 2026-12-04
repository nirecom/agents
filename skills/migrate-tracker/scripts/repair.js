#!/usr/bin/env node
"use strict";
// The migrate-tracker repair path for a tracker-done board (#3135):
//   a field is missing: prepare the board, then judge again (fail-closed: still NEEDED or undecidable fails the
//   step). Anything else touches nothing; the retired pm field is deleted or kept by delete-deprecated.js (#3205).
//   repair({judge, ensure}) -> {ok, reason?, steps:[...], diagnostics:[...]}
// CLI: repair.js --repo <owner/repo> — prints REPAIR=ok|failed (+ REASON=), the diagnostics on stderr,
// exits 0 / 1 (2 on bad arguments). run-issue-setup.sh --step repair runs it.

const path = require("path");
const { spawnSync } = require("child_process");

const undecidable = (j) => (j.diagnostics || []).some((d) => d.kind === "undecidable");
const missingOf = (j) => (j && Array.isArray(j.missing) ? j.missing : []);

function repair(io) {
  const steps = [];
  const j = io.judge();
  steps.push("judge");
  const diagnostics = (j && j.diagnostics) || [];
  const fail = (reason) => ({ ok: false, reason, steps, diagnostics });
  if (!j) return fail("judge gave no answer");
  if (missingOf(j).length === 0) return { ok: true, steps, diagnostics };
  steps.push("ensure");
  const e = io.ensure();
  if (!e || !e.ok) return fail(`board preparation failed (${(e && e.reason) || "unknown"})`);
  const again = io.judge();
  steps.push("judge");
  if (!again || missingOf(again).length > 0) return fail(`still missing after the board preparation: ${missingOf(again).join(", ")}`);
  if (undecidable(again)) return fail("the board could not be read again after the preparation");
  return { ok: true, steps, diagnostics };
}

const ENSURE = path.join(__dirname, "..", "..", "..", "bin", "github-issues", "lib", "ensure-project-ready.sh");

function cliEnsure(repo) {
  const { toMsys2Posix } = require("../../../bin/workflow/lib/workflow-init/spawn-env");
  // stdout goes to stderr too: the board preparation's messages must not mix into REPAIR=.
  const r = spawnSync("bash", ["-c", '. "$0" && ensure_project_ready "$1"', toMsys2Posix(ENSURE), repo], { stdio: ["ignore", 2, 2], windowsHide: true });
  return r.status === 0 ? { ok: true } : { ok: false, reason: r.error ? r.error.message : `ensure_project_ready exited ${r.status}` };
}

function main(argv) {
  const i = argv.indexOf("--repo");
  const repo = i >= 0 ? argv[i + 1] : "";
  if (!/^[A-Za-z0-9_.][A-Za-z0-9_.-]*\/[A-Za-z0-9_.][A-Za-z0-9_.-]*$/.test(repo || "")) {
    process.stderr.write("usage: repair.js --repo <owner/repo>\n");
    return 2;
  }
  const { judgeRepo } = require("../../../bin/lib/tracker-fields/judge");
  const r = repair({ judge: () => judgeRepo(repo), ensure: () => cliEnsure(repo) });
  for (const d of r.diagnostics) process.stderr.write(`repair: ${d.kind}: ${d.message}\n`);
  process.stdout.write(`REPAIR=${r.ok ? "ok" : "failed"}\n${r.reason ? `REASON=${r.reason}\n` : ""}`);
  return r.ok ? 0 : 1;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { repair };
