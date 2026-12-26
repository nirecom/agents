"use strict";
// Child process of durability-cases.js: node writer-child.js <spec file>.
// kill:  dies by SIGKILL at the <killAt>-th rename into the store, after the temp file was written.
// write: waits for the go file, writes its own issues, then counts up one issue every child shares.

const fs = require("node:fs");
const path = require("node:path");

const spec =JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const { openStore } = require(spec.source);
let ids = 0;
const io = { now: () => spec.now, newId: () => `child-${process.pid}-${++ids}` };
const open = () => openStore({ storeDir: spec.storeDir, repo: spec.repo, session: spec.session }, io);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

if (spec.mode === "kill") {
  const rename = fs.renameSync;
  let seen = 0;
  fs.renameSync = (from, to) => {
    if (path.resolve(String(to)).startsWith(path.resolve(spec.storeDir)) && ++seen === spec.killAt) {
      process.kill(process.pid, "SIGKILL");
      pause(10000);
    }
    return rename(from, to);
  };
  open().ingestOne(spec.number, spec.revision, spec.result, spec.meta);
  process.stdout.write("finished");
} else {
  fs.writeFileSync(spec.ready, "");
  for (let i = 0; i < 4000 && !fs.existsSync(spec.go); i++) pause(5);
  const failures = [];
  for (const { number, result } of spec.writes) {
    const s = open();
    const out = s.ok === false ? s : s.ingestOne(number, s.revision(number), result, spec.meta);
    if (!out.ok) failures.push([number, out.reason]);
  }
  const s = open();
  let retries = 0;
  for (let done = 0; done < spec.sharedTimes && retries < 500;) {
    const out = s.ingestOne(spec.shared, s.revision(spec.shared), { missed: "screened" }, spec.meta);
    if (out.ok) done++;
    else if (out.reason === "revision-changed") retries++;
    else { failures.push([spec.shared, out.reason]); break; }
  }
  process.stdout.write(JSON.stringify({ failures, retries }));
}
