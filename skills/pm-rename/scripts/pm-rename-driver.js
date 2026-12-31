#!/usr/bin/env node
"use strict";
// --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-30 ---
// deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
// The residue branch of /pm-rename as directives (#3331): --at residue --session <sid> --input <file: the output of migrate-ids>
const F = require("../../../bin/lib/skill-driver/frame");
const { residue } = require("../../../bin/lib/skill-driver/pm-residue");

F.runDriver({
  name: "pm-rename",
  file: "skills/pm-rename/scripts/pm-rename-driver.js",
  points: { residue },
}, process.argv.slice(2));
// --- END temporary: pm.tag → pm.id migration ---
