"use strict";
// The peer destination resolver (#3056 p3 S5): a pure function over records the caller has read. It never sends,
// never acks and never guesses. A sid superseded on its address by a later sid stops first (R1). Then the stages,
// in order; the first that names exactly one peer wins:
//   (0) the address record (STAGE0_ENABLED, 0 not in failed)  (1) the ref ledger written after the session epoch
//   (2) the sessions entry (not on a truncated listing)  (3) probes among same-name rows  (4) the sid- suffix  (5) stop.
// resolve({sid, listing, failed, now, records, sessions, policy}) ->
//   {stage, destination, matchedBy?, nextOnSendFailure?} | {stage:3, probe:{candidates:[{dest, nonce, expires}]}} | {stop, hint?}
// records = {address:{sid,address,at}|null, addressIndex:{sid,address,at}|null, epoch:{at,source}|null, ledger:{ref,at}|null,
//            probe:{pending:[{dest,nonce,expires}], answers:{nonce:{sid,at}}}}.
// A new nonce is derived from (sid, dest, now), so the same input always gives the same result.

const crypto = require("crypto");
const M = require("./name-match");
const { PROBE_TTL_MS } = require("./probe");

const ms = (at) => (typeof at === "number" ? at : Date.parse(at));
const decided = (stage, destination, extra) => Object.assign({ stage, destination }, extra);
const TRUNCATED_HINT = "the ListAgents list was truncated (more sessions not shown), so no listed name can be taken as the peer; nothing was sent. "
  + "Ask the peer session to run ListAgents itself, or name the destination explicitly, then resolve again.";
const nonceFor =(sid, dest, now) => crypto.createHash("sha256").update(`${sid}\n${dest}\n${now}`).digest("hex").slice(0, 32);

function byLedger(peers, rec) {
  const { ledger, epoch } = rec;
  if (!ledger || !epoch || !(ms(ledger.at) > ms(epoch.at))) return null;
  const hits = peers.filter((e) => e.ref === ledger.ref);
  return hits.length === 1 ? decided(1, M.destOf(hits[0])) : null;
}

// byProbe(peers, sid, names, probe, now) -> a decision, a probe request, a wait stop, or null (go on to (4)).
function byProbe(peers, sid, names, probe, now) {
  const cands = peers.filter((e) => !e.own && names.includes(e.name));
  if (cands.length < 2) return null;
  const dests = cands.map(M.destOf);
  const pending = ((probe && probe.pending) || []).filter((p) => p && dests.includes(p.dest));
  const answers = (probe && probe.answers) || {};
  const won = [...new Set(pending.filter((p) => answers[p.nonce] && answers[p.nonce].sid === sid).map((p) => p.dest))];
  if (won.length === 1) return decided(3, won[0]);
  if (won.length > 1) return { stop: "ambiguous", hint: M.AMBIGUOUS_HINT };
  const live = (dest) => pending.some((p) => p.dest === dest && !answers[p.nonce] && ms(p.expires) > now);
  const expires = new Date(now + PROBE_TTL_MS).toISOString();
  const fresh = cands.filter((e, i) => e.state === "idle" && !live(dests[i]))
    .map((e) => ({ dest: M.destOf(e), nonce: nonceFor(sid, M.destOf(e), now), expires }));
  if (fresh.length > 0) return { stage: 3, probe: { candidates: fresh } };
  if (dests.some(live)) return { stop: "probe-unanswered", hint: "the probes sent to the same-name sessions have not been answered yet; retry with --probe-wait after a fresh ListAgents." };
  return null;
}

// superseded(sid, rec) -> a stop when another sid recorded the same address after this sid's record, else null.
function superseded(sid, rec) {
  const a = rec.address;
  const idx = rec.addressIndex;
  if (!a || !idx || typeof idx.sid !== "string" || idx.sid === sid || !(ms(idx.at) > ms(a.at))) return null;
  const hint = `session ${idx.sid} recorded the same address at ${idx.at}, so session ${sid} has ended; nothing was sent. Confirm the destination session id with the user, then resolve again.`;
  return { stop: "superseded", supersededBy: idx.sid, at: idx.at, hint };
}

function resolve(o) {
  const pol = Object.assign({}, require("./policy"), o.policy || {});
  const failed = new Set((o.failed || []).map(Number));
  const rec = o.records || {};
  const peers = Array.isArray(o.listing) ? o.listing : [];
  const sid = String(o.sid || "");
  const over = superseded(sid, rec);
  if (over) return over;
  if (pol.STAGE0_ENABLED && !failed.has(0) && rec.address && typeof rec.address.address === "string") {
    return decided(0, rec.address.address, { nextOnSendFailure: { failed: [...failed, 0].sort() } });
  }
  const l = byLedger(peers, rec);
  if (l) return l;
  const entry = M.byEntry(peers, sid, o.sessions);
  // On a cut-off dump the same name may sit on a later page as another session, so (2) never decides there.
  const cut = peers.truncated === true;
  if (entry && entry.destination && !cut) return decided(2, entry.destination, { matchedBy: "entry" });
  if (entry && pol.PROBE_ENABLED) {
    const p = byProbe(peers, sid, M.entryNames(sid, o.sessions), rec.probe, o.now);
    if (p) return p;
  }
  const sfx = M.bySuffix(peers, sid);
  if (sfx.destination) return decided(4, sfx.destination, { matchedBy: "suffix" });
  if (entry && entry.reason) return { stop: entry.reason, hint: entry.hint };
  if (cut && (entry || sfx.reason === "not-in-list")) return { stop: "list-truncated", hint: TRUNCATED_HINT };
  return { stop: sfx.reason, hint: sfx.hint };
}

module.exports = { resolve };
