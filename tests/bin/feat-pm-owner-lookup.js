"use strict";
// Tests: bin/lib/pm-state/owner.js, bin/lib/pm-state/cli.js, bin/lib/forge-kind.js
// Tags: TL2, scope:common, pm-session, pm-id, owner, issue-2942, issue-3205
// #3205: `bin/pm-state owner` answers from the PM states only: the active PMs that list the issue, else the
// active PMs that list its nearest held ancestor (meta or not). It prints {id, name, session_id} | {pm:null};
// several holders and an undecidable read exit 1; --timeout-ms bounds the forge read; GitLab makes no forge call.
// TL3 gap (what this test does NOT catch):
// - a real GitHub sub-issue chain (the fake gh answers its shape);
// - resolveForgeTarget against a real self-hosted GitLab origin.
const { test, after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const P = require("../lib/pm-state-fixture");
const { ghEnv } = require("./feature-2941-pm-state-cli/gh-env");
const G = ghEnv("pm-owner-lookup-");
after(() => { G.restore(); restore(); });
const DONE_AT = "2026-12-01T00:00:00.000Z";
fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, "pm-id-migration.json"), JSON.stringify({ version: 1, local_done_at: DONE_AT, notes_done_at: DONE_AT, done_at: DONE_AT }));

let n = 0;
const sid = () => P.uuid(0x32050300 + (++n));
const seed = (o) => { const s = sid(); P.seedPm(s, P.pm(o)); return s; };
const R = (num) => ({ number: num, repo: "o/r" });
const I = (num) => ({ number: num, repo: "o/r" });

// owner(args, forgeKind?) -> {code, out, err, json, ms}: bin/lib/pm-state/cli.js main in process, home repo o/r.
function owner(args, forgeKind) {
  let out = "";
  let err = "";
  const t0 = Date.now();
  let code;
  try {
    code = P.load("bin/lib/pm-state/cli.js").main(["owner"].concat(args), {
      resolveOwnerRepoFromOrigin: () => ({ ok: true, ownerRepo: "o/r" }),
      forgeKindOf: () => forgeKind || "github",
      out: (s) => { out += s; }, err: (s) => { err += s; },
    });
  } catch (e) { code = -1; err += e.message; }
  let json;
  try { json = JSON.parse(out.trim()); } catch (_) { json = undefined; }
  return { code, out, err, json, ms: Date.now() - t0 };
}
const brief = (r) => JSON.stringify(r).slice(0, 600);

