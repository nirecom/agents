"use strict";
// tests/lib/review-scope-fixture.js
// Since #3143 a complete review_tests counts at the commit gate only with a v2 review-scope manifest
// ({v:2, files, detail}) matching the current scope: the staged tests plus the detail-plan hash. A
// fixture that seeds review_tests complete records one built by the real computeReviewScopeManifest,
// so the fixture tracks the gate's own scope rule. Run it after the plan approvals are bound (a detail
// complete without one projects as pending) and after the staged index the gate will see is in place.
// CLI: inject <state-file> <repo-dir> — a no-op unless review_tests is recorded complete without a
// manifest. Prints "ok", or one "ERR:<reason>" line + exit 1.
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const EVIDENCE = () => require(path.join(ROOT, "hooks/workflow-gate/review-tests-evidence.js"));

// recordedManifest(sid, repoDir) -> {v:2, files, detail} for the scope the gate computes now.
function recordedManifest(sid, repoDir) {
  if (!process.env.WORKFLOW_STATE_DIR) throw new Error("WORKFLOW_STATE_DIR must be pinned");
  const m = EVIDENCE().computeReviewScopeManifest(repoDir, { sessionId: sid });
  if (!m.ok) throw new Error(`computeReviewScopeManifest: ${m.error}`);
  return { v: 2, files: { ...m.files }, detail: m.detail };
}

function rawReviewTests(state) {
  if (Array.isArray(state.events)) {
    const st = state.events.filter((e) => e.kind === "step_status" && e.step === "review_tests").pop();
    const has = state.events.some((e) => e.kind === "step_annotation" && e.step === "review_tests" &&
      e.key === "review_scope_manifest" && e.value);
    return { complete: !!st && st.status === "complete", hasManifest: has };
  }
  const entry = (state.steps || {}).review_tests || {};
  return { complete: entry.status === "complete", hasManifest: !!entry.review_scope_manifest };
}

// injectFile(file, repoDir): v2 (events[]) gets a step_annotation event; v1 gets the step field.
function injectFile(file, repoDir) {
  const sid = path.basename(file).replace(/\.json$/, "");
  const before = rawReviewTests(JSON.parse(fs.readFileSync(file, "utf8")));
  if (!before.complete || before.hasManifest) return;
  const manifest = recordedManifest(sid, repoDir);
  // readState may have migrated the file on disk, so the raw shape is read again here.
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  if (Array.isArray(state.events)) {
    const seq = state.events.reduce((m, e) => Math.max(m, Number(e.seq) || 0), 0) + 1;
    const at = (state.events[state.events.length - 1] || {}).at || new Date().toISOString();
    state.events.push({ kind: "step_annotation", step: "review_tests", key: "review_scope_manifest",
      value: manifest, at, seq, provenance: "observed", origin: "test-fixture" });
  } else {
    state.steps.review_tests.review_scope_manifest = manifest;
  }
  fs.writeFileSync(file, JSON.stringify(state, null, 2));
}

module.exports = { recordedManifest, injectFile };

if (require.main === module) {
  const [mode, file, repoDir] = process.argv.slice(2);
  try {
    if (mode !== "inject" || !file || !repoDir) throw new Error("usage: inject <state-file> <repo-dir>");
    // The state file decides the store: readState resolves <WORKFLOW_STATE_DIR>/<sid>.json.
    process.env.WORKFLOW_STATE_DIR = path.dirname(path.resolve(file));
    injectFile(path.resolve(file), repoDir);
    process.stdout.write("ok");
  } catch (e) {
    process.stdout.write("ERR:" + String((e && e.message) || e).split("\n")[0]);
    process.exit(1);
  }
}
