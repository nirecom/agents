"use strict";
// Tests: bin/sweep-issues/moved-paths.js, bin/sweep-issues/moves-tsv.js, bin/sweep-issues/sweep-io.js
// Tags: TL2, bin, sweep-issues, moved-paths, git-history, parser, table-driven, spawn, timeout, windows-paths, scope:issue-specific
// #2708: moved-paths.js alone decides whether a path from an issue still exists, moved or is gone.
// sweep-io.js is the `run` through which it and the other sweep modules start git, gh and bash.
// The cases live in feature-2708-moved-paths/; this file is the dispatcher. `git log` is replaced
// only in the failure cases.
// TL3 gap (what this test does NOT catch):
// - the time `git log -M -l0` takes on the real history of this repository.
// - the exact warning a future git prints when it skips rename detection; the texts here are stubs.
// - a real gh or `git ls-remote` that hangs on the network until its own time limit.

const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f2708-moved-")));
const EMPTY_CONFIG = path.join(TMP, "gitconfig");
fs.writeFileSync(EMPTY_CONFIG, "");
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete process.env[name];
Object.assign(process.env, { GIT_CONFIG_GLOBAL: EMPTY_CONFIG, GIT_CONFIG_NOSYSTEM: "1", GIT_CEILING_DIRECTORIES: TMP, GIT_ALLOW_PROTOCOL: "file" });
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const F = require("./feature-2708-moved-paths/fixtures").makeFixtures(TMP, gitInit);
const P = require("./feature-2708-moved-paths/classify-cases");
const T = require("./feature-2708-moved-paths/tsv-cases");
const C = require("./feature-2708-moved-paths/cli-cases");
const S = require("./feature-2708-moved-paths/sweep-io-cases");

caseBegin("classifyPath on a complete history", "bin/sweep-issues/moved-paths.js");
P.completeChecks(F);
caseEnd();

caseBegin("loadHistory reads a complete history once", "bin/sweep-issues/moved-paths.js");
P.loadChecks(F);
caseEnd();

caseBegin("an incomplete history gives unknown with its reason", "bin/sweep-issues/moved-paths.js");
P.incompleteChecks(F);
caseEnd();

caseBegin("a tracked path or target that is not on disk is unknown", "bin/sweep-issues/moved-paths.js");
P.sparseChecks(F);
caseEnd();

caseBegin("classifyPaths keeps one entry per path", "bin/sweep-issues/moved-paths.js");
P.manyPathsChecks(F);
caseEnd();

caseBegin("formatMoves and parseMoves round trip", "bin/sweep-issues/moves-tsv.js");
T.roundTripChecks(F);
caseEnd();

caseBegin("parseMoves skips the comment lines", "bin/sweep-issues/moves-tsv.js");
T.commentChecks();
caseEnd();

caseBegin("parseMoves refuses a malformed row", "bin/sweep-issues/moves-tsv.js");
T.malformedChecks();
caseEnd();

caseBegin("the CLI prints the header and the rows", "bin/sweep-issues/moved-paths.js");
C.outputChecks(F);
caseEnd();

caseBegin("the CLI refuses wrong usage with exit 2", "bin/sweep-issues/moved-paths.js");
C.usageChecks(F);
caseEnd();

caseBegin("run stops a command at its time limit", "bin/sweep-issues/sweep-io.js");
S.timeLimitChecks();
caseEnd();

caseBegin("run hands the input over on stdin", "bin/sweep-issues/sweep-io.js");
S.stdinChecks();
caseEnd();

caseBegin("run adds env to the inherited environment", "bin/sweep-issues/sweep-io.js");
S.envChecks();
caseEnd();

caseBegin("run accepts every form of a git -C directory", "bin/sweep-issues/sweep-io.js");
S.gitDirectoryChecks();
caseEnd();