caseBegin("owner-reads-the-pm-states", "bin/lib/pm-state/owner.js");
test("O1 an active PM listing the issue -> {id, name, session_id}", () => {
  const s = seed({ id: "pm-ownaaaaaa", name: "PM-own1", issues: [I(10001)] });
  G.setMap({});
  const r = owner(["--issue", "#10001"]);
  assert.strictEqual(r.code, 0, brief(r));
  assert.deepStrictEqual(r.json, { id: "pm-ownaaaaaa", name: "PM-own1", session_id: s });
});
test("O2 an unlisted issue -> the PM listing its nearest ancestor wins over a farther one", () => {
  const near = seed({ id: "pm-nearaaaaa", name: "PM-near", issues: [I(10012)] });
  seed({ id: "pm-faraaaaaa", name: "PM-far", issues: [I(10013)] });
  G.setMap({ "o/r#10011": { parent: R(10012) }, "o/r#10012": { parent: R(10013) }, "o/r#10013": {} });
  const r = owner(["--issue", "#10011"]);
  assert.strictEqual(r.code, 0, brief(r));
  assert.deepStrictEqual(r.json, { id: "pm-nearaaaaa", name: "PM-near", session_id: near });
});
test("O3 a PM listing the issue itself beats a PM listing its ancestor", () => {
  const own = seed({ id: "pm-selfaaaaa", name: "PM-self", issues: [I(10021)] });
  seed({ id: "pm-ancaaaaaa", name: "PM-anc", issues: [I(10022)] });
  G.setMap({ "o/r#10021": { parent: R(10022) }, "o/r#10022": {} });
  assert.deepStrictEqual(owner(["--issue", "#10021"]).json, { id: "pm-selfaaaaa", name: "PM-self", session_id: own });
});
test("O4 an ended PM listing the issue holds nothing -> {pm:null}, exit 0", () => {
  seed({ id: "pm-endedaaaa", name: "PM-ended", issues: [I(10031)], archived_at: "2026-11-10T00:00:00.000Z" });
  G.setMap({ "o/r#10031": {} });
  const r = owner(["--issue", "#10031"]);
  assert.strictEqual(r.code, 0, brief(r));
  assert.deepStrictEqual(r.json, { pm: null });
});
test("O5 nobody lists the issue or any ancestor -> {pm:null}", () => {
  G.setMap({ "o/r#10041": { parent: R(10042) }, "o/r#10042": {} });
  const r = owner(["--issue", "#10041"]);
  assert.strictEqual(r.code, 0, brief(r));
  assert.deepStrictEqual(r.json, { pm: null });
});
test("O6 a PM renamed since an older generation answers with its current generation: same id, new name", () => {
  seed({ id: "pm-gensaaaaa", name: "PM-gens-old", issues: [I(10051)], current_since: "2026-11-01T00:00:00.000Z" });
  const cur = seed({ id: "pm-gensaaaaa", name: "PM-gens-new", issues: [I(10051)], current_since: "2026-11-06T00:00:00.000Z" });
  G.setMap({});
  const r = owner(["--issue", "#10051"]);
  assert.strictEqual(r.code, 0, brief(r));
  assert.deepStrictEqual(r.json, { id: "pm-gensaaaaa", name: "PM-gens-new", session_id: cur });
});
test("O7 two PMs listing the same issue -> exit 1 naming both, no owner printed", () => {
  seed({ id: "pm-twoaaaaaa", name: "PM-two-a", issues: [I(10061)] });
  seed({ id: "pm-twobbbbbb", name: "PM-two-b", issues: [I(10061)] });
  G.setMap({});
  const r = owner(["--issue", "#10061"]);
  assert.strictEqual(r.code, 1, brief(r));
  assert.match(r.err, /several PMs/);
  assert.match(r.err, /PM-two-a/);
  assert.match(r.err, /PM-two-b/);
  assert.strictEqual(r.json, undefined);
});
test("O8 two --issue flags -> {owners:[…]} in input order, one owner and one pm:null", () => {
  const s = seed({ id: "pm-manyaaaaa", name: "PM-many", issues: [I(10071)] });
  G.setMap({ "o/r#10072": {} });
  const r = owner(["--issue", "#10071", "--issue", "#10072"]);
  assert.strictEqual(r.code, 0, brief(r));
  assert.ok(Array.isArray(r.json && r.json.owners) && r.json.owners.length === 2, brief(r));
  assert.deepStrictEqual([r.json.owners[0].id, r.json.owners[0].name, r.json.owners[0].session_id], ["pm-manyaaaaa", "PM-many", s], brief(r));
  assert.strictEqual(r.json.owners[1].pm, null, brief(r));
});
test("O9 --timeout-ms bounds the forge read: a slow gh gives exit 1 within the bound, never {pm:null}", () => {
  // An active PM somewhere makes the ancestor walk necessary (with none, the answer is pm:null without gh).
  seed({ id: "pm-slowaaaaa", name: "PM-slow", issues: [I(10083)] });
  G.setMap({ "o/r#10081": { parent: R(10082) } });
  G.sleep(4000);
  let r;
  try { r = owner(["--issue", "#10081", "--timeout-ms", "500"]); } finally { G.sleep(null); }
  assert.strictEqual(r.code, 1, `undecidable is exit 1 (2 would be a usage error): ${brief(r)}`);
  assert.ok(r.ms < 3000, `owner waited ${r.ms} ms`);
  assert.strictEqual(r.json, undefined);
});
test("O9 a malformed --timeout-ms is a usage error (exit 2)", () => {
  assert.strictEqual(owner(["--issue", "#10082", "--timeout-ms", "soon"]).code, 2);
});
// #3222 (#3205 Step 15 of item 13-15): the contact target is the owner's current generation; a role=pm header kept
// in session-progress.md and a state naming the old session id are not inputs.
test("O10 after a generation change owner returns the new generation's session_id, whatever session-progress.md and old states hold", () => {
  const old = seed({ id: "pm-handaaaaa", name: "PM-hand", issues: [I(10101)], current_since: "2026-11-01T00:00:00.000Z" });
  const cur = seed({ id: "pm-handaaaaa", name: "PM-hand", issues: [I(10101)], current_since: "2026-11-07T00:00:00.000Z", upstream_session_id: old });
  const plans = process.env.WORKFLOW_PLANS_DIR;
  const reader = sid();
  P.seedState(reader);
  fs.writeFileSync(path.join(plans, `${reader}-session-progress.md`), `# Session progress\n\n## Facts to carry over\n\n- PM header: from-session=${old} pm-issues=#10101\n`);
  G.setMap({});
  const r = owner(["--issue", "#10101"]);
  assert.strictEqual(r.code, 0, brief(r));
  assert.deepStrictEqual(r.json, { id: "pm-handaaaaa", name: "PM-hand", session_id: cur }, brief(r));
  assert.notStrictEqual(cur, old);
});
caseEnd();

