"use strict";
// Tests: bin/worker-dispatch/workers/issue-close-stage.js
// Tags: worker-dispatch, issue-close-stage, kv-parsing, no-eval, stub-seam, table-driven, TL2, scope:issue-specific
// tests/feature-1673-issue-close-stage-lib/real-chain-preload.js
//
// `node -r` preload: the real spawn.js `run` still executes every child. Only the
// stage-chain spawn is re-anchored at the fixture checkout (ICS_FAKE_ROOT), and
// its env passthrough is replaced by the STUB_* names, so no token reaches it.

const mod = require(process.env.WD_SPAWN_MODULE);
const realRun = mod.run;

mod.run = (entry, opts) => {
  if (opts.script !== "stageChain") return realRun(entry, opts);
  const stubNames = Object.keys(process.env).filter((name) => name.startsWith("STUB_"));
  return realRun(
    { ...entry, envPassthrough: stubNames },
    { ...opts, anchors: { ...opts.anchors, scriptCheckoutRoot: process.env.ICS_FAKE_ROOT } },
  );
};
