#!/usr/bin/env node
// --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-04 ---
// deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
"use strict";
// /migrate-pm-ids is needed until this PC's pm-id-migration.json records done_at. Judged per PC: root is ignored.
// CLI: node needs.js [--root <dir>] → exit 0 done, 10 needed.

const path = require("path");
const record = require(path.join(__dirname, "..", "..", "..", "hooks", "lib", "temporary-migrations", "pm-id-split", "record"));

const key = "pm-ids";
const needs = (_root) => !record.status().done_at;

module.exports = { key, needs };

if (require.main === module) {
  process.exit(needs() ? 10 : 0);
}
// --- END temporary: pm.tag → pm.id migration ---