caseBegin("gitlab-makes-no-forge-call", "bin/lib/forge-kind.js");
test("K1 owner from a GitLab checkout answers from the direct listings without calling gh", () => {
  const s = seed({ id: "pm-gitlabaaa", name: "PM-gl", issues: [I(10092)] });
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "pm-owner-gitlab-"));
  try {
    gitInit(repo);
    cp.spawnSync("git", ["-C", repo, "remote", "add", "origin", "https://gitlab.com/o/r.git"], { encoding: "utf8", timeout: 20000 });
    G.setMap({ "o/r#10091": { parent: R(10092) } });
    const before = G.calls();
    const env = Object.assign({}, process.env);
    delete env.CLAUDE_CODE_SESSION_ID;
    const run = (num) => cp.spawnSync("bash", ["-c", '"$0" "$@"', P.fwd(path.join(P.ROOT, "bin", "pm-state")), "owner", "--issue", `o/r#${num}`], { cwd: repo, env, encoding: "utf8", timeout: 60000 });
    const child = run(10091);
    assert.strictEqual(child.status, 0, `${child.stdout}${child.stderr}`);
    assert.deepStrictEqual(JSON.parse(String(child.stdout).trim()), { pm: null }, "GitLab walks no sub-issue parent");
    const direct = run(10092);
    assert.strictEqual(direct.status, 0, `${direct.stdout}${direct.stderr}`);
    assert.deepStrictEqual(JSON.parse(String(direct.stdout).trim()), { id: "pm-gitlabaaa", name: "PM-gl", session_id: s });
    assert.strictEqual(G.calls() - before, 0, G.queries().slice(before).join("\n"));
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});
test("K2 forgeKindOf classifies the origin: github -> github, gitlab -> gitlab, none -> unknown", () => {
  const K = P.load("bin/lib/forge-kind.js");
  assert.strictEqual(typeof K.forgeKindOf, "function", "forgeKindOf is not exported");
  assert.strictEqual(K.forgeKindOf({ origin: "https://github.com/o/r.git" }), "github");
  assert.strictEqual(K.forgeKindOf({ origin: "git@gitlab.com:o/r.git" }), "gitlab");
  assert.strictEqual(K.forgeKindOf({ origin: "" }), "unknown");
});
test("K3 forgeKindOf without an origin reads the cwd's origin; a dir with no origin is unknown", () => {
  const K = P.load("bin/lib/forge-kind.js");
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "pm-forge-kind-"));
  try {
    gitInit(repo);
    assert.strictEqual(K.forgeKindOf({ cwd: repo }), "unknown");
    cp.spawnSync("git", ["-C", repo, "remote", "add", "origin", "https://gitlab.com/o/r.git"], { encoding: "utf8", timeout: 20000 });
    assert.strictEqual(K.forgeKindOf({ cwd: repo }), "gitlab");
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});
test("K4 the forge kind lives at bin/lib/forge-kind.js; the pm-field directory is gone", () => {
  assert.ok(!fs.existsSync(path.join(P.ROOT, "bin", "lib", "pm-field")), "bin/lib/pm-field still exists");
});
caseEnd();

