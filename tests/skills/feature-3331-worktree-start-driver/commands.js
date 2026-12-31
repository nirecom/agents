"use strict";
// Printed commands of the worktree-start driver (#3331). No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../feature-3331-drivers/harness");

// make(W, run, branch) -> named(r): the printed commands as {kind, tool, args}, tool being the file name of
// the script, else argv[0]; tools(r): "KIND tool"; assertHandsOver(r, f, sid): the last one is the copy worker.
function make(W, run, branch) {
  // bin/ of run.root is a link, and bin/worker-dispatch-paths prints the resolved checkout.
  const bins = [run.root, H.ROOT].map((d) => `${H.norm(d)}/bin/`);
  function named(r) {
    const argvs = W.argvOf(r.runs, run.root);
    return r.cmds.map((c, i) => {
      const argv = argvs[i];
      const isScript = argv[0] === "node" || argv[0] === "bash";
      if (isScript) assert.ok(bins.some((d) => H.norm(argv[1]).startsWith(d)),`script outside bin/: ${argv[1]}`);
      return { kind: c.kind, tool: isScript ? path.basename(argv[1]) : argv[0], args: argv.slice(isScript ? 2 : 1) };
    });
  }
  const tools = (r) => named(r).map((c) => `${c.kind} ${c.tool}`);

  // A run without a session hands over no session_id at all.
  function assertHandsOver(r, f, sid) {
    const last = named(r).pop();
    assert.ok(last, `nothing to run\n${r.show}`);
    const [worker, root, file, ...rest] = last.args;
    assert.deepStrictEqual([last.kind, last.tool, worker, H.norm(root || ""), rest],
      ["RUN", "worker-dispatch.js", "worktree-copy", H.norm(f.repo), []], r.show);
    const payload = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const k of ["worktree_path", "artifact_dir"]) payload[k] = H.norm(payload[k] || "");
    const want = { worktree_path: H.norm(f.wt), branch, artifact_dir: H.norm(W.plansDir) };
    assert.deepStrictEqual(payload, sid ? Object.assign(want, { session_id: sid }) : want);
  }
  return { named, tools, assertHandsOver };
}

module.exports = { make };
