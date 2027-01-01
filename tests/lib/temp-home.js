"use strict";
// Points HOME and USERPROFILE at a temp directory, so nothing a test runs can reach the real `~/.agents`
// (#3383: cron-jobs requests, measure.lock). Not a test on its own; no case markers.
// Load it before the code under test. A home that is already below the temp dir stays: it is the pin of the
// test itself or of its parent process. The process that made the home removes it at exit.
const fs = require("fs");
const os = require("os");
const path = require("path");

const fold = (p) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
const belowTmp = (p) => Boolean(p) && fold(p).startsWith(fold(os.tmpdir()) + path.sep);

if (!belowTmp(os.homedir()) || !belowTmp(process.env.HOME)) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "test-home-"));
  // Stands in for the developer's global git config, which a fixture commit needs.
  fs.writeFileSync(path.join(home, ".gitconfig"), "[user]\n\tname = t\n\temail = t@example.invalid\n[init]\n\tdefaultBranch = main\n");
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.on("exit", () => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
}
