"use strict";
// tests/bin/feature-3314-exits/scene.js
// #3314: one real wf-code session stopped at a later step: an approved intent with a Glossary section, a
// glossary repo with a linked worktree, and the four situations of the exit matrix. Only fixture facts
// are written here; every re-approval goes through reapprove.js. A broken fixture throws "FIXTURE: ...".
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { isolate } = require("../../lib/harness");

const restore = isolate();
const A = require("../../lib/approval-scene-fixture");

const TERM = "workflow step";
const VARIANT = "workflowstep";
const FRESH = "fixture lane";
const DEF = {
  old: "One unit of the fixture step list.",
  redefined: "One unit of the fixture step list, counted once.",
  fresh: "The lane a fixture session runs in.",
  changed: "The lane a fixture session leaves.",
};
const REL = "- **Related**: [README.md](../../README.md)\n";
const entry = (term, def) => `\n### ${term}\n\n- **Definition**: ${def}\n${REL}`;
const userGlossary = (...entries) => `# Glossary — user terms\n${entry("base unit", "A unit no case touches.")}${entries.join("")}`;
const GLOSSARY = "docs/glossary/user.md";
const row = (op, term, def, category) => `| ${term} | ${category || "user"} | ${op} | ${def || ""} |\n`;
const intentBody = (sid, rows, tag) => `# intent\n\n## Issues\n\nnone\n\n## Glossary\n\n${rows.length === 0 ? ""
  : `| Term | Category | Operation | Definition |\n|---|---|---|---|\n${rows.join("")}\n`}## Goal\n\nfixture plan of session ${sid} (${tag}).\n`;

const SITUATIONS = ["in-progress", "origin-held", "intent-held", "merge-head-unreadable", "octopus"];

const git = (dir, ...args) => A.PS.git(dir, args);
function put(dir, rel, text) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}
function stage(s, rel, text) {
  put(s.cwd, rel, text);
  git(s.cwd, "add", "--", rel);
}
const readRel = (s, rel) => fs.readFileSync(path.join(s.cwd, rel), "utf8");

