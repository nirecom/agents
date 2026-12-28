"use strict";
// Preload (`node -r`) of the #3329 tests: stops a process at, or fails, chosen synchronous fs calls.
// F3329_FS_GATE holds a JSON array of rules {op, when, file, wait, fail}.
//   op: "read" | "append" | "write" | "rename"; when: "before" | "after" the call
//   file: tail of the path's basename (the destination for rename)
//   wait: path stem; the first match creates <wait>.ready and holds until <wait>.go exists
//   fail: error code thrown at every match (after the wait, when both are given)
// An open/close pair counts as one call, so readFileSync and openSync+readSync are seen alike.

const fs = require("node:fs");
const path = require("node:path");

const rules = JSON.parse(process.env.F3329_FS_GATE || "[]");
const HOLD_LIMIT_MS = 30000;
const cell = new Int32Array(new SharedArrayBuffer(4));
const openFiles = new Map();
let depth = 0;

function hold(stem) {
  fs.writeFileSync(`${stem}.ready`, "");
  const until = Date.now() + HOLD_LIMIT_MS;
  while (!fs.existsSync(`${stem}.go`) && Date.now() < until) Atomics.wait(cell, 0, 0, 10);
}

function check(op, when, file) {
  if (typeof file !== "string") return;
  for (const r of rules) {
    if (r.op !== op || r.when !== when || !path.basename(file).endsWith(r.file)) continue;
    if (r.wait && !r.waited) {
      r.waited = true;
      hold(r.wait);
    }
    if (r.fail) throw Object.assign(new Error(`${r.fail}: injected by fs-gate.js`), { code: r.fail });
  }
}

function opOfFlags(flags) {
  if (flags === undefined || flags === null) return "read";
  if (typeof flags === "number") {
    if (flags & fs.constants.O_APPEND) return "append";
    return flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR) ? "write" : "read";
  }
  if (flags.startsWith("a")) return "append";
  return flags.startsWith("r") ? "read" : "write";
}
const flagOf = (opts, fallback) => (opts && typeof opts === "object" && opts.flag !== undefined ? opts.flag : fallback);

// Calls made by Node or by this file while one gated call runs are not gated again.
function wrap(name, classify, settle) {
  const real = fs[name];
  fs[name] = function gated(...args) {
    if (depth > 0) return real.apply(fs, args);
    depth += 1;
    try {
      const [op, file] = classify(args);
      if (op) check(op, "before", file);
      const out = real.apply(fs, args);
      if (settle) settle(op, file, out);
      else if (op) check(op, "after", file);
      return out;
    } finally {
      depth -= 1;
    }
  };
}

if (rules.length > 0) {
  wrap("readFileSync", ([file]) => ["read", file]);
  wrap("appendFileSync", ([file]) => ["append", file]);
  wrap("writeFileSync", ([file, , opts]) => [opOfFlags(flagOf(opts, "w")), file]);
  wrap("renameSync", ([, dest]) => ["rename", dest]);
  wrap("openSync", ([file, flags]) => [opOfFlags(flags), file], (op, file, fd) => openFiles.set(fd, [op, file]));
  wrap("closeSync", () => [null, null], () => {});
  const gatedClose = fs.closeSync;
  fs.closeSync = function closeAndCheck(fd) {
    const known = depth === 0 ? openFiles.get(fd) : undefined;
    gatedClose(fd);
    if (!known) return;
    openFiles.delete(fd);
    depth += 1;
    try { check(known[0], "after", known[1]); } finally { depth -= 1; }
  };
}
