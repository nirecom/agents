"use strict";
// Loaded with `node --require` ahead of bin/mcp-fs-server.js: makes chosen fs calls fail on chosen paths.
// MCP_FS_FAULTS is a JSON list of { op: realpath|stat|open|read|readdir, path, code }; each fault that fires
// writes one "FAULT <op> <path>" line to stderr, so a test can tell a fault that never happened.
const fs = require("node:fs");
const path = require("node:path");

const key = (p) => path.resolve(String(p).replace(/^\\\\\?\\/, "")).toLowerCase();
const faults = JSON.parse(process.env.MCP_FS_FAULTS || "[]").map((f) => ({ ...f, key: key(f.path) }));
const opened = new Map();
const write = fs.writeSync;

function check(ops, target) {
  const p = typeof target === "number" ? opened.get(target) : target;
  if (typeof p !== "string" && !(p instanceof URL) && !Buffer.isBuffer(p)) return;
  const k = key(p);
  const hit = faults.find((f) => ops.includes(f.op) && f.key === k);
  if (!hit) return;
  write(2, `FAULT ${hit.op} ${hit.path}\n`);
  throw Object.assign(new Error(`${hit.code}: injected failure, ${hit.op} '${p}'`), { code: hit.code, errno: -1, syscall: hit.op, path: String(p) });
}

function wrap(name, ops, onDone) {
  const original = fs[name];
  const wrapped = function (target, ...rest) {
    check(ops, target);
    const out = original.call(fs, target, ...rest);
    if (onDone) onDone(target, out);
    return out;
  };
  if (original.native) {
    wrapped.native = (target, ...rest) => {
      check(ops, target);
      return original.native(target, ...rest);
    };
  }
  fs[name] = wrapped;
}

wrap("realpathSync", ["realpath"]);
for (const name of ["statSync", "lstatSync", "fstatSync"]) wrap(name, ["stat"]);
wrap("openSync", ["open"], (target, fd) => opened.set(fd, String(target)));
wrap("closeSync", [], (fd) => opened.delete(fd));
wrap("readSync", ["read"]);
wrap("readFileSync", ["open", "read"]);
for (const name of ["readdirSync", "opendirSync"]) wrap(name, ["readdir"]);
