#!/usr/bin/env node
"use strict";
// --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
// deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
// Usage: test-host-retired-keys.js <repo-root>
// Prints the name of each retired key that .env or <repo-root>/.env.local holds (set or empty),
// one per line, never a value; always exits 0. tests/run-all.sh turns the names into warnings.
const path = require("path");
const { readEffectiveEnvFile } = require("../../hooks/lib/load-env");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");

const RETIRED_KEYS = ["TEST_MAX_JOBS_PER_HOST", "TEST_MAX_JOBS_PER_RUN", "TEST_MAX_JOBS_MAINTENANCE"];

function main() {
  const arg = process.argv[2];
  const root = arg ? path.resolve(toWindowsPath(arg)) : null;
  let map;
  try { map = readEffectiveEnvFile(root) || {}; } catch { map = {}; }
  for (const k of RETIRED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(map, k)) process.stdout.write(`${k}\n`);
  }
}

main();
// --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
