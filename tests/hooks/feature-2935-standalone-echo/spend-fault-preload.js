"use strict";
// Preload for feature-2935-standalone-echo.js (#2935 C9): every rename onto a presentation record
// fails with EIO (not a transient code, so presentation-record writeAtomic gives up at once), so the
// CONFIRM hook's spendBeforeConsume cannot mark the record spent. Other renames are untouched.
const fs = require("fs");
const rename = fs.renameSync;
fs.renameSync = function renameSync(from, to) {
  if (/\.presentation-record-[a-z_]+\.json$/.test(String(to))) {
    throw Object.assign(new Error("EIO: injected presentation-record rename fault"), { code: "EIO" });
  }
  return rename.apply(this, arguments);
};
