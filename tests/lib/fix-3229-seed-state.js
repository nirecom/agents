"use strict";
// Shared #3229 fixture: seeds a workflow state for the release-preflight tests. Not a test on its own.
// Usage: node fix-3229-seed-state.js <sid> <branch> <signal|-> <cwd>
// write_code and run_tests end complete and green. <signal> lands on branching_complete.bugfix_signal.

const path = require("node:path");
const S = require(path.join(__dirname, "..", "..", "hooks", "workflow-state", "state-io"));

const [sid, branch, signal, cwd] = process.argv.slice(2);
S.writeState(sid, S.createInitialState(sid, { cwd, git_branch: branch }));
const ann = (step, key, value) => ({ kind: "step_annotation", step, key, value });
const st = (step, status) => ({ kind: "step_status", step, status });
const ev = [st("write_code", "in_progress"), st("write_code", "complete"), st("run_tests", "in_progress")];
ev.push(ann("run_tests", "run_outcome", "pass"), st("run_tests", "complete"));
if (signal !== "-") ev.push(ann("branching_complete", "bugfix_signal", signal));
S.appendEvents(sid, ev.map((e) => Object.assign({ provenance: "observed", origin: "fix-3229-test" }, e)));
