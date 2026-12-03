"use strict";
// The ordering guidance a move-source pool block ends with (#3207): one wording per layer.

const MOVE_SOURCE_GUIDANCE = "If this test was only moved or split from an existing test, stage the source's deletion or modification in the same commit: a violation its HEAD already had passes, up to its count.";

const MOVE_SOURCE_GUIDANCE_EDIT = "If this test is moved or split from an existing test, trim or git mv the source first: a violation the source's HEAD already had passes, up to its count, less what other new test files already took.";

module.exports = { MOVE_SOURCE_GUIDANCE, MOVE_SOURCE_GUIDANCE_EDIT };
