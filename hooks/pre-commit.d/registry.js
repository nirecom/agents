"use strict";
// Check registry of the pre-commit body (#2507, D2): run order, fail mode and read source of each
// check, and the agents-repo gate children (D7). The check contract every checks/<name>.js meets:
//   run({ context, snapshot, files }) -> { verdict, messages, details?, indexChanged? }
//   verdict: pass | block | warn | skip-rest | confirm-warn; messages: [{ stream, text }].
//   details.report (only while context.fullReport is set): the rows ./full-report.js takes as they are.
// A thrown check maps by failMode: closed blocks the commit, open prints a diagnostic and continues.

const path = require("path");

const FIELDS = ["name", "order", "failMode", "agentsRepoOnly", "mergeNarrowable", "visibilityGated", "readSource", "mutatesIndex", "earlyRun"];
const READ_SOURCES = new Set(["snapshot", "none", "working-tree", "working-tree-whole"]);
const GATE_READ_SOURCES = new Set(["snapshot", "working-tree", "working-tree-whole"]);

// [name, failMode, agentsRepoOnly, mergeNarrowable, visibilityGated, readSource, mutatesIndex, earlyRun]
// earlyRun: whether --full-report runs the check; false for one that judges the commit itself.
const ROWS = [
  ["enforce-worktree", "closed", false, false, false, "snapshot", false, false],
  ["settings-effort-unstage", "open", false, false, false, "snapshot", true, true],
  ["worktree-gitlink-unstage", "open", false, false, false, "snapshot", true, true],
  ["code-lang", "open", false, true, false, "snapshot", false, true],
  ["sh-exec-bit", "closed", false, true, false, "snapshot", false, true],
  ["prompt-extraction", "closed", true, true, false, "snapshot", false, true],
  ["tests-frontmatter", "open", false, true, false, "snapshot", false, true],
  ["agents-repo-gates", "closed", true, true, false, "snapshot", false, true],
  ["comment-block-size", "open", true, true, false, "snapshot", false, true],
  ["repo-visibility", "open", false, false, false, "none", false, true],
  ["env-file-block", "closed", false, false, true, "snapshot", false, false],
  ["outbound-scan", "closed", false, false, true, "snapshot", false, true],
];

const CHECKS = ROWS.map(([name, failMode, agentsRepoOnly, mergeNarrowable, visibilityGated, readSource, mutatesIndex, earlyRun], order) =>
  Object.freeze({ name, order, failMode, agentsRepoOnly, mergeNarrowable, visibilityGated, readSource, mutatesIndex, earlyRun }));

function gateMarkerName(cliPath) {
  const base = path.posix.basename(String(cliPath).replace(/\\/g, "/")).replace(/\.sh$/, "");
  return `agents-repo-gate-${base.toLowerCase().replace(/[^a-z0-9-]/g, "-")}`;
}

// [cliPath, module, what, doc, readSource, firstArg, mainCheckoutDependent]
// mainCheckoutDependent: whether the verdict also depends on files of the main checkout (./stale-base.js).
const GATE_ROWS = [
  ["bin/check-on-demand-rules.sh", "bin/lib/check-on-demand-rules.js", "on-demand rules-injection notation violations",
    "docs/architecture/claude-code/rules-injection.md", "working-tree-whole", "--staged", false],
  ["bin/check-session-id-ssot.sh", "bin/check-session-id-ssot/main.js", "session-id env reads bypassing the SSOT resolver",
    "docs/architecture/claude-code/session-id-resolution.md", "working-tree", "--staged", true],
  ["bin/check-migration-blocks.sh", "bin/lib/check-migration-blocks.js", "migration block format violations",
    "", "snapshot", "--staged", true],
  ["bin/check-plans-artifacts", "bin/check-plans-artifacts", "plans-dir names that are not registered artifacts",
    "docs/architecture/claude-code/state-dirs.md", "working-tree-whole", "--source", true],
  ["bin/check-plans-dir-isolation.sh", "bin/check-plans-dir-isolation/main.js", "test fixture isolation violations (plans dir, fixture git guard)",
    "rules/test/fixture-isolation.md", "snapshot", "--staged", true],
  ["bin/check-root-names.sh", "bin/check-root-names/main.js", "root-name and session-term violations",
    "docs/architecture/claude-code/root-names.md", "snapshot", "--staged", true],
  ["bin/check-md-contracts.sh", "bin/check-md-contracts/main.js", "prompt and doc contracts that drift from the code owning them",
    "docs/architecture/claude-code/md-contracts-check.md", "snapshot", "--staged", true],
];

const AGENTS_REPO_GATES = GATE_ROWS.map(([cliPath, module, what, doc, readSource, arg0, mainCheckoutDependent]) =>
  Object.freeze({ name: gateMarkerName(cliPath), cliPath, module, what, doc, readSource, args: Object.freeze([arg0]), mainCheckoutDependent }));

const WORKING_TREE_GATE = "bin/check-session-id-ssot.sh";

// validate(checks, gates) — throws on a registry that breaks the D2 / D7 declaration rules.
function validate(checks, gates) {
  if (!Array.isArray(checks) || !Array.isArray(gates)) throw new Error("registry: checks and gates must be arrays");
  const vis = checks.findIndex((c) => c && c.name === "repo-visibility");
  checks.forEach((c, i) => {
    for (const f of FIELDS) if (!c || !(f in c)) throw new Error(`registry: ${c && c.name} lacks field ${f}`);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(c.name)) throw new Error(`registry: bad check name ${c.name}`);
    if (c.failMode !== "closed" && c.failMode !== "open") throw new Error(`registry: ${c.name} failMode ${c.failMode}`);
    if (!READ_SOURCES.has(c.readSource)) throw new Error(`registry: ${c.name} readSource ${c.readSource}`);
    if (typeof c.earlyRun !== "boolean") throw new Error(`registry: ${c.name} earlyRun ${c.earlyRun}`);
    if (c.visibilityGated && (vis < 0 || i < vis)) throw new Error(`registry: ${c.name} is visibilityGated before repo-visibility`);
  });
  for (const g of gates) {
    if (!g || !GATE_READ_SOURCES.has(g.readSource)) throw new Error(`registry: gate ${g && g.cliPath} readSource ${g && g.readSource}`);
    if (g.readSource === "working-tree" && g.cliPath !== WORKING_TREE_GATE) {
      throw new Error(`registry: gate ${g.cliPath} may not read the working tree`);
    }
    if (typeof g.mainCheckoutDependent !== "boolean") {
      throw new Error(`registry: gate ${g.cliPath} mainCheckoutDependent ${g.mainCheckoutDependent}`);
    }
  }
  return true;
}

module.exports = { CHECKS, AGENTS_REPO_GATES, validate, gateMarkerName, FIELDS };
