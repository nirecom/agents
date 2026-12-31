"use strict";
// Reads the worker dispatches a release driver prints (#3331). No case markers; entries require this file.
// Assumed: the driver writes each draft; per dispatch it prints RUN=<bin/worker-dispatch-payload ...> and
// then RUN=<node bin/worker-dispatch.js worker main payload>. The publish command runs here for real, so
// the draft has to pass the worker's own payload schema and no seq can be used twice.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { H } = require("./world");

const PATH_KEYS = ["target_main_root", "script_checkout_root", "artifact_dir", "plans_dir", "worktree_path", "cwd", "notes_path"];
const PAYLOAD = "bin/worker-dispatch-payload";
// The dispatcher exits 0 for a failed worker. A docs entry that could not start must not have to end the
// cleanup after it, so only doc-append may go on.
const SOFT = ["doc-append"];

// workerDispatches(D) -> {dispatched, flow, artifactDir} for driver D of releaseWorld().
function workerDispatches(D) {
  const { W, root } = D;
  const tool = (rel) => H.norm(path.join(root, rel));
  const seen = new WeakMap();

  // dispatched(r) -> [{worker, main, payload}] in printed order, every path in H.norm() form.
  function dispatched(r) {
    if (seen.has(r)) return seen.get(r);
    const found = [];
    let published = null;
    W.argvOf(r.runs, root).forEach((argv, i) => {
      const script = H.norm(argv[1] || "");
      if (script === tool(PAYLOAD)) {
        assert.strictEqual(r.cmds[i].kind, "RUN", "an unpublished payload must not be dispatched");
        const done = W.runPrinted(r.runs[i], { root });
        assert.strictEqual(done.code, 0, `the draft was not published: ${done.show}`);
        assert.ok(done.kv.PAYLOAD, done.show);
        published = done.kv.PAYLOAD;
      } else if (/worker-dispatch/.test(script)) {
        assert.ok(published, `dispatched without a newly published payload\n${r.show}`);
        const [node, , worker, main, file, ...rest] = argv;
        if (!SOFT.includes(worker)) assert.strictEqual(r.cmds[i].kind, "RUN", r.show);
        assert.deepStrictEqual([node, script, H.norm(file), ...rest], ["node", tool("bin/worker-dispatch.js"), H.norm(published)], r.show);
        assert.ok(path.basename(published).startsWith(`worker-${worker}`), r.show);
        const payload = JSON.parse(fs.readFileSync(published, "utf8"));
        for (const k of PATH_KEYS) if (k in payload) payload[k] = H.norm(payload[k]);
        found.push({ worker, main: H.norm(main), payload });
        published = null;
      }
    });
    assert.strictEqual(published, null, `published but not dispatched\n${r.show}`);
    seen.set(r, found);
    return found;
  }

  // flow(r): D.commands(r) with every checked publish + dispatch pair shown as one "RUN dispatch <worker>".
  function flow(r) {
    dispatched(r);
    return D.commands(r).filter((c) => !c.includes(` ${PAYLOAD} `))
      .map((c) => c.replace(/^\S+ bin\/worker-dispatch\.js (\S+) .*$/, "RUN dispatch $1"));
  }
  return { dispatched, flow, artifactDir: H.norm(W.plansDir) };
}

// expectFlow(lists, r, list): ACTION=run with exactly these commands in this order. An entry that starts with
// RUN or RUN_CONTINUE fixes the kind too; one without it is a step whose failure no procedure rules on.
function expectFlow({ flow }, r, list) {
  H.assertAction(r, "run");
  const got = flow(r).map((c, i) => (/^RUN(?:_CONTINUE)? /.test(list[i] || "") ? c : c.replace(/^RUN(?:_CONTINUE)? /, "")));
  assert.deepStrictEqual(got, list, r.show);
}

// finalizeDispatches(F, main) -> {dispatched, expectPasses} for the issue-close-finalize worker.
function finalizeDispatches(F, main) {
  const { dispatched, artifactDir } = workerDispatches(F);
  // expectPasses(r, ["initial" | "loop_step:<g5_decision>" | "finalize_terminal"], {n, repo}): ACTION=run
  // with exactly these passes for issue n; repo is the issue's own repository when it is another one.
  function expectPasses(r, list, { n = 12, repo } = {}) {
    H.assertAction(r, "run");
    const same = {
      root_issue_number: n, owner_repo: "example/widget", session_id: r.sid,
      script_checkout_root: H.norm(F.root), artifact_dir: artifactDir,
    };
    assert.deepStrictEqual(dispatched(r), list.map((pass) => {
      const [phase, decision] = pass.split(":");
      const payload = phase === "initial"
        ? { phase, issue_number: n, target_main_root: H.norm(main), ...same, ...(repo ? { issue_repo: repo } : {}) }
        : { phase, ...(decision ? { g5_decision: decision } : {}), ...same };
      return { worker: "issue-close-finalize", main: H.norm(main), payload };
    }), r.show);
  }
  return { dispatched, expectPasses };
}

module.exports = { workerDispatches, expectFlow, finalizeDispatches };
