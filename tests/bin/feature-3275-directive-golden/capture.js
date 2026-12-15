#!/usr/bin/env node
"use strict";
// Prints the #3275 golden cases as JSON on stdout (pre-change reference for golden.json).
// Run only against the pre-#3275 code; save the output by hand as golden.json.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { isolate, gitInit } = require("../../lib/harness");
const { collect } = require("./cases");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "g3275c-"));
fs.mkdirSync(path.join(neutral, "transcripts-empty"));
const repo = path.join(neutral, "repo");
fs.mkdirSync(repo);
gitInit(repo);
try {
  process.stdout.write(JSON.stringify(collect({ neutral, repo }), null, 2) + "\n");
} finally {
  restore();
  fs.rmSync(neutral, { recursive: true, force: true });
}