// The main worktree every scene links from, with the glossary on its default branch and two side
// branches that an octopus merge brings in.
let main = null;
function mainRepo() {
  if (main) return main;
  const { gitInit } = require("../../lib/harness");
  const dir = `${A.PS.DIRS.work}/glossary-main`;
  gitInit(dir);
  git(dir, "symbolic-ref", "HEAD", "refs/heads/main");
  put(dir, "README.md", "# Fixture\n");
  put(dir, GLOSSARY, userGlossary(entry(TERM, DEF.old)));
  put(dir, "docs/glossary/internal.md", `# Glossary — internal terms\n${entry("review scope", "The files a fixture review covers.")}`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
  git(dir, "remote", "add", "origin", "ssh://git@github.com/test-owner/test-repo.git");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  for (const side of ["side-a", "side-b"]) {
    git(dir, "checkout", "-q", "-b", side, "main");
    put(dir, `src/${side}.js`, "\"use strict\";\nmodule.exports = 1;\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", side);
  }
  git(dir, "checkout", "-q", "main");
  main = dir;
  return dir;
}

function linkedWorktree(sid) {
  const dir = `${A.PS.DIRS.work}/${A.PS.uniq("wt")}`;
  git(mainRepo(), "worktree", "add", "-q", "-b", `feature/${sid}`, dir, "main");
  git(dir, "commit", "-q", "--allow-empty", "-m", "session work");
  return dir;
}

// cli(s, rel, args) -> {code, out, err, all}: a repository command run as the session would run it.
function cli(s, rel, args) {
  const cmd = rel === "bin/concern-ledger" ? "bash" : process.execPath;
  return new Promise((resolve) => {
    const c = spawn(cmd, [path.join(A.ROOT, rel).replace(/\\/g, "/")].concat(args), { env: A.envOf(s), cwd: s.cwd,
      stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const killer = setTimeout(() => c.kill(), 60000);
    let out = "";
    let err = "";
    c.stdout.on("data", (d) => { out += d; });
    c.stderr.on("data", (d) => { err += d; });
    c.on("error", (e) => { err += String(e); });
    c.on("close", (code) => { clearTimeout(killer); resolve({ code, out, err, all: `${out}\n${err}` }); });
  });
}
const show = (r) => `exit=${r.code} ${String(r.all).replace(/\s+/g, " ").slice(0, 900)}`;
const provenance = (s) => cli(s, "bin/check-glossary-provenance", ["--staged", "--session", s.sid, "--repo", s.cwd]);
const drift = (s, step) => cli(s, "bin/check-glossary-drift", ["--session", s.sid, "--step", step, "--record"]);
const promote = (s, related) => cli(s, "bin/glossary-promote", [s.file, s.cwd].concat(related ? ["--related", `${related}=[README.md](../../README.md)`] : []));
const nextStep = (s, ...args) => cli(s, "bin/workflow/next-step", ["--session", s.sid].concat(args));

// must(r, code, what): a fixture command that has to succeed on any implementation.
function must(r, code, what) {
  if (r.code !== code) throw new Error(`FIXTURE: ${what}: expected exit ${code}; ${show(r)}`);
  return r;
}

const eventsOf = (s) => (A.stateOf(s).events || []);
const resets = (s) => eventsOf(s).filter((e) => e.kind === "reset").length;
const reentries = (s, step) => eventsOf(s).filter((e) => e.kind === "step_reentry" && (!step || e.step === step)).length;

// complete(s, steps): inherited completions, as seedSteps of approval-scene-fixture.js writes them.
const complete = (s, steps) => A.inScene(s, () => A.io().appendEvents(s.sid, steps.map((step) => ({ kind: "step_status", step,
  status: "complete", provenance: "observed", origin: "session-inherit" })), { origin: "session-inherit" }));

const BEFORE = {
  review_security: ["clarify_intent", "research", "outline", "detail", "branching_complete", "write_tests", "review_tests",
    "write_code", "run_tests"],
};
BEFORE.review_docs = BEFORE.review_security.concat(["review_security", "docs"]);

function hold(s, step) {
  const R = require(path.join(A.ROOT, "hooks/workflow-state/reentry"));
  A.inScene(s, () => {
    for (let i = 1; i <= 3; i += 1) {
      R.recordStepReentry(s.sid, step, { cause: "audit-block", triggerId: `audit:fixture-${step}-${i}`, origin: "fixture" });
    }
    if (!R.isReentryHeld(A.stateOf(s).events, step)) throw new Error(`FIXTURE: ${step} is not at the reentry limit`);
  });
}

const mergeHeadPath = (s) => path.resolve(s.cwd, git(s.cwd, "rev-parse", "--git-path", "MERGE_HEAD"));
const SETUP = {
  "in-progress": () => {},
  "origin-held": (s) => hold(s, s.origin),
  "intent-held": (s) => hold(s, "clarify_intent"),
  "merge-head-unreadable": (s) => fs.mkdirSync(mergeHeadPath(s)),
  octopus: (s) => git(s.cwd, "merge", "-q", "--no-ff", "--no-commit", "side-a", "side-b"),
};
function assertMergeState(s) {
  const want = { "merge-head-unreadable": /merge-head-unreadable/, octopus: /octopus/ }[s.situation];
  if (!want) return;
  const st = require(path.join(A.ROOT, "hooks/lib/merge-state")).readMergeState(s.cwd);
  assert.match(JSON.stringify(st), want, "FIXTURE: the merge state is not the one of the situation");
}

// open({situation, origin, rows}) -> a session whose plans were approved earlier (the intent with `rows`; the
// real writer, as seedSteps does), stopped in the middle of `origin` under `situation`.
async function open(o) {
  const s = A.planScene("intent", { noFile: true });
  Object.assign(s, { situation: o.situation, origin: o.origin });
  // The parallel cells load the machine: the time budget of the Stop hook is not the subject here.
  s.env.STOP_CONFIRM_CONTINUE_T0_OFFSET_MS = "-15000";
  s.cwd = linkedWorktree(s.sid);
  A.inScene(s, () => {
    A.io().writeState(s.sid, A.io().createInitialState(s.sid, { cwd: s.cwd, git_branch: git(s.cwd, "branch", "--show-current") }));
    A.wf().recordSessionWorktree(s.sid, s.cwd);
    A.wf().setDeliverableType(s.sid, "wf-code");
  });
  complete(s, ["workflow_init"]);
  fs.writeFileSync(s.file, intentBody(s.sid, o.rows || [], "v1"));
  A.publish(s);
  A.settlePlanAudit(s);
  A.inScene(s, () => {
    const { approveLive } = require("../../lib/plan-approval-fixture");
    approveLive(s.sid, "clarify_intent");
    for (const step of ["outline", "detail"]) {
      fs.writeFileSync(path.join(s.plansDir, `${s.sid}-${step}.md`), A.body(step, s.sid, "approved earlier"));
      approveLive(s.sid, step);
    }
  });
  must(await drift(s, "clarify_intent"), 0, "record the drift check of clarify_intent");
  must(await drift(s, "outline"), 0, "record the drift check of outline");
  must(await drift(s, "detail"), 0, "record the drift check of detail");
  complete(s, BEFORE[o.origin]);
  A.inScene(s, () => A.annotate(s, "branching_complete", "bugfix_signal", "not-bugfix"));
  A.inScene(s, () => A.wf().markStep(s.sid, o.origin, "in_progress"));
  SETUP[o.situation](s);
  assertMergeState(s);
  s.base = { resets: resets(s), reentries: reentries(s) };
  A.newTurn(s, "go on");
  return s;
}

function finish() {
  A.finish();
  restore();
}

module.exports = {
  A, TERM, VARIANT, FRESH, DEF, GLOSSARY, SITUATIONS, entry, userGlossary, row, intentBody, stage, readRel, cli, show,
  provenance, drift, promote, nextStep, must, resets, reentries, open, finish,
};
