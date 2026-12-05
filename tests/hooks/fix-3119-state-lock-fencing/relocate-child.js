"use strict";
// Child of fix-3119-state-lock-fencing: one relocation of a legacy session into the new root,
// under a throwaway home. With mode "steal", a successor takes the new-root workflow-state lock
// right after the control dir is published, i.e. between the relocation's lock acquisition and
// its commit (the <sid>.json rename).
// argv: <sid> <steal|none>. env: RELOCATE_FIXTURE_HOME (the home os.homedir() must resolve to).
// Prints the relocation's single stdout line.

const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const [sid, mode] = process.argv.slice(2);
const home = process.env.RELOCATE_FIXTURE_HOME;

// Refuse before any write when the home is not the fixture's: the real state roots stay untouched.
if (!home || path.resolve(os.homedir()) !== path.resolve(home)) {
  process.stdout.write(`HOME_NOT_PINNED ${os.homedir()}\n`);
  process.exit(3);
}

const newRoot = path.join(home, ".workflow-state");
const successor = JSON.stringify({ pid: process.pid, host: os.hostname(), at: new Date().toISOString(), token: "successor-token" });
if (mode === "steal") {
  const realRename = fs.renameSync;
  fs.renameSync = function renameThenSteal(from, to, ...rest) {
    const out = realRename.call(fs, from, to, ...rest);
    if (path.resolve(String(to)) === path.resolve(newRoot, `${sid}.control`)) {
      fs.writeFileSync(path.join(newRoot, `${sid}.json.lock`), successor);
    }
    return out;
  };
}

const { relocate } = require(path.join(ROOT, "hooks", "lib", "temporary-migrations", "state-dir-relocation", "move.js"));
process.stdout.write(`${relocate(sid)}\n`);
