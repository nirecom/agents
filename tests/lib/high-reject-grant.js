"use strict";
// Shared fixture (#3229 S3): records the user's WORKFLOW_HIGH_REJECT_ACCEPTED grant through the real
// high-reject handler, so a test can `concern-ledger reject` a HIGH concern. Not a test on its own.
// Usage: node high-reject-grant.js <sid> <ledger format> <discrim>  (WORKFLOW_STATE_DIR pinned by the caller)
// Seeds an initial state when <sid> has none. Exit 0 only when the grant is handled and applied.

const path = require("node:path");
const ROOT = path.join(__dirname, "..", "..");
const S = require(path.join(ROOT, "hooks", "workflow-state", "state-io"));
const { handle } = require(path.join(ROOT, "hooks", "workflow-mark", "high-reject-handler"));

const [sid, fmt, discrim] = process.argv.slice(2);
if (!sid || !fmt || !discrim) {
  process.stderr.write("usage: high-reject-grant.js <sid> <format> <discrim>\n");
  process.exit(2);
}
if (!S.readState(sid)) S.writeState(sid, S.createInitialState(sid, { cwd: process.cwd(), git_branch: "feature/fixture" }));
const unapplied = [];
const handled = handle({
  cmd: `echo "<<WORKFLOW_HIGH_REJECT_ACCEPTED: fmt=${fmt} discrim=${discrim} the user approved this reject>>"`,
  sessionId: sid, repoCwd: process.cwd(), toolCwd: process.cwd(),
  pushMessage: () => {}, pushUnapplied: (m) => unapplied.push(String(m)),
});
if (handled !== true || unapplied.length) {
  process.stderr.write(`high-reject-grant: not applied: ${unapplied.join(" | ")}\n`);
  process.exit(1);
}
