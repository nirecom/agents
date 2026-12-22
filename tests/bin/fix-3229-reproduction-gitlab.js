"use strict";
// tests/bin/fix-3229-reproduction-gitlab.js
// Tests: bin/workflow/reproduction-evidence, bin/workflow/lib/reproduction-evidence/disclosure-forge.js
// Tags: TL2, fix-3229, reproduction-evidence, waiver, disclosure, gitlab, glab-stub, fail-closed, scope:issue-specific, pwsh-not-required
// #3229: the waiver's disclosure line reaches a GitLab merge request as it reaches a GitHub pull request, and a
// remote the two host resolvers do not agree on is never written to. gh and glab are stubs; nothing leaves the host.
// TL3 gap: a real glab against a real GitLab merge request is not exercised.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../lib/worktree-leftover-fixture");
const R = require("../lib/reproduction-record-fixture");
const { makeGh3229Stub } = require("../lib/fix-3229-gh-stub");
const { makeGlab3229Stub } = require("../lib/fix-3229-glab-stub");

const restore = isolate();
const BASE = F.makeBase("f3229gl-");
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(BASE, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
// Neutral host configuration: an empty global .env, and no GitLab host but what a case sets.
const CONF = path.join(BASE, "agents-stub");
fs.mkdirSync(CONF);
fs.writeFileSync(path.join(CONF, ".env"), "");
process.env.AGENTS_MAIN_ROOT = CONF;
for (const k of ["CLAUDE_PROJECT_DIR", "GITLAB_HOSTNAME", "GITLAB_SSH_HOSTNAME"]) delete process.env[k];
process.chdir(BASE);
process.on("exit", () => { process.chdir(os.tmpdir()); restore(); fs.rmSync(BASE, { recursive: true, force: true }); });

const CLI = F.rel("bin/workflow/reproduction-evidence");
const FORGE = "bin/workflow/lib/reproduction-evidence/disclosure-forge.js";
const GH = makeGh3229Stub(path.join(BASE, "gh-stub"));
const GLAB = makeGlab3229Stub(path.join(BASE, "glab-stub"));
const BRANCH = "fix/3229-gitlab";
const REASON = "no lab hardware to reproduce the crash";
const LINE = `Unverified reproduction: ${REASON}`;
const GITLAB = "https://gitlab.com/group/project.git";
const BODY = "## Summary\n\nfix the crash\n";
const MR = (o) => Object.assign({ iid: 7, state: "opened", source_branch: BRANCH, description: BODY,
  updated_at: "2026-12-01T00:00:00Z", web_url: "https://gitlab.com/group/project/-/merge_requests/7" }, o);
// OTHERS: merge requests of another branch, updated later than any of this branch; the first one is open.
const other = (iid, state) => MR({ iid, state, source_branch: "other", updated_at: `2026-12-${iid}T00:00:00Z`,
  web_url: `https://gitlab.com/group/project/-/merge_requests/${iid}` });
const OTHERS = [other(20, "opened"), other(21, "closed")];

let n = 0;
function repoWith(url) {
  const repo = F.makeRepo(path.join(BASE, `r${++n}`));
  F.git(["-C", repo, "checkout", "-q", "-B", BRANCH]);
  F.git(["-C", repo, "remote", "add", "origin", url]);
  return repo;
}
// waived(url, reason): a bug-fix session on a repo of that origin whose only evidence is a waiver.
function waived(url = GITLAB, reason = REASON) {
  const repo = repoWith(url);
  const sid = R.newSession(`s3229gl-${n}`, { branch: BRANCH, cwd: repo });
  R.waive(sid, reason);
  return { sid, repo };
}
const envOf = (o = {}) => Object.assign(GLAB.env({ mrs: o.mrs, fail: o.fail, base: GH.env({ prState: "FAIL" }) }), o.env);
// Called from outside the repo: the session's checkout decides which project and branch are asked for.
function cli(s, env, cmd, ...args) {
  const r = F.runNode([CLI, cmd, "--session", s.sid, ...args], { cwd: BASE, env, timeout: 60000 });
  return { rc: r.rc, text: r.out + r.err, show: `${cmd}: rc=${r.rc} ${(r.out + r.err).trim().slice(0, 500)}` };
}
const puts = (env) => GLAB.calls(env).filter((c) => c.args.includes("PUT"));
// recordedRunPasses(s, env): the way out a stopped waiver has on every remote.
function recordedRunPasses(s, env, label) {
  const p = path.join(BASE, `${s.sid}.sh`);
  fs.writeFileSync(p, "echo fixed\nexit 0\n");
  const run = cli(s, env, "run", "--script", p);
  assert.equal(run.rc, 0, `${label}: ${run.show}`);
  const c = cli(s, env, "check");
  assert.equal(c.rc, 0, `${label}: ${c.show}`);
}

caseBegin("a gitlab waiver is disclosed once and then passes", "bin/workflow/reproduction-evidence");
test("check stops without the line, disclose adds it to the MR, check passes, a second disclose sends nothing", () => {
  const s = waived();
  const env = envOf({ mrs: [...OTHERS, MR()] });
  const before = cli(s, env, "check");
  assert.notEqual(before.rc, 0, before.show);
  assert.match(before.text, /reproduction-evidence disclose/, `the way out is the disclosure: ${before.show}`);
  const d1 = cli(s, env, "disclose");
  assert.equal(d1.rc, 0, d1.show);
  assert.match(d1.text, /DISCLOSE=added/, d1.show);
  assert.deepEqual(GLAB.mrs(env).filter((m) => m.iid !== 7), OTHERS, "the merge requests of other branches are untouched");
  const text = GLAB.mrs(env).find((m) => m.iid === 7).description;
  assert.ok(text.startsWith(BODY.trim()) && text.split(LINE).length === 2, `the body is kept, the line added once: ${text}`);
  const [put] = puts(env);
  assert.ok(!put.args.join(" ").includes("Unverified"), "the body travels on stdin, not in argv");
  assert.ok(put.args.join(" ").includes("--hostname gitlab.com"), put.args.join(" "));
  assert.ok(put.args.includes("projects/group%2Fproject/merge_requests/7"), put.args.join(" "));
  const after = cli(s, env, "check");
  assert.equal(after.rc, 0, after.show);
  assert.match(after.text, /REPRODUCTION=waived/, after.show);
  const d2 = cli(s, env, "disclose");
  assert.equal(d2.rc, 0, d2.show);
  assert.match(d2.text, /DISCLOSE=already-present/, d2.show);
  assert.equal(puts(env).length, 1, "one update in all");
  assert.deepEqual(GH.calls(env), [], "gh is not asked on a GitLab remote");
});
test("no MR of this branch yet: check passes as waived and disclose sends nothing, whatever other branches have", () => {
  const s = waived();
  const env = envOf({ mrs: OTHERS });
  const c = cli(s, env, "check");
  assert.equal(c.rc, 0, c.show);
  assert.match(c.text, /REPRODUCTION=waived/, c.show);
  const d = cli(s, env, "disclose");
  assert.match(d.text, /DISCLOSE=no-pr/, d.show);
  assert.deepEqual(puts(env), []);
});
test("a self-hosted GitLab reached over its ssh host: glab is called with the web host", () => {
  const s = waived("ssh://git@ssh.gl.example.com/group/project.git");
  const hosts = { GITLAB_HOSTNAME: "gl.example.com", GITLAB_SSH_HOSTNAME: "ssh.gl.example.com" };
  const web = "https://gl.example.com/group/project/-/merge_requests/7";
  // The same project path on gitlab.com holds an undisclosed MR of the same branch.
  const env = envOf({ mrs: [MR(), MR({ description: `${BODY}\n- ${LINE}\n`, web_url: web })], env: hosts });
  const c = cli(s, env, "check");
  assert.equal(c.rc, 0, c.show);
  assert.ok(GLAB.calls(env).every((x) => x.args.join(" ").includes("--hostname gl.example.com")), JSON.stringify(GLAB.calls(env)));
});
caseEnd();

caseBegin("a gitlab MR that must not or cannot be edited stops", "bin/workflow/reproduction-evidence");
test("a closed or merged MR is not edited", () => {
  for (const [state, word] of [["closed", "CLOSED"], ["merged", "MERGED"]]) {
    const s = waived();
    const env = envOf({ mrs: [...OTHERS, MR({ state })] });
    const d = cli(s, env, "disclose");
    assert.notEqual(d.rc, 0, `${state}: ${d.show}`);
    assert.match(d.text, new RegExp(`${word}.*nothing edited`), `${state}: ${d.show}`);
    assert.deepEqual(puts(env), [], state);
  }
});
test("a line the outbound scan rejects is never sent", () => {
  // Assembled here so that this file itself carries no private address.
  const s = waived(GITLAB, `only seen on ${["192", "168", "13", "37"].join(".")}`);
  const env = envOf({ mrs: [MR()] });
  const d = cli(s, env, "disclose");
  assert.notEqual(d.rc, 0, d.show);
  assert.match(d.text, /outbound scan/, d.show);
  assert.deepEqual(puts(env), []);
});
test("a failed read stops check, a failed update stops disclose, and a recorded run passes after either", () => {
  const read = waived();
  const readEnv = envOf({ mrs: [MR({ description: `- ${LINE}` })], fail: "all" });
  const c = cli(read, readEnv, "check");
  assert.notEqual(c.rc, 0, c.show);
  assert.ok(GLAB.calls(readEnv).length > 0, `glab was asked: ${c.show}`);
  assert.match(c.text, /reproduction run|reproduction-evidence run/i, `the way out: ${c.show}`);
  recordedRunPasses(read, readEnv, "unreadable MR");
  const env = envOf({ mrs: [MR()], fail: "PUT" });
  const d = cli(waived(), env, "disclose");
  assert.notEqual(d.rc, 0, d.show);
  assert.equal(puts(env).length, 1, `the update was tried once: ${d.show}`);
  assert.doesNotMatch(d.text, /DISCLOSE=added/, d.show);
});
caseEnd();

// url, env: remotes no host may be picked for. The first two are read as a different forge by the two resolvers.
const STOPPED = [
  ["ssh host known, web host not", "git@ssh.gl.example.com:group/project.git", { GITLAB_SSH_HOSTNAME: "ssh.gl.example.com" }],
  ["ssh.github.com", "ssh://git@ssh.github.com:443/example/repo.git", {}],
  ["neither forge", "https://git.example.org/example/repo.git", {}],
];

caseBegin("a remote the resolvers do not agree on stops the waiver", "bin/workflow/reproduction-evidence");
test("check and disclose stop without asking any forge, and a recorded run passes", () => {
  for (const [label, url, hosts] of STOPPED) {
    const s = waived(url);
    const env = envOf({ mrs: [MR({ description: `- ${LINE}` })], env: hosts });
    const c = cli(s, env, "check");
    assert.notEqual(c.rc, 0, `${label}: ${c.show}`);
    assert.match(c.text, /reproduction run|reproduction-evidence run/i, `${label}: the way out: ${c.show}`);
    const d = cli(s, env, "disclose");
    assert.notEqual(d.rc, 0, `${label}: ${d.show}`);
    assert.deepEqual([GH.calls(env), GLAB.calls(env)], [[], []], `${label}: a forge was asked`);
    recordedRunPasses(s, env, label);
  }
});
caseEnd();

caseBegin("disclosureForge picks a host or says why not", "bin/workflow/lib/reproduction-evidence/disclosure-forge.js");
test("GitHub and GitLab give a host with both body functions; anything else gives an error and no host", () => {
  const forge = F.need(FORGE, "disclosureForge");
  const at = (url, hosts = {}) => {
    Object.assign(process.env, hosts);
    try { return forge(url === null ? F.makeRepo(path.join(BASE, `r${++n}`)) : repoWith(url)); } finally { for (const k of Object.keys(hosts)) delete process.env[k]; }
  };
  for (const url of ["https://github.com/example/repo.git", GITLAB, "git@gitlab.com:group/project.git"]) {
    const r = at(url);
    assert.ok(r.host && !r.error, `${url}: ${JSON.stringify(r)}`);
    for (const f of ["pullRequestBodyForBranch", "updatePullRequestBody"]) assert.equal(typeof r.host[f], "function", `${url}: ${f}`);
  }
  for (const [label, url, hosts] of [...STOPPED, ["a gitlab URL without a project", "https://gitlab.com/", {}], ["no origin", null, {}]]) {
    const r = at(url, hosts);
    assert.ok(!r.host && typeof r.error === "string" && r.error.length > 0, `${label}: ${JSON.stringify(r)}`);
  }
});
caseEnd();
