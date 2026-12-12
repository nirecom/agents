"use strict";
// Preload (`node --require <this>`) of the #3228 p3-9 tests. No case markers.
// Redirects the shipped KPI set directory (any path ending in bin/lib/qcd-kpi/sets) without touching the checkout:
//   QCD_TEST_SETS_MODE=throw  -> fs.readdirSync of that directory throws (an unreadable set dir)
//   QCD_TEST_SETS_MODE=empty  -> fs.readdirSync of that directory returns [] (no version shipped)
//   QCD_TEST_SETS_DIR=<dir>   -> that directory is listed and its files read from <dir> instead
// With neither variable set it changes nothing. bin/lib/qcd-kpi/set.js reads through fs.readdirSync and
// fs.readFileSync at call time, so patching the fs module object reaches it.
const fs = require("fs");
const path = require("path");

const MODE = process.env.QCD_TEST_SETS_MODE || "";
const DIR = process.env.QCD_TEST_SETS_DIR || "";
const SETS_RE = /[\\/]bin[\\/]lib[\\/]qcd-kpi[\\/]sets$/;
const isSets = (p) => typeof p === "string" && SETS_RE.test(path.resolve(p));
const inSets = (p) => typeof p === "string" && isSets(path.dirname(path.resolve(p)));
const readdir = fs.readdirSync;
const readFile = fs.readFileSync;

if (MODE || DIR) {
  fs.readdirSync = function readdirSyncStub(p, ...rest) {
    if (isSets(p)) {
      if (MODE === "throw") throw Object.assign(new Error(`EACCES: permission denied, scandir '${p}' (sets-stub)`), { code: "EACCES" });
      if (MODE === "empty") return [];
      if (DIR) return readdir.call(fs, DIR, ...rest);
    }
    return readdir.call(fs, p, ...rest);
  };
  fs.readFileSync = function readFileSyncStub(p, ...rest) {
    if (DIR && inSets(p)) return readFile.call(fs, path.join(DIR, path.basename(p)), ...rest);
    return readFile.call(fs, p, ...rest);
  };
}
