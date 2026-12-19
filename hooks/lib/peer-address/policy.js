"use strict";
// The stage policy of the peer destination resolver (#3056 p3). Each switch is an exit for a behaviour of
// Claude Code that the code cannot check by itself; change one only on an observation, with the user's approval,
// and write the observed Claude Code version next to it (ARP-EXBG).
//   STAGE0_ENABLED  stage (0): SendMessage accepts the uds: address of CLAUDE_CODE_MESSAGING_SOCKET as `to`.
//   PROBE_ENABLED   stage (3): a UserPromptSubmit block swallows a cross-session message without a model turn.
// *_OBSERVED: the Claude Code version the switch was last checked on (null: not yet observed on a real session).

module.exports = {
  STAGE0_ENABLED: true,
  STAGE0_OBSERVED: null,
  PROBE_ENABLED: true,
  PROBE_OBSERVED: null,
  // The pinned kind of a find-peer destination (#2668; bin/find-peer.d/destination-policy.js re-exports it).
  DESTINATION_KIND: "name",
  // true: a reply addressed to an incoming message's `from` arrives (observed on Claude Code 2.1.319, 2026-11-09).
  FROM_REPLY_VERIFIED: true,
};
