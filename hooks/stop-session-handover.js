#!/usr/bin/env node
"use strict";
// Stop hook of the automatic session handover (#3334). Settles the failed handovers of other sessions, hands this session
// over when its signal holds, and finishes what a handover left to its session-downstream. Any error lets the turn end.

const ticket = require("./lib/session-handover/ticket");
const local = require("./lib/session-handover/local-record");
const { sweep } = require("./stop-session-handover/sweep");
const { ownSignal } = require("./stop-session-handover/own-signal");

// A workflow session finishes the rest in `next-step`; a PM session has no other place for it.
async function finishPost(sid) {
  const t = ticket.read(local.read(sid).as_downstream);
  if (!t || t.session_type !== "pm" || t.downstream.sid !== sid) return;
  const { runPost, leftOf } = require("../bin/lib/session-handover/post");
  if (leftOf(t).length > 0) await runPost(t.ticket_id);
}

// run(input, {now, sleep, relay}?) -> Promise<{decision?, reason?, systemMessage?} | null>.
async function run(input, deps) {
  const d = deps || require("./lib/session-handover/deps").defaults();
  const sid = input && input.session_id;
  if (!sid || input.agent_id) return null;
  const messages = [];
  let own = null;
  try { messages.push(...sweep(sid, d)); } catch { /* the next Stop looks again */ }
  try { await finishPost(sid); } catch { /* the next Stop tries again */ }
  try { own = await ownSignal(input, d); } catch { /* the signal still holds at the next Stop */ }
  if (own && own.systemMessage) messages.push(own.systemMessage);
  if (!own && messages.length === 0) return null;
  return Object.assign({}, own, messages.length ? { systemMessage: messages.join("\n") } : {});
}

async function main() {
  const read = require("./lib/read-stdin").readHookInput();
  const out = read.kind === "ok" ? await run(read.input) : null;
  if (out) process.stdout.write(JSON.stringify(out));
}

if (require.main === module) main().catch(() => {});

module.exports = { run };
