"use strict";
// Tests: hooks/lib/issue-create-artifact.js, bin/github-issues/issue-create-claim
// Tags: TL1, hook, issue-create, claim, artifact, scope:issue-specific
// #2831: the final-artifact validator and the claim lifecycle shared by enforce-issue-create
// and the filing scripts. The claim dir lives under the pinned WORKFLOW_STATE_DIR.
// Assumed shapes (the detail plan's artifact-validator and claim sections): validateFinalArtifact -> {ok, reason, sha, targetRepo};
// claim -> {ok, reason}; peek -> a state string or {state}; the CLI prints sha= / target_repo=.

const { test, after } = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
const ROOT = path.resolve(__dirname, "..", "..");
const MOD_PATH = path.join(ROOT, "hooks", "lib", "issue-create-artifact.js");
const CLI = path.join(ROOT, "bin", "github-issues", "issue-create-claim");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2831-ica-"));
const TRANSCRIPTS = path.join(TMP, "transcripts");
fs.mkdirSync(TRANSCRIPTS);
after(() => { fs.rmSync(TMP, { recursive: true, force: true }); restore(); });

const CLAIMS = () => path.join(process.env.WORKFLOW_STATE_DIR, "issue-create-claims");
const loadMod = () => require(MOD_PATH);
let seq = 0;

// artifact(fields) — writes a final artifact (upheld, target_repo o/r) with overrides; returns its path.
function artifact(over, raw) {
  const p = path.join(TMP, `a-${++seq}.json`);
  if (raw !== undefined) { fs.writeFileSync(p, raw); return p; }
  const a = { schema_version: 3, verdict: "none", target: null, children: [], related: [], reason: `fixture ${seq}`,
    candidates: [], target_repo: "example-owner/example-repo", review: { status: "upheld" } };
  for (const [k, v] of Object.entries(over || {})) { if (v === undefined) delete a[k]; else a[k] = v; }
  fs.writeFileSync(p, JSON.stringify(a, null, 2) + "\n");
  return p;
}
const shaOf = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
function stateOf(r) {
  const s = typeof r === "string" ? r : (r && r.state);
  return s === "active" || s === "spent" ? s : "unclaimed";
}
function cli(args, env) {
  const e = { ...process.env, CLAUDE_TRANSCRIPT_BASE_DIR: TRANSCRIPTS, ...(env || {}) };
  if (!env || !("CLAUDE_CODE_SESSION_ID" in env)) delete e.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: e, cwd: TMP, timeout: 30000 });
  return { rc: r.status, out: r.stdout || "", err: r.stderr || "" };
}

caseBegin("validate-rejects-each-reason", "hooks/lib/issue-create-artifact.js");
test("#2831 validateFinalArtifact rejects each defect with its own reason", () => {
  const { validateFinalArtifact } = loadMod();
  const cases = [
    { name: "missing file", p: path.join(TMP, "absent.json") },
    { name: "not JSON", p: artifact(null, "{not json") },
    { name: "no review object", p: artifact({ review: undefined }) },
    { name: "review is a string", p: artifact({ review: "upheld" }) },
    { name: "review skipped", p: artifact({ review: { status: "skipped" } }) },
    { name: "review invalid", p: artifact({ review: { status: "invalid" } }) },
    { name: "no target_repo", p: artifact({ target_repo: undefined }) },
    { name: "target_repo not a slug", p: artifact({ target_repo: "example-repo" }) },
    { name: "target_repo with a space", p: artifact({ target_repo: "example-owner/ex repo" }) },
  ];
  const reasons = {};
  for (const { name, p } of cases) {
    const r = validateFinalArtifact(p);
    assert.strictEqual(r.ok, false, `${name}: ok`);
    assert.ok(typeof r.reason === "string" && r.reason.length > 0, `${name}: reason`);
    reasons[name] = r.reason;
  }
  const distinct = new Set([reasons["missing file"], reasons["not JSON"], reasons["no review object"],
    reasons["review skipped"], reasons["no target_repo"]]);
  assert.strictEqual(distinct.size, 5, `one reason per check: ${JSON.stringify(reasons)}`);
});
caseEnd();

caseBegin("validate-accepts-upheld-and-disputed", "hooks/lib/issue-create-artifact.js");
test("#2831 validateFinalArtifact accepts upheld / disputed and returns sha + targetRepo", () => {
  const { validateFinalArtifact } = loadMod();
  for (const status of ["upheld", "disputed"]) {
    const p = artifact({ review: { status } });
    const r = validateFinalArtifact(p);
    assert.strictEqual(r.ok, true, `${status}: ${JSON.stringify(r)}`);
    assert.strictEqual(r.sha, shaOf(p), `${status}: sha is the byte sha256`);
    assert.strictEqual(r.targetRepo, "example-owner/example-repo");
  }
});
caseEnd();

caseBegin("copied-path-same-sha", "hooks/lib/issue-create-artifact.js");
test("#2831 a copy at another path validates to the same sha and shares the claim", () => {
  const { validateFinalArtifact, claim } = loadMod();
  const p = artifact();
  const copy = path.join(TMP, "copied", "final.json");
  fs.mkdirSync(path.dirname(copy), { recursive: true });
  fs.copyFileSync(p, copy);
  const a = validateFinalArtifact(p);
  const b = validateFinalArtifact(copy);
  assert.strictEqual(b.sha, a.sha);
  assert.strictEqual(claim(a.sha).ok, true);
  assert.strictEqual(claim(b.sha).ok, false, "the copy is the same claim");
});
caseEnd();

caseBegin("read-target-repo-ignores-review", "hooks/lib/issue-create-artifact.js");
test("#2831 readTargetRepo returns target_repo even for a skipped review", () => {
  const { readTargetRepo } = loadMod();
  assert.strictEqual(readTargetRepo(artifact({ review: { status: "skipped" } })), "example-owner/example-repo");
});
caseEnd();

