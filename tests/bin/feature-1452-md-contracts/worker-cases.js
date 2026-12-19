"use strict";
// workers.js cases of tests/bin/feature-1452-md-contracts.js (#1452) that check-cases.js does not
// hold: the status checks and a table of worker-payload mutations. Holds no case markers.
const assert = require("node:assert");
const { test } = require("node:test");
const { contract } = require("./check-cases");

const W = "bin/worker-dispatch/workers";
const COPY = "skills/worktree-start/SKILL.md";
const BACKUP = "skills/worktree-end/SKILL.md";
const STAGE = "skills/issue-close-stage/SKILL.md";
const FINAL = "skills/issue-close-finalize/SKILL.md";
const DISPATCH = "skills/_shared/commit-push-dispatch.md";
const REGISTRY = "hooks/lib/worker-dispatch-registry.js";

const registry = (branchType) => `exports.workers = ${JSON.stringify({
  "commit-push": { payloadSpec: { message: { type: "string", required: true }, branch: { type: branchType, required: true } } },
  "issue-close-stage": { payloadSpec: { issue: { type: "number", required: true } } },
  "issue-close-finalize": { payloadSpec: { issue: { type: "number", required: true }, phase: { type: "enum:triage|close", required: true }, g5_decision: { type: "enum:yes|no" } } },
  "worktree-backup": { payloadSpec: { mode: { type: "enum:full" } } },
  "worktree-copy": { payloadSpec: { src: { type: "string" } } },
})};\n`;

function statusChecks(F) {
  const wt = {
    [`${W}/worktree-copy.js`]: 'return { status: "copied" };\nreturn { status: ok ? "copied" : "failed" };\n',
    [COPY]: "On `status: copied` go; on `status: failed` stop.\n",
    [`${W}/worktree-backup.js`]: 'return { status: "done" };\n',
    [BACKUP]: '## WE-5 Backup\n\nOn `status: done` continue; pass `mode: "full"`.\n\n## WE-6 Next\n\n`status: elsewhere`\n',
    [REGISTRY]: registry("derived-branch"),
  };
  contract(F, "the copy skill branches on every worktree-copy status (ternary arm included)", "worktree-worker-status", wt,
    { [COPY]: "On `status: copied` go.\n" }, "worktree-copy statuses: the md has [copied], the code has [copied, failed]");
  contract(F, "WE-5 branches only on a status worktree-backup returns", "worktree-worker-status", wt,
    { [BACKUP]: '## WE-5 Backup\n\nOn `status: done` or `status: gone`; pass `mode: "full"`.\n' }, "branches on status gone, worktree-backup never returns it");
  contract(F, "WE-5 passes only a mode the payloadSpec enum has", "worktree-worker-status", wt,
    { [BACKUP]: '## WE-5 Backup\n\nOn `status: done`; pass `mode: "partial"`.\n' }, "worktree-backup modes: the md has [partial], the code has [full]");
  contract(F, "WE-5 that branches on no status fails", "worktree-worker-status", wt,
    { [BACKUP]: '## WE-5 Backup\n\npass `mode: "full"`.\n' }, "WE-5 branches on no `status: X`");
  const close = {
    "bin/worker-dispatch/emit.js": 'reply({ status: "refused" });\n',
    [`${W}/issue-close-stage.js`]: 'exports.STATUS_VOCABULARY = ["staged", "failed"];\n',
    [`${W}/issue-close-finalize.js`]: 'exports.STATUS_VOCABULARY = ["closed"];\n',
    [STAGE]: "Status mapping: `staged` → a; `failed` → b; `refused` → c\n",
    [FINAL]: "On `closed` status continue.\nOn `refused` status stop.\n",
  };
  contract(F, "the finalize skill branches on the dispatcher refusal too", "close-worker-status", close,
    { [FINAL]: "On `closed` status continue.\n" }, "issue-close-finalize statuses: the md has [closed], the code has [closed, refused]");
  contract(F, "the stage mapping lists no status the worker lacks", "close-worker-status", close,
    { [STAGE]: "Status mapping: `staged` → a; `failed` → b; `refused` → c; `lost` → d\n" }, "issue-close-stage statuses: the md has [failed, lost, refused, staged]");
}

// One payload sentence per prefix PAYLOAD_LINE reads: "Payload keys…:", "carries:", "with payload", "Payload:".
const payload = {
  [REGISTRY]: registry("derived-branch"),
  [`${W}/issue-close-finalize.js`]: 'exports.REQUIRED_BY_PHASE = { triage: [], close: ["g5_decision"] };\n',
  [DISPATCH]: "Payload keys (all of them): `message` (not `bogus`).\n",
  [STAGE]: "The dispatch carries: `issue: N`.\n",
  [FINAL]: 'Dispatch with payload `issue`, `phase: "triage"`.\nDispatch with payload `issue`, `phase: "close"`, `g5_decision: "yes"`.\n',
  [BACKUP]: 'Payload: `mode: "full"`.\n',
  [COPY]: "Payload: `src`. Then `later` is free text.\n",
};

function payloadChecks(F) {
  const rows = [
    ["Payload keys…: an unknown key", { [DISPATCH]: "Payload keys: `message`, `bogus`.\n" }, "payload key bogus is not in the commit-push payloadSpec"],
    ["carries: an unknown key", { [STAGE]: "The dispatch carries: `issue: N`, `bogus`.\n" }, "payload key bogus is not in the issue-close-stage payloadSpec"],
    ["with payload: an unknown key", { [FINAL]: payload[FINAL].replace("`issue`, `phase: \"triage\"`", "`issue`, `bogus`, `phase: \"triage\"`") }, "payload key bogus is not in the issue-close-finalize payloadSpec"],
    ["Payload: an unknown key", { [COPY]: "Payload: `src`, `bogus`.\n" }, "payload key bogus is not in the worktree-copy payloadSpec"],
    ["a payloadSpec required key is missing", { [STAGE]: "The dispatch carries: `note`.\n", [REGISTRY]: registry("derived-branch").replace('"issue":{"type":"number","required":true}}', '"issue":{"type":"number","required":true},"note":{"type":"string"}}') }, "issue-close-stage payload lacks the required key issue"],
    ["a phase-specific REQUIRED_BY_PHASE key is missing", { [FINAL]: 'Dispatch with payload `issue`, `phase: "close"`.\n' }, "issue-close-finalize payload lacks the required key g5_decision"],
    ["a required key that is not derived-* must be passed", { [REGISTRY]: registry("string") }, "commit-push payload lacks the required key branch"],
    ["a sentence naming an unknown phase", { [FINAL]: 'Dispatch with payload `issue`, `phase: "reopen"`.\n' }, "payload sentence names no known phase: reopen"],
    ["a phase value outside the enum", { [FINAL]: `${payload[FINAL]}Then phase=reopen.\n` }, "phase reopen is not one of [close, triage]"],
    ["a g5_decision value outside the enum", { [FINAL]: `${payload[FINAL]}Then g5_decision=maybe.\n` }, "g5_decision maybe is not one of [no, yes]"],
    ["a skill without a payload sentence", { [COPY]: "nothing\n" }, "has no worktree-copy payload key sentence"],
  ];
  for (const [title, mutation, expected] of rows) contract(F, title, "worker-payload", payload, mutation, expected);
  test("worker-payload: a key named only after the sentence's first period or inside a parenthesis is not read", () => {
    const r = F.run(["--root", F.tree(payload), "--only", "worker-payload"]);
    assert.deepStrictEqual([r.rc, r.out], [0, ""], r.err);
  });
}

module.exports = { statusChecks, payloadChecks };
