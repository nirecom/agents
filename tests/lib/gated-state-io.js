"use strict";
// Drop-in state-io for test fixtures: a glossary-gated completion (#2529) first gets the plan
// artifact and the glossary_check record it requires. Everything else is state-io unchanged.
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const io = require(path.join(ROOT, "hooks/workflow-state/state-io"));
const { gitInit } = require(path.join(ROOT, "tests/lib/harness"));
const { GLOSSARY_STEPS, completeWithRecord } = require(path.join(ROOT, "tests/lib/glossary-check-record"));
const SUFFIX = { clarify_intent: "intent", outline: "outline", detail: "detail" };

// The record binds to a throwaway repo inside the pinned state dir, removed with the case's tmp dir.
function glossaryRepoDir() {
  const repo = path.join(process.env.WORKFLOW_STATE_DIR, "glossary-repo");
  if (!fs.existsSync(repo)) gitInit(repo);
  return repo;
}

function markStep(sid, step, status, ...rest) {
  if (status !== "complete" || !GLOSSARY_STEPS.includes(step)) return io.markStep(sid, step, status, ...rest);
  const plan = SUFFIX[step] && path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-${SUFFIX[step]}.md`);
  if (plan && !fs.existsSync(plan)) {
    fs.mkdirSync(path.dirname(plan), { recursive: true });
    fs.writeFileSync(plan, "# Fixture\n\n## Issues\n\n- #1 fixture\n");
  }
  return completeWithRecord(sid, step, glossaryRepoDir(), (s, st, done) => io.markStep(s, st, done, ...rest));
}

module.exports = { ...io, markStep, glossaryRepoDir };
