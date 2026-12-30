"use strict";
// Part of tests/lib/verbatim-display-fixture.js: a pending plan approval, writes that fail, and a session whose
// state or progress file still lies where the closing steps move it from. Not a test on its own.

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// Every fs write whose target name holds T3382_DENY fails; its lock file is left alone.
const DENY = `"use strict";
const fs = require("fs");
const path = require("path");
const denied = (p) => {
  const name = path.basename(String(p));
  return name.includes(process.env.T3382_DENY) && !name.endsWith(".lock");
};
const fail = (p) => { throw Object.assign(new Error("EACCES: simulated write failure: " + p), { code: "EACCES" }); };
for (const [name, at] of [["writeFileSync", 0], ["appendFileSync", 0], ["renameSync", 1], ["linkSync", 1], ["copyFileSync", 1]]) {
  const real = fs[name];
  fs[name] = function patched(...args) { return denied(args[at]) ? fail(args[at]) : real.apply(this, args); };
}
const open = fs.openSync;
fs.openSync = function patched(p, flags, ...rest) {
  return /[wa+]/.test(String(flags || "r")) && denied(p) ? fail(p) : open.call(this, p, flags, ...rest);
};
`;
const READY = (rel) => `"use strict";
require(${JSON.stringify(rel)}).stageReadiness = () => ({ state: "ready" });
`;
const YIELDS = 'process.stdout.write(String(require(process.argv[1]).yieldsToPresentation(process.argv[2], process.argv[3])))';

module.exports = ({ F, base, childEnv, newSession }) => {
  const preload = (name, text) => {
    const file = path.join(base().cwd, name);
    fs.writeFileSync(file, text);
    return `--require "${F.fwd(file)}"`;
  };
  const planFile = (sid, name) => path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-${name}.md`);
  const legacyRoot = () => path.join(base().home, ".claude", "projects", "workflow");
  const newRoot = () => path.join(base().home, ".workflow-state");
  const moveState = (sid, from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const name of [`${sid}.json`, `${sid}.control`]) fs.renameSync(path.join(from, name), path.join(to, name));
  };
  return {
    denyWrites: (name) => ({ NODE_OPTIONS: preload("deny-writes.js", DENY), T3382_DENY: name }),

    // awaitApproval(tag) -> {sid, env}: a session waiting for the approval of its intent, the one plan whose gate
    // never reads this machine's config.
    awaitApproval(tag) {
      const ready = READY(F.fwd(path.join(F.ROOT, "hooks/lib/presentation-readiness.js")));
      return { sid: newSession(tag, { from: "clarify_intent" }), env: { NODE_OPTIONS: preload("ready-plan.js", ready) } };
    },
    approve: (sid) => F.append(sid, [F.approval("clarify_intent"), F.st("clarify_intent", "complete")]),
    yieldsToApproval(sid, env) {
      const r = spawnSync(process.execPath, ["-e", YIELDS, path.join(F.ROOT, "hooks/lib/stop-block-priority.js"), sid, base().cwd],
        { cwd: base().cwd, env: childEnv(env), encoding: "utf8", timeout: 60000 });
      return r.stdout === "true";
    },

    // The state files lie in the legacy directory of the fixture home, and the pin that forbids the move is off.
    UNPINNED: { WORKFLOW_STATE_DIR: undefined },
    toLegacy: (sid) => moveState(sid, process.env.WORKFLOW_STATE_DIR, legacyRoot()),
    stateHome: (sid) => [["legacy", legacyRoot()], ["new", newRoot()]]
      .filter(([, dir]) => fs.existsSync(path.join(dir, `${sid}.json`))).map(([name]) => name).join("+"),
    // bringBack(sid, home) — back into the pinned directory, where the readers of this process look.
    bringBack: (sid, home) => moveState(sid, home === "new" ? newRoot() : legacyRoot(), process.env.WORKFLOW_STATE_DIR),

    // downstream(tag) -> {sid, own, first}: a session of a chain whose progress file still carries its own name.
    downstream(tag) {
      const firstSid = crypto.randomUUID();
      const sid = newSession(tag, { state: { first_session_id: firstSid, previous_session_ids: [firstSid] } });
      fs.renameSync(planFile(sid, "intent"), planFile(firstSid, "intent"));
      const [own, first] = [sid, firstSid].map((id) => planFile(id, "session-progress"));
      fs.writeFileSync(own, "# progress\n\n## Current state\n\nfixture state\n\n## Plan files\n\n## Facts to carry over\n\n### User decisions\n\n- a fixture decision\n");
      assert.ok(!fs.existsSync(first), "fixture: the first generation has no progress file");
      return { sid, own, first };
    },
  };
};