caseBegin("claim-wx-exclusive", "hooks/lib/issue-create-artifact.js");
test("#2831 claim is exclusive: the second claim of one sha is already-claimed", () => {
  const { claim, peek } = loadMod();
  const sha = shaOf(artifact());
  assert.strictEqual(stateOf(peek(sha)), "unclaimed");
  assert.strictEqual(claim(sha).ok, true);
  const again = claim(sha);
  assert.strictEqual(again.ok, false);
  assert.strictEqual(again.reason, "already-claimed");
  assert.strictEqual(stateOf(peek(sha)), "active");
  const body = JSON.parse(fs.readFileSync(path.join(CLAIMS(), `${sha}.json`), "utf8"));
  assert.strictEqual(body.state, "active");
});
caseEnd();

caseBegin("finish-branches", "hooks/lib/issue-create-artifact.js");
test("#2831 finish: no attempts releases; one attempt line or an unreadable attempts file is spent", () => {
  const { claim, recordAttempt, finish, peek } = loadMod();
  const rows = [
    { name: "no attempts -> release", prep: () => {}, want: "unclaimed" },
    { name: "one attempt -> spent", prep: (sha) => recordAttempt(sha), want: "spent" },
    { name: "unreadable attempts -> spent", prep: (sha) => fs.mkdirSync(path.join(CLAIMS(), `${sha}.attempts`)), want: "spent" },
  ];
  for (const { name, prep, want } of rows) {
    const sha = shaOf(artifact());
    assert.strictEqual(claim(sha).ok, true, `${name}: claim`);
    prep(sha);
    finish(sha);
    assert.strictEqual(stateOf(peek(sha)), want, name);
    if (want === "unclaimed") {
      assert.ok(!fs.existsSync(path.join(CLAIMS(), `${sha}.json`)), `${name}: claim file removed`);
      assert.strictEqual(claim(sha).ok, true, `${name}: a released claim can be taken again`);
    } else {
      assert.strictEqual(claim(sha).ok, false, `${name}: a spent claim is never taken again`);
    }
  }
});
caseEnd();

caseBegin("record-attempt-needs-active-claim", "hooks/lib/issue-create-artifact.js");
test("#2831 recordAttempt throws without an active claim", () => {
  const { recordAttempt } = loadMod();
  assert.throws(() => recordAttempt(shaOf(artifact())));
});
caseEnd();

caseBegin("cli-validate-and-claim", "bin/github-issues/issue-create-claim");
test("#2831 CLI validate / claim print sha= and refuse invalid artifacts and raw shas", () => {
  const good = artifact();
  const v = cli(["validate", good]);
  assert.strictEqual(v.rc, 0, v.err);
  assert.match(v.out, new RegExp(`^sha=${shaOf(good)}$`, "m"));
  assert.match(v.out, /^target_repo=example-owner\/example-repo$/m);
  assert.strictEqual(cli(["validate", artifact({ review: { status: "skipped" } })]).rc, 1);
  const skipped = artifact({ review: { status: "skipped" } });
  assert.notStrictEqual(cli(["claim", skipped]).rc, 0, "claim of a skipped artifact");
  assert.ok(!fs.existsSync(path.join(CLAIMS(), `${shaOf(skipped)}.json`)), "no claim file for a skipped artifact");
  const raw = shaOf(artifact());
  assert.notStrictEqual(cli(["claim", raw]).rc, 0, "claim by a raw sha");
  assert.ok(!fs.existsSync(path.join(CLAIMS(), `${raw}.json`)), "no claim file for a raw sha");
  const c = cli(["claim", good]);
  assert.strictEqual(c.rc, 0, c.err);
  assert.match(c.out, new RegExp(`^sha=${shaOf(good)}$`, "m"));
  assert.notStrictEqual(cli(["claim", good]).rc, 0, "second CLI claim is refused");
});
caseEnd();

caseBegin("cli-target-repo-and-records", "bin/github-issues/issue-create-claim");
test("#2831 CLI target-repo / record-attempt / record-created / finish exit codes", () => {
  const skipped = artifact({ review: { status: "skipped" } });
  const t = cli(["target-repo", skipped]);
  assert.strictEqual(t.rc, 0, t.err);
  assert.match(t.out, /example-owner\/example-repo/);
  const p = artifact();
  const sha = shaOf(p);
  assert.strictEqual(cli(["record-attempt", sha]).rc, 1, "record-attempt without a claim");
  assert.strictEqual(cli(["claim", p]).rc, 0);
  assert.strictEqual(cli(["record-attempt", sha]).rc, 0);
  assert.strictEqual(cli(["record-created", sha, "https://github.com/example-owner/example-repo/issues/1"]).rc, 0);
  assert.match(fs.readFileSync(path.join(CLAIMS(), `${sha}.created`), "utf8"), /issues\/1/);
  assert.strictEqual(cli(["finish", sha]).rc, 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(CLAIMS(), `${sha}.json`), "utf8")).state, "spent");
});
caseEnd();

caseBegin("cli-workflow-off", "bin/github-issues/issue-create-claim");
test("#2831 CLI workflow-off follows the session marker", () => {
  const sid = "f2831-ica-off";
  assert.strictEqual(cli(["workflow-off"], { CLAUDE_CODE_SESSION_ID: sid }).rc, 1, "no marker");
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.workflow-off`), '{"set_at":"2026-01-01T00:00:00.000Z"}\n');
  assert.strictEqual(cli(["workflow-off"], { CLAUDE_CODE_SESSION_ID: sid }).rc, 0, "marker set");
});
caseEnd();
