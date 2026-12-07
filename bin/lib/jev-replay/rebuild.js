"use strict";
// bin/lib/jev-replay/rebuild.js — the stage complexity detail-skip input rebuilt (#2985 D5):
// stage complexity has no decision record to check, so the input is built again by the
// production buildJevInput. The session's source artifacts are copied into a scratch dir, and a
// child process whose WORKFLOW_PLANS_DIR / WORKFLOW_STATE_DIR / AGENTS_STATE_DIR all point there
// builds it; the production dirs are only read. The scratch dir is removed afterwards.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const REPO = path.resolve(__dirname, "..", "..", "..");
const { artifactPathsFor } = require(path.join(REPO, "bin", "workflow", "lib", "jev-request-common.js"));
const { sha256 } = require("./inputs");

const CHILD = path.join(__dirname, "rebuild-child.js");
const STAGE = "complexity";
const TICKET_RE = /^[0-9a-f]{16}$/;
const PLACEHOLDER_TICKET = "0000000000000000";
const SECTION_SUFFIX = Object.freeze({ intent: "-intent.md", "issue body": "-context.md" });

// rebuildInput(sid, ticket) -> {ok: true, text, sha256} | {ok: false, reason}.
function rebuildInput(sid, ticket) {
  let arts;
  try { arts = artifactPathsFor(sid, STAGE); } catch (_e) { arts = []; }
  arts = arts.filter((a) => Object.prototype.hasOwnProperty.call(SECTION_SUFFIX, a.section));
  if (!arts.some((a) => a.section === "intent")) return { ok: false, reason: "no-intent" };
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "jev-replay-rebuild-"));
  try {
    const dirs = { plans: path.join(scratch, "plans"), wf: path.join(scratch, "wf"), state: path.join(scratch, "state") };
    for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
    // The scratch copies carry the session's own name: no session chain resolves there.
    for (const a of arts) fs.copyFileSync(a.file, path.join(dirs.plans, sid + SECTION_SUFFIX[a.section]));
    const env = Object.assign({}, process.env, {
      WORKFLOW_PLANS_DIR: dirs.plans, WORKFLOW_STATE_DIR: dirs.wf, AGENTS_STATE_DIR: dirs.state,
    });
    delete env.CLAUDE_CODE_SESSION_ID;
    const tid = TICKET_RE.test(ticket) ? ticket : PLACEHOLDER_TICKET;
    const r = spawnSync(process.execPath, [CHILD, sid, tid, STAGE],
      { env, cwd: scratch, encoding: "utf8", timeout: 60000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
    if (r.status !== 0) return { ok: false, reason: "build-failed" };
    let o;
    try { o = JSON.parse(r.stdout); } catch (_e) { return { ok: false, reason: "build-failed" }; }
    if (!o || typeof o.text !== "string") return { ok: false, reason: "build-failed" };
    return { ok: true, text: o.text, sha256: sha256(Buffer.from(o.text, "utf8")) };
  } finally {
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
  }
}

module.exports = { rebuildInput };
