"use strict";
// Child driver of tests/hooks/feature-3383-d-ois-line.js (#3383). No case markers.
// argv[2] = JSON {call, ...}; prints {out} as JSON. A fresh process per call, so the environment the modules snapshot
// at load is the one the case set.
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const req = JSON.parse(process.argv[2]);
const load = (...rel) => require(path.join(ROOT, ...rel));
const now = req.now ? new Date(req.now) : new Date();

const CALLS = {
  line: () => load("hooks", "lib", "qcd-kpi", "d-ois-line.js").dOisLine({ now, lang: req.lang }),
  block: () => load("hooks", "lib", "qcd-kpi", "inject.js").renderQcdKpiBlock(now, req.opts),
  expected: () => load("hooks", "lib", "cron-jobs", "expected.js").measurementExpected({ now, repoDir: req.repoDir }),
  parts: () => load("hooks", "lib", "pm-instructions", "parts.js").partsOf({ timing: "session-start", now }),
  // face:the smallest PM block and the one held back to its minimal form.
  face: () => {
    const face = load("hooks", "lib", "pm-instructions", "inject.js").preparePmInjection(req.sid, { cwd: req.cwd });
    return face && { smallest: face.renderWithin(face.minimalBytes), part0: face.part0("end") };
  },
  // brokenDialog: issueDialog while the D-OIS line throws.
  brokenDialog: () => {
    load("hooks", "lib", "qcd-kpi", "d-ois-line.js").dOisLine = () => { throw new Error("injected display failure"); };
    return load("bin", "lib", "filing-dialog.js").issueDialog(req.sid, req.dialog);
  },
};
const out = CALLS[req.call]();
process.stdout.write(JSON.stringify({ out: out === undefined ? "__undefined__" : out }));
