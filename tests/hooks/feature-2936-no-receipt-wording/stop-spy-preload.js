"use strict";
// NODE_OPTIONS --require preload for the #2791 present-time-identity cases
// (tests/hooks/feature-2936-no-receipt-wording/present-time-cases.js): wraps the
// exported computeContentSha (hooks/workflow-state/completion-approval.js) and linkForFile
// (hooks/lib/plan-link.js) so every call from another module appends one line to $CC_SPY_LOG.
// The wrapped function still runs, so the hook behaves as without the preload.
const fs = require("fs");
const Module = require("module");

const LOG = process.env.CC_SPY_LOG || "";
const TARGETS = [
  { re: /[\\/]workflow-state[\\/]completion-approval\.js$/, name: "computeContentSha" },
  { re: /[\\/]lib[\\/]plan-link\.js$/, name: "linkForFile" },
];
const done = new WeakSet();
const orig = Module._load;
Module._load = function (request, parent, ...rest) {
  const mod = orig.call(this, request, parent, ...rest);
  if (!LOG || !mod || typeof mod !== "object" || done.has(mod)) return mod;
  let file = "";
  try { file = Module._resolveFilename(request, parent); } catch (_) { return mod; }
  for (const t of TARGETS) {
    if (!t.re.test(file) || typeof mod[t.name] !== "function") continue;
    done.add(mod);
    const fn = mod[t.name];
    mod[t.name] = function (...args) {
      try { fs.appendFileSync(LOG, `${t.name}\n`); } catch (_) { /* the spy never breaks the hook */ }
      return fn.apply(this, args);
    };
  }
  return mod;
};
