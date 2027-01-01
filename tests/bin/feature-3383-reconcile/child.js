"use strict";
// Child process of tests/bin/feature-3383-{reconcile,legacy-timers}.js: one reconcile() against the fake scheduler.
// argv[2] is JSON {from, timer?, action, scheduler:<fakeScheduler opts>, changeWaitMs?, holdsRunner?}. The result goes to
// child-result.json; a fake that stops the process leaves with exit code 41.
const F = require("./fixture");

async function main() {
  const spec = JSON.parse(process.argv[2]);
  const { reconcile } = F.load("bin/lib/cron-jobs/reconcile.js");
  const requests = [];
  let runnerLock;
  if (spec.holdsRunner) {
    const { tryAcquire } = F.load("hooks/lib/cron-jobs/lock.js");
    runnerLock = tryAcquire(F.load("hooks/lib/cron-jobs/files.js").lockPath("runner"));
    if (!runnerLock.ok) throw new Error(`runner.lock not taken: ${runnerLock.reason}`);
  }
  const result = await reconcile({ from: spec.from, timer: spec.timer, runnerLock, repoDir: F.REPO }, {
    scheduler: F.fakeScheduler(spec.scheduler),
    decideHost: F.decide(spec.action || "run"),
    processRequests: (a) => { requests.push(a); return F.noRequests(); },
    changeWaitMs: spec.changeWaitMs || 2000,
    ...F.COMMAND,
  });
  if (runnerLock) runnerLock.release();
  F.writeJson(F.at("child-result.json"), { ...result, requests: requests.length });
}

main().catch((e) => {
  process.stderr.write(`${(e && e.stack) || e}\n`);
  process.exitCode = 1;
});
