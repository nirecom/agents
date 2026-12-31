"use strict";
// nobodyAnswers() -> whether this environment has no user to answer a question (#3331).
const nobodyAnswers = () => Boolean(process.env.CI || process.env.CLAUDE_NON_INTERACTIVE);

module.exports = { nobodyAnswers };
