"use strict";
// tests/lib/review-scope-fixture.js
// SSOT of the review_scope_manifest seed format for tests (#3193 D1): {v:3, head, files, detail}, where head
// is the commit the record was taken against, files maps a review-scope test path to its index oid ("-" when
// the index has no entry) and detail is the detail-plan hash or "none". Record after the plan approvals and
// the staged index the gate will see are in place. CLI (one line, or "ERR:<reason>" + exit 1):
//   inject <state-file> <repo-dir>          — a no-op unless review_tests is complete without a manifest; prints "ok"
//   record <state-file> <repo-dir>          — the recorded manifest JSON for the session the state file names
//   manifest <repo-dir> <files-json> [detail] — a hand-built manifest JSON whose head is the repo's HEAD
//   seed <files-json> [detail] [head]       — a hand-built manifest JSON (head defaults to FIXED_HEAD)
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const EVIDENCE = () => require(path.join(ROOT, "hooks/workflow-gate/review-tests-evidence.js"));
const MANIFEST_VERSION = 3;
// The head of a hand-built manifest that no repository backs (pure-function tests).
const FIXED_HEAD = "0123456789abcdef0123456789abcdef01234567";

// headOf(repoDir) -> the repo's HEAD commit oid, or null when it has none (an unborn branch).
function headOf(repoDir) {
  const r = spawnSync("git", ["-C", String(repoDir), "rev-parse", "--verify", "--quiet", "HEAD"], { encoding: "utf8", timeout: 10000 });
  const out = r.status === 0 ? String(r.stdout || "").trim() : "";
  return /^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(out) ? out : null;
}

// seedManifest(files, detail, head) -> a hand-built manifest in the seed format.
function seedManifest(files, detail = "none", head = FIXED_HEAD) {
  return { v: MANIFEST_VERSION, head, files: { ...(files || {}) }, detail };
}

// manifestOf(m) -> the record of a computeReviewScopeManifest result (its head is the base it used).
// A result without head keeps head null, never FIXED_HEAD, so a missing head is not masked.
function manifestOf(m) {
  return seedManifest(m.files, m.detail, m.head === undefined ? null : m.head);
}

// recordedManifest(sid, repoDir) -> the record for the scope the record side computes now.
function recordedManifest(sid, repoDir) {
  if (!process.env.WORKFLOW_STATE_DIR) throw new Error("WORKFLOW_STATE_DIR must be pinned");
  const m = EVIDENCE().computeReviewScopeManifest(repoDir, { sessionId: sid });
  if (!m.ok) throw new Error(`computeReviewScopeManifest: ${m.error}`);
  return manifestOf(m);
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

module.exports = { MANIFEST_VERSION, FIXED_HEAD, headOf, seedManifest, manifestOf, recordedManifest, injectFile };

if (require.main === module) {
  const [mode, a, b, c] = process.argv.slice(2);
  try {
    if (mode === "inject" || mode === "record") {
      if (!a || !b) throw new Error(`usage: ${mode} <state-file> <repo-dir>`);
      // The state file decides the store: readState resolves <WORKFLOW_STATE_DIR>/<sid>.json.
      process.env.WORKFLOW_STATE_DIR = path.dirname(path.resolve(a));
      if (mode === "inject") {
        injectFile(path.resolve(a), b);
        process.stdout.write("ok");
      } else {
        process.stdout.write(JSON.stringify(recordedManifest(path.basename(a).replace(/\.json$/, ""), b)));
      }
    } else if (mode === "seed") {
      if (!a) throw new Error("usage: seed <files-json> [detail] [head]");
      process.stdout.write(JSON.stringify(seedManifest(JSON.parse(a), b || "none", c || FIXED_HEAD)));
    } else if (mode === "manifest") {
      if (!a || !b) throw new Error("usage: manifest <repo-dir> <files-json> [detail]");
      process.stdout.write(JSON.stringify(seedManifest(JSON.parse(b), c || "none", headOf(a))));
    } else {
      throw new Error("usage: inject|record <state-file> <repo-dir> | manifest <repo-dir> <files-json> [detail] | seed <files-json> [detail] [head]");
    }
  } catch (e) {
    process.stdout.write("ERR:" + String((e && e.message) || e).split("\n")[0]);
    process.exit(1);
  }
}
