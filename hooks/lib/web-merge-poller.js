"use strict";
// Whether a background web-merge poller of a session is polling right now. next-step's release wait
// and the Stop guard both ask this one question.

const fs = require("fs");
const path = require("path");

// The poller (skills/get-release-approval/scripts/wait-web-merge.sh) touches its pid file on
// every poll; its longest sleep is 300 s, so an older file is a poller that died.
const POLLER_STALE_MS = 11 * 60 * 1000;

// pollerIsWaiting(sid) -> true only while a background poller of this session is polling.
// WAIT (which lets the turn end) is announced only then: without a poller nothing would
// notice the web merge, so the skill that starts it must still be invoked.
function pollerIsWaiting(sid) {
  try {
    const { getStateRoot } = require("../workflow-state/state-io/state-root");
    const st = fs.statSync(path.join(getStateRoot(), "web-merge-poller-" + sid + ".pid"));
    return st.size > 0 && Date.now() - st.mtimeMs < POLLER_STALE_MS;
  } catch (_) {
    return false;
  }
}

module.exports = { pollerIsWaiting };
