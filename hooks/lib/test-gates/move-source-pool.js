"use strict";
// The move-source pool (#3207): dispatch and re-export of move-source-pool/.
// Design: docs/architecture/claude-code/case-marker-gate.md (Move-source pool).

const { createPool, caseMarkerExcused, subtractCaseMarkers, subtractProseRead } = require("./move-source-pool/pool");
const { worktreeRows, worktreePool, judgeWithWorktreePool } = require("./move-source-pool/worktree");
const { MOVE_SOURCE_GUIDANCE, MOVE_SOURCE_GUIDANCE_EDIT } = require("./move-source-pool/guidance");

module.exports = {
  createPool, caseMarkerExcused, subtractCaseMarkers, subtractProseRead, worktreeRows, worktreePool, judgeWithWorktreePool,
  MOVE_SOURCE_GUIDANCE, MOVE_SOURCE_GUIDANCE_EDIT,
};
