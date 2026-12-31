#!/usr/bin/env node
"use strict";
// The read-only half of inheritance (#3380), run as a child so that a long transcript cannot outlast the hook.
// stdin: {sessionId, source, transcriptPath, ctx, agentId}; stdout: {decision, candidateSessionId, upstreamSid,
// granularity}. It writes no file: a parent that gave up on it stays the only writer.

const fs = require("fs");
const { resolveInheritanceUpstream } = require("../workflow-state/inheritance");
const { decideInheritanceGranularity } = require("../workflow-state/inheritance/granularity");

const input = JSON.parse(fs.readFileSync(0, "utf8"));
const verdict = resolveInheritanceUpstream(input);
const upstream = verdict.upstream;
process.stdout.write(JSON.stringify({
  decision: verdict.decision,
  candidateSessionId: verdict.candidateSessionId || null,
  upstreamSid: upstream ? upstream.session_id : null,
  granularity: upstream ? decideInheritanceGranularity(input.ctx.cwd, upstream) : null,
}));
