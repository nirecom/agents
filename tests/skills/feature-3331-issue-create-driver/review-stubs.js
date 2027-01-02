"use strict";
// Stubs of the review step of the issue-create driver (#3342): the script that writes the material and the
// final artifact, the PM lookup, and the two peer CLIs. Shared by the IC-* and the feature-3342 driver tests.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const HEAD = (dir) => `#!/usr/bin/env node
"use strict";
const [fs, path, crypto] = ["fs", "path", "crypto"].map((m) => require(m));
const d = ${JSON.stringify(dir)};
const args = process.argv.slice(2);
const note = (v) => fs.appendFileSync(path.join(d, "calls"), JSON.stringify(v) + "\\n");
const set = (name) => { try { return fs.readFileSync(path.join(d, name), "utf8"); } catch { return ""; } };
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
`;

// issue-review: takes the flags of the real CLI and refuses any other; without --reply nobody answered.
const ISSUE_REVIEW = `note(args);
const takes = { request: ["--artifact", "--session", "--manifest"],
  settle: ["--artifact", "--out", "--request-id", "--reply", "--body-file", "--manifest", "--reviewer-kind", "--pm-id", "--model", "--session-model", "--session-model-source", "--switched"] }[args[0]] || [];
const usage = (why) => { process.stderr.write("issue-review: " + why + "\\n"); process.exit(2); };
for (let i = 1; i < args.length; i += 2) if (!takes.includes(args[i]) || !args[i + 1]) usage("bad argument " + args[i]);
for (const f of args[0] === "request" ? ["--artifact", "--session"] : ["--artifact", "--out", "--reviewer-kind", "--session-model", "--session-model-source"]) if (!flag(f)) usage("missing " + f);
if (args[0] === "request") {
  if (set("request-exit")) process.exit(1);
  const id = crypto.randomBytes(6).toString("hex");
  const file = (end) => path.join(process.env.WORKFLOW_PLANS_DIR, flag("--session") + "-issue-review-" + id + "-" + end).replace(/\\\\/g, "/");
  fs.writeFileSync(file("material.md"), "material");
  process.stdout.write("REQUEST_ID=" + id + "\\nMATERIAL_PATH=" + file("material.md") + "\\nREPLY_PATH=" + file("reply.json") + "\\n");
  process.exit(0);
}
const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
const survey = fs.readFileSync(flag("--artifact"), "utf8");
fs.writeFileSync(path.join(d, "artifact"), survey);
if (fs.existsSync(flag("--out"))) fs.writeFileSync(path.join(d, "leftover"), "");
const reply = flag("--reply") && fs.existsSync(flag("--reply"));
const staged = (flag("--reviewer-kind") === "pm" && set("final-pm")) || set("final");
const final = reply ? staged && JSON.parse(staged) : { ...JSON.parse(survey), review: { status: "invalid", detail: "no reviewer answered" } };
if (!final) process.exit(0);
const rows = flag("--manifest") && fs.readFileSync(flag("--manifest"), "utf8");
final.filing_content = { title_sha256: rows ? null : sha(JSON.parse(survey).proposal.title), body_sha256: rows ? null : sha(fs.readFileSync(flag("--body-file"))),
  manifest_sha256: rows ? sha(rows) : null, manifest_rows: rows ? rows.split("\\n").filter(Boolean).length : null };
