"use strict";
// What is left to do on the issues of a split that ended early (#2581). It looks at what is there now and prints only
// what is missing, so an interrupted close is resumed by the same call.

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const R = require("../../../../bin/lib/skill-driver/release");
const { releasePartsOf } = require("../../../../hooks/workflow-state/release-parts");

const { step, run, tool, need } = F;
const CLOSE = "bin/github-issues/close-completed.sh";
const OUTCOME = "bin/issue-close-write-outcome.js";

const inRepo = (repo) => (repo ? ["--repo", repo] : []);

function view(ref, field, jq) {
  const r = F.exec("gh", ["issue", "view", String(ref.number), ...inRepo(ref.repo), "--json", field, "--jq", jq], {});
  need(r.code === 0, `issue #${ref.number} cannot be read: ${F.oneLine(r.err) || "gh failed"}`);
  return r.out;
}

// An open issue is closed here whether its PR closes it or only refers to it: the finalizer takes a closed one.
function isOpen(ref) {
  const state = view(ref, "state", ".state").trim();
  need(["OPEN", "CLOSED"].includes(state), `the state of issue #${ref.number} cannot be read`);
  return state === "OPEN";
}

const closeAll = (c, refs, parts, main) => {
  const open = refs.filter(isOpen);
  return [
    R.partsDispatches(c, parts, main),
    open.map((ref) => run(tool(CLOSE, ...inRepo(ref.repo), String(ref.number)))),
  ];
};

function commentFile(c, parts, marker) {
  const list = R.releasedParts(c, parts);
  const file = `${c.plansDir.replace(/\\/g, "/")}/${c.sid}-release-parts-comment.md`;
  const { followup } = parts.ended;
  const text = [
    marker,
    "The session that closes this issue copies the PRs and the notes below into its History Notes.",
    "",
    "Released so far:",
    ...list.map((d) => `- ${d.env.PR_URL}`),
    "",
    R.partsNotes(list).trimEnd(),
    ...(followup ? ["", `Follow-up issue: #${followup}`] : []),
  ].join("\n");
  fs.writeFileSync(file, `${text}\n`);
  return file;
}

function keepOpen(c, refs, parts, main) {
  const marker = `<!-- release-parts-kept-open: ${c.sid} -->`;
  const missing = refs.filter((ref) => !view(ref, "comments", ".comments[].body").includes(marker));
  const file = missing.length > 0 ? commentFile(c, parts, marker) : "";
  const out = R.controlFile(c.sid, "issue-close-outcome.json");
  const home = R.ownerRepo(main);
  return [
    missing.map(({ number, repo }) => run(["gh", "issue", "comment", String(number), ...inRepo(repo), "--body-file", F.q(file)].join(" "))),
    refs.map(({ number, repo }) => run(tool(OUTCOME, "--session-id", c.sid, "--out-file", out,
      ...(repo ? ["--issue-repo", repo] : []), "--owner-repo", home, String(number), "kept_open", "in_comment", "no", "no", "unchanged"))),
  ];
}

// settle(c, state, refs) -> null when no split was ended, else {close, body}.
function settle(c, state, refs) {
  const parts = releasePartsOf(state);
  if (!parts || !parts.ended || parts.ended.total < 1) return null;
  const { wt: main } = R.checkout();
  const { close } = parts.ended;
  return { close, body: [
    step(`The split ended after release part ${parts.ended.total}; the issue is ${close ? "closed" : "kept open"}.`),
    close ? closeAll(c, refs, parts, main) : keepOpen(c, refs, parts, main),
  ] };
}

module.exports = { settle };
