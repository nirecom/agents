"use strict";
// World and steps of tests/skills/feature-3331-drivers-workflow-run-tests.js (#3331). No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { H, make, nodeStub } = require("./kit");

const SCRIPTS = "skills/run-tests/scripts";
const DISPATCHER = "bin/worker-dispatch.js";
const PENDING = 'echo "<<WORKFLOW_MARK_STEP_run_tests_pending>>"';

function makeRunTests() {
  const K = make("run-tests", (W) => ({
    select: { rel: "bin/select-tests.sh", stub: W.script("select") },
    base: { rel: "bin/resolve-merge-base.sh", stub: W.script("base") },
    paths: { rel: "bin/worker-dispatch-paths", stub: nodeStub(W, "paths", "bin/worker-dispatch-paths") },
    probe: { rel: `${SCRIPTS}/probe-calibration.sh`, stub: W.script("probe") },
    mark: { rel: `${SCRIPTS}/mark-calibration-asked.sh`, stub: W.script("mark") },
    answer: { rel: `${SCRIPTS}/answer-calibration.sh`, stub: W.script("answer") },
  }));
  const { W, at, stubs } = K;
  const targetMainRoot = H.fwd(path.join(W.tmp, "main root"));
  // OFF: a run at the default speed. repo: a branch whose one commit changes the given files.
  const OFF = { RUN_TL3: "off" };
  function repo(files = { "bin/a b.js": "fixture\n" }) {
    const dir = W.repo("it's a repo");
    const base = W.git(dir, "rev-parse", "HEAD").trim();
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    }
    W.git(dir, "add", "-A");
    W.git(dir, "commit", "-q", "-m", "change");
    stubs.base.set({ stdout: `base=${base}\nbase_is_head=false\n` });
    return dir;
  }
  // tier1(dir, ...rels): what select-tests.sh --auto finds, as the absolute paths it prints.
  const tier1 = (dir, ...rels) => stubs.select.set({ stdout: rels.map((r) => `${H.fwd(path.join(dir, r))}\n`).join("") });
  const call = (s, point, a, env = {}) => at(s.sid, point, a, { cwd: s.dir, env: Object.assign({}, OFF, env) });
  const noOffer = () => {
    stubs.probe.set({ stdout: "decision=none\nreason=measured\n" });
    stubs.mark.set({ stdout: "first=yes\n" });
    stubs.answer.set({});
  };
  function started(files, ...rels) {
    const s = { sid: W.session("run_tests"), dir: repo(files) };
    tier1(s.dir, ...rels);
    stubs.paths.set({ stdout: `DISPATCH=${H.fwd(path.join(K.run.root, DISPATCHER))}\nTARGET_MAIN_ROOT=${targetMainRoot}\nPLANS_DIR=${H.fwd(W.plansDir)}\n` });
    noOffer();
    H.assertAction(call(s, "start"), "judge");
    return s;
  }
  // dispatched(r) -> {payload, file}: the one dispatch command among the printed ones and what it hands over.
  function dispatched(r) {
    const cmds = K.named(r).filter((c) => c.tool === DISPATCHER);
    assert.strictEqual(cmds.length, 1, r.show);
    const [worker, root, file] = cmds[0].args;
    assert.deepStrictEqual([worker, H.norm(root)], ["test-runner", H.norm(targetMainRoot)]);
    return { payload: JSON.parse(fs.readFileSync(file, "utf8")), file };
  }
  return Object.assign(K, { repo, tier1, call, noOffer, started, dispatched });
}

module.exports = { makeRunTests, SCRIPTS, DISPATCHER, PENDING };
