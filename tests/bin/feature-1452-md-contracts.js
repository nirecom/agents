"use strict";
// Tests: bin/check-md-contracts/main.js, bin/check-md-contracts/tree.js, bin/check-md-contracts/literals.js, bin/check-md-contracts/markers.js, bin/check-md-contracts/values.js, bin/check-md-contracts/frontmatter.js, bin/check-md-contracts/workers.js, bin/check-md-contracts/vocab.js, bin/check-md-contracts/procedures.js, bin/check-md-contracts/md.js, bin/check-md-contracts/refs.js
// Tags: TL2, md-contracts, pre-commit, real-git, scope:issue-specific
// #1452: behavior of the prompt/doc contract checker over mock trees; no real prompt or doc is read.
// TL3 gap: the fixtures are minimal mock trees; whether each check still fits the real layout is
// shown only by running the checker over a real checkout (the pre-commit gate).
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");

for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR"]) delete process.env[k];
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f1452-md-contracts-"));
process.env.GIT_CEILING_DIRECTORIES = TMP;
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const F = require("./feature-1452-md-contracts/fixtures").makeFixtures(TMP, gitInit);
const checks = require("./feature-1452-md-contracts/check-cases");
const cli = require("./feature-1452-md-contracts/cli-cases");
const flags = require("./feature-1452-md-contracts/flag-cases");
const values = require("./feature-1452-md-contracts/value-cases");
const vocab = require("./feature-1452-md-contracts/vocab-cases");
const procs = require("./feature-1452-md-contracts/procedure-cases");
const workers = require("./feature-1452-md-contracts/worker-cases");
const refs = require("./feature-1452-md-contracts/ref-cases");

caseBegin("reference-checks", "bin/check-md-contracts/refs.js");
refs.refChecks(F);
caseEnd();

caseBegin("reference-check-sources-missing", "bin/check-md-contracts/refs.js");
refs.missingInputs(F);
caseEnd();

caseBegin("literal-checks", "bin/check-md-contracts/literals.js");
checks.literalChecks(F);
caseEnd();

caseBegin("marker-table", "bin/check-md-contracts/markers.js");
checks.markerChecks(F);
caseEnd();

caseBegin("value-checks", "bin/check-md-contracts/values.js");
checks.valueChecks(F);
caseEnd();

caseBegin("frontmatter-checks", "bin/check-md-contracts/frontmatter.js");
checks.frontmatterChecks(F);
caseEnd();

caseBegin("worker-checks", "bin/check-md-contracts/workers.js");
checks.workerChecks(F);
caseEnd();

caseBegin("vocabulary-checks", "bin/check-md-contracts/vocab.js");
checks.vocabChecks(F);
caseEnd();

caseBegin("procedure-checks", "bin/check-md-contracts/procedures.js");
checks.procedureChecks(F);
caseEnd();

caseBegin("claude-md-is-a-prompt", "bin/check-md-contracts/md.js");
checks.claudeMdIsPrompt(F);
caseEnd();

caseBegin("tool-flag-declaration-forms", "bin/check-md-contracts/literals.js");
flags.declarationForms(F);
flags.requireFollowing(F);
caseEnd();

caseBegin("value-checks-more", "bin/check-md-contracts/values.js");
values.verdictChecks(F);
values.valueChecks(F);
caseEnd();

caseBegin("vocabulary-checks-more", "bin/check-md-contracts/vocab.js");
vocab.vocabChecks(F);
caseEnd();

caseBegin("procedure-checks-more", "bin/check-md-contracts/procedures.js");
procs.upstreamChecks(F);
procs.namingChecks(F);
procs.reviewChecks(F);
caseEnd();

caseBegin("worker-status-checks", "bin/check-md-contracts/workers.js");
workers.statusChecks(F);
caseEnd();

caseBegin("worker-payload-table", "bin/check-md-contracts/workers.js");
workers.payloadChecks(F);
caseEnd();

caseBegin("required-literals-from-the-judged-index", "bin/check-md-contracts/literals.js");
cli.requiredLiterals(F);
caseEnd();

caseBegin("staged-judges-the-index", "bin/check-md-contracts/tree.js");
cli.stagedIndex(F);
caseEnd();

caseBegin("usage-and-input-errors-exit-2", "bin/check-md-contracts/main.js");
cli.exitTwo(F);
caseEnd();

caseBegin("command-line-exit-codes-through-the-wrapper", "bin/check-md-contracts/main.js");
cli.entrypoint(F);
caseEnd();
