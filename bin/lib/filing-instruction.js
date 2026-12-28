"use strict";
// bin/lib/filing-instruction.js — asks Jev whether what the user wrote approves filing one finding (#3329).

const { judgeConversation } = require("../../hooks/lib/jev/conversation-point");
const { APPROVED, NOT_APPROVED } = require("../../hooks/lib/jev/adapters/filing-instruction");

const QUERY_TIMEOUT_MS = 6000;

// approvesFiling({sid, record, finding, overrides}) -> true | false | null (null: not judged).
// A record without its text and a finding without a title are not asked about.
// An empty message is not asked about either: only the context, which approves nothing, would be left.
async function approvesFiling({ sid, record, finding, overrides }) {
  if (record.too_long || typeof record.text !== "string" || !record.text.trim() || finding.title === "") return null;
  const r = await judgeConversation({
    point: "filing-instruction", sessionId: sid, judgedIn: { kind: "cli", name: "finding-filing-gate" },
    extra: { utterance: { text: record.text, context: record.context || "" }, finding },
    overrides, queryTimeoutMs: QUERY_TIMEOUT_MS,
  });
  if (!r.used) return null;
  if (r.final === APPROVED) return true;
  return r.final === NOT_APPROVED ? false : null;
}

module.exports = { approvesFiling };