fs.writeFileSync(flag("--out"), JSON.stringify(final));
process.stdout.write("REVIEW_STATUS=" + final.review.status + " REASON=" + (final.review.detail || "fixture") + "\\n");
`;

// issue-review-pm.js: the staged lookup; a pick is resolved against the staged candidates.
const PM_LOOKUP = `exports.findReviewPm = (sid, o = {}) => {
  note({ sid, repo: o.repo, pick: o.pick });
  const r = JSON.parse(set("answer"));
  const pm = o.pick && r.pms.find((p) => [p.name, p.id].includes(String(o.pick).trim()));
  return pm ? { ...r, dest: "pm", pm } : r;
};
`;

// find-peer: the staged address, or a peer that is not running. peer-msg: a header with the staged msg-id;
// verify takes only the message "ack <msg-id> <session>".
const FIND_PEER = `note(args);
if (set("probes") && !args.includes("--probe-wait")) { process.stdout.write("PROBE_COUNT=1\\nPROBE_TO_0=peer-row-1\\nPROBE_TEXT_0=[peer-probe v1] fixture-nonce\\nNEXT=fixture\\n"); process.exit(3); }
if (set("gone")) { process.stdout.write("REASON=not-in-list\\n"); process.exit(3); }
process.stdout.write("DESTINATION=peer-of-" + flag("--session") + "\\nDESTINATION_STAGE=0\\n");
`;
const PEER_MSG = `note(args);
if (args[0] === "header") process.stdout.write("[peer-msg v1] msg-id=" + set("msg-id") + " from=sid-fixture reply-to=peer-self\\n");
if (args[0] === "verify") process.exit(fs.readFileSync(flag("--ack-file"), "utf8").trim() === "ack " + flag("--msg-id") + " " + flag("--expect-session") ? 0 : 1);
`;

// reviewStubs(tmp) -> {files: {<repo path>: text}, review, pm, peer}; every control file lives under tmp.
function reviewStubs(tmp) {
  const dirs = Object.fromEntries(["issue-review", "pm-lookup", "find-peer", "peer-msg"].map((n) => [n, path.join(tmp, "review-stubs", n)]));
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  const put = (name, file, text) => (text ? fs.writeFileSync(path.join(dirs[name], file), text) : fs.rmSync(path.join(dirs[name], file), { force: true }));
  const calls = (name) => {
    const f = path.join(dirs[name], "calls");
    return fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  };
  const of = (sub) => calls("issue-review").filter((a) => a[0] === sub);
  const review = {
    file: (f) => path.join(dirs["issue-review"], f),
    calls: () => of("settle"),
    requests: () => of("request"),
    reset: () => { for (const f of ["calls", "final", "final-pm", "artifact", "leftover", "request-exit"]) put("issue-review", f); },
    stage: (final, kind) => put("issue-review", kind === "pm" ? "final-pm" : "final", final && JSON.stringify(final)),
    failRequest: () => put("issue-review", "request-exit", "1"),
  };
  const PM = { id: "pm-id-1", name: "Board PM", session_id: "sid-pm-1" };
  const pm = {
    PM,
    calls: () => calls("pm-lookup"),
    // found(pms): one PM is asked at once, several need the user's pick, none leaves the review to an agent.
    found: (pms = [PM]) => pm.answer({ dest: ["none", "pm"][pms.length] || "ask", rank: 1, pm: pms.length === 1 ? pms[0] : null, pms, reason: "", record: "pm-destination" }),
    answer: (a) => { put("pm-lookup", "calls"); put("pm-lookup", "answer", JSON.stringify({ pm: null, pms: [], ...a })); },
  };
  let n = 0;
  const peer = {
    found: () => { for (const f of ["calls", "gone", "probes"]) put("find-peer", f); put("peer-msg", "calls"); peer.msg = `m-fixture-${++n}`; put("peer-msg", "msg-id", peer.msg); },
    gone: () => put("find-peer", "gone", "1"),
    // probes(): the list alone does not tell which row is the PM; only a second look, after the probes, does.
    probes: () => put("find-peer", "probes", "1"),
    looks: () => calls("find-peer"),
    calls: () => calls("peer-msg"),
    ack: (o = {}) => `ack ${o.msg || peer.msg} ${o.from || PM.session_id}\n`,
  };
  const codex = path.join(tmp, "review-stubs", "codex-started");
  const files = {
    // The retired codex reviewer: a driver that still calls it must fail the case, not start codex.
    "bin/github-issues/review-survey-verdict-codex.sh": `#!/bin/bash\n: > "${codex.replace(/\\/g, "/")}"\nexit 1\n`,
    "bin/github-issues/issue-review": HEAD(dirs["issue-review"]) + ISSUE_REVIEW,
    "bin/lib/issue-review-pm.js": HEAD(dirs["pm-lookup"]) + PM_LOOKUP,
  };
  const peerFiles = { "bin/find-peer": HEAD(dirs["find-peer"]) + FIND_PEER, "bin/peer-msg": HEAD(dirs["peer-msg"]) + PEER_MSG };
  const assertNoCodex = () => {
    const started = fs.existsSync(codex);
    fs.rmSync(codex, { force: true });
    assert.ok(!started, "the driver started the codex reviewer");
  };
  return { files, peerFiles, review, pm, peer, assertNoCodex };
}

// reviewerPrompt(r) -> the JSON prompt of the reviewer launch in r, or null when r launches no reviewer.
function reviewerPrompt(r) {
  if (r.kv.ACTION !== "launch-worker" || r.kv.WORKER !== "issue-create-reviewer") return null;
  const prompt = JSON.parse(r.lines.find((l) => l.startsWith("WORKER_PROMPT=")).slice("WORKER_PROMPT=".length));
  assert.deepStrictEqual(Object.keys(prompt).sort(), ["dispatch_directive", "material_path", "reply_path"], r.show);
  assert.match(prompt.dispatch_directive, /^Read `.*\/rules\/shell-commands\.md` /, "the agent type has no injected rules, so it gets the Read form");
  return prompt;
}

module.exports = { reviewStubs, reviewerPrompt };
