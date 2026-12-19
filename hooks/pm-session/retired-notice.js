"use strict";
// The retired notice (#3056 p3): a session whose PM moved away or ended is told once, on its next prompt, that it is
// no longer that PM. Its own conversation still says it is, and nothing else in its context says otherwise.
//   contextFor(sid) -> the text for the model, or null. The mark is cleared when the session is a PM again, so a
//   later retirement is told again. Fail-open: any error gives no notice.

const { readSidecar, writeSidecar } = require("../lib/control-sidecar");

const MARK = "pm-retired-told.json";

// causeOf(pm) -> why this session is no longer the PM.
function causeOf(pm) {
  if (pm.successor_session_id) return `session ${pm.successor_session_id} took it over`;
  return pm.archived_at ? "it was ended" : "a later session holds it";
}

function contextFor(sid) {
  try {
    if (typeof sid !== "string" || !sid) return null;
    const state = require("../workflow-state/state-io").readRawState(sid);
    const S = require("./schema");
    if (!S.hasPmMark(state)) return null;
    const role = require("./role").roleOf(sid, { readRawState: () => state });
    const told = Boolean((readSidecar(sid, MARK) || {}).told);
    if (!role || role.role !== "retired") {
      if (told) writeSidecar(sid, MARK, { told: false });
      return null;
    }
    if (told || !writeSidecar(sid, MARK, { told: true })) return null;
    return `[pm-session] This session is no longer PM ${S.nameOf(state.pm)}: ${causeOf(state.pm)}. `
      + "Do not act or report as this PM or at its PM level, whatever earlier turns of this conversation say.";
  } catch (_) {
    return null;
  }
}

module.exports = { contextFor };
