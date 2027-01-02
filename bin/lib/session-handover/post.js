"use strict";
// bin/lib/session-handover/post.js — what follows the establishment of a handover (#3334). Each part is noted in
// `post` of the ticket when done, so a later run repeats only what is left. A failure never undoes the handover.

const ticket = require("../../../hooks/lib/session-handover/ticket");

const PARTS = Object.freeze({ workflow: ["abortUpstream", "reassignNotes"], pm: ["pmTransfer"] });

const leftOf = (t) => (t && t.status === "established" ? PARTS[t.session_type].filter((name) => !t.post[name]) : []);

// runPost(id, deps) -> Promise<{failed: [name]}>.
async function runPost(id, deps) {
  const d = deps || require("../../../hooks/lib/session-handover/deps").defaults();
  const t = ticket.read(id);
  const failed = [];
  for (const name of leftOf(t)) {
    try {
      const r = await d[name]({ to: t.downstream.sid, from: t.upstream.sid, cwd: t.upstream.cwd, checkout: t.upstream.checkout });
      if (r && r.ok === false) failed.push(name);
      else ticket.update(id, (cur) => { cur.post[name] = new Date(d.now()).toISOString(); });
    } catch {
      failed.push(name);
    }
  }
  return { failed };
}

module.exports = { runPost, leftOf };
