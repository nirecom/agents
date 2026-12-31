"use strict";
// hooks/lib/test-file-gone.js — whether a recorded test file was removed (#3115). The recorder, rerun-list and
// the commit gate must agree on it, or one of them names a rerun the others do not honour.

const fs = require("fs");
const path = require("path");
const { normalizeCwd } = require("./path-normalize");

// true only when the root exists and the file under it does not; any other error proves nothing.
function isTestFileGone(root, rel) {
  if (typeof root !== "string" || root === "" || typeof rel !== "string") return false;
  const base = normalizeCwd(root) || root;
  if (!fs.existsSync(base)) return false;
  try {
    fs.statSync(path.join(base, rel));
    return false;
  } catch (e) {
    return e.code === "ENOENT";
  }
}

module.exports = { isTestFileGone };