// #3118: --holders lists every active PM holding the issue; several holders are an answer there, not a refusal.
caseBegin("owner-holders", "bin/lib/pm-state/cli.js");
const byId = (l) => l.slice().sort((a, b) => (a.id < b.id ? -1 : 1));
test("H1 --holders: none, one and several holders are exit 0 with the list", () => {
  const a = seed({ id: "pm-holdaaaaa", name: "PM-hold-a", issues: [I(10201), I(10202)] });
  const b = seed({ id: "pm-holdbbbbb", name: "PM-hold-b", issues: [I(10202)] });
  const A = { id: "pm-holdaaaaa", name: "PM-hold-a", session_id: a };
  const B = { id: "pm-holdbbbbb", name: "PM-hold-b", session_id: b };
  G.setMap({ "o/r#10203": {} });
  for (const [num, want] of [[10203, []], [10201, [A]], [10202, [A, B]]]) {
    const r = owner(["--issue", `#${num}`, "--holders"]);
    assert.strictEqual(r.code, 0, `#${num}: ${brief(r)}`);
    assert.deepStrictEqual(Object.keys(r.json || {}), ["holders"], brief(r));
    assert.deepStrictEqual(byId(r.json.holders), want, brief(r));
  }
});
test("H2 --holders of an unlisted issue lists every holder of its nearest held ancestor", () => {
  seed({ id: "pm-upperaaaa", name: "PM-upper-a", issues: [I(10212)] });
  seed({ id: "pm-upperbbbb", name: "PM-upper-b", issues: [I(10212)] });
  G.setMap({ "o/r#10211": { parent: R(10212) }, "o/r#10212": {} });
  const r = owner(["--issue", "#10211", "--holders"]);
  assert.strictEqual(r.code, 0, brief(r));
  assert.deepStrictEqual(byId(r.json.holders).map((h) => h.id), ["pm-upperaaaa", "pm-upperbbbb"], brief(r));
});
test("H3 --holders when the ancestors cannot be read: exit 1, no list", () => {
  seed({ id: "pm-undecaaaa", name: "PM-undec", issues: [I(10223)] });
  G.setMap({ "o/r#10221": { parent: R(10222) } });
  G.mode("fail");
  let r;
  try { r = owner(["--issue", "#10221", "--holders"]); } finally { G.mode(null); }
  assert.strictEqual(r.code, 1, brief(r));
  assert.strictEqual(r.json, undefined, brief(r));
});
test("H4 --holders takes exactly one --issue: two are a usage error (exit 2)", () => {
  seed({ id: "pm-usageaaaa", name: "PM-usage", issues: [I(10231)] });
  G.setMap({ "o/r#10232": {} });
  assert.strictEqual(owner(["--issue", "#10231", "--holders"]).code, 0, "one --issue is accepted");
  const r = owner(["--issue", "#10231", "--issue", "#10232", "--holders"]);
  assert.strictEqual(r.code, 2, brief(r));
  assert.strictEqual(r.json, undefined, brief(r));
});
test("H5 without --holders the output is unchanged: one owner object, pm:null, and several holders stay exit 1", () => {
  const a = seed({ id: "pm-plainaaaa", name: "PM-plain-a", issues: [I(10241), I(10242)] });
  seed({ id: "pm-plainbbbb", name: "PM-plain-b", issues: [I(10242)] });
  G.setMap({ "o/r#10243": {} });
  assert.deepStrictEqual(owner(["--issue", "#10241"]).json, { id: "pm-plainaaaa", name: "PM-plain-a", session_id: a });
  assert.deepStrictEqual(owner(["--issue", "#10243"]).json, { pm: null });
  const r = owner(["--issue", "#10242"]);
  assert.deepStrictEqual([r.code, r.json], [1, undefined], brief(r));
});
caseEnd();
