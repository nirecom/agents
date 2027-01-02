"use strict";
// handoverOf({kind, handover: {ticketId}}) -> {ok: true, parsed, exceptKey} or a refusal (#3334): what the launch of a
// session-downstream uses in place of arguments. Everything comes from a ticket that passes the check and from the
// state of its session-upstream, so a caller cannot name another session. exceptKey: the PM id of the session-upstream.

const fs = require("fs");
const { checkTicket } = require("../../../hooks/lib/session-handover/ticket");
const { launchIdFile } = require("../../../hooks/lib/session-reservations/stage");
const { refsOf } = require("../../../hooks/lib/session-reservations/running");
const { readRawState } = require("../../../hooks/workflow-state/state-io");
const S = require("../../../hooks/pm-session/schema");
const { refuse } = require("./refusal");

// usesLocalLlm(launchId) -> whether the launch named a gateway; null when its settings file cannot be read.
function usesLocalLlm(launchId) {
  if (!launchId) return false;
  try {
    const { env } = JSON.parse(fs.readFileSync(launchIdFile(launchId).replace(/\.id$/, ".settings.json"), "utf8"));
    return Boolean(env && env.ANTHROPIC_BASE_URL);
  } catch {
    return null;
  }
}

// shownOf(refs) -> the refs for the session name: an owned issue is usually also listed in the intent, without its repo.
const shownOf = (refs) => refs.filter((r, i) => (r.repo
  ? !refs.some((x, j) => String(x.number) === String(r.number) && (!x.repo || (j < i && x.repo === r.repo)))
  : refs.findIndex((x) => !x.repo && String(x.number) === String(r.number)) === i));

function handoverOf({ kind, handover }) {
  const bad = (problem) => refuse("handover-ticket", { problem });
  const checked = checkTicket({ ticketId: handover && handover.ticketId });
  if (!checked.ok) return bad(checked.message);
  const { ticket } = checked;
  if (ticket.session_type !== kind) return bad("the handover ticket is for a session of another kind");
  const { sid, launch_id: launchId } = ticket.upstream;
  let raw;
  try { raw = readRawState(sid); } catch { raw = null; }
  if (!raw || (kind === "pm" && !S.isActivePm(raw))) return bad("the state of the session-upstream cannot be used");
  const localLlm = usesLocalLlm(launchId);
  if (localLlm === null) return refuse("handover-launch-record");
  const pm = kind === "pm" ? raw.pm : null;
  const refs = pm ? (Array.isArray(pm.issues) ? pm.issues : []) : refsOf(sid, raw);
  return {
    ok: true, exceptKey: pm ? S.pmKeyOf(pm) : undefined,
    parsed: {
      ok: true, kind, name: pm ? S.nameOf(pm) : null, refs, shown: shownOf(refs), theme: null, localLlm,
      handover: { fromSid: sid, ticketId: ticket.ticket_id },
    },
  };
}

module.exports = { handoverOf };
