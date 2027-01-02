"use strict";
// hooks/lib/session-handover/relay.js — starts `run` and `settle` out of the reach of the session that asks (#3334).
// `claude stop` ends the process tree of a session, so the body is started by a middle process that is gone at once.

const path = require("path");
const { spawn } = require("child_process");

const PROGRAM = path.join(__dirname, "..", "..", "..", "bin", "session-handover");

function detach(args, o) {
  const child = spawn(process.execPath, [(o && o.program) || PROGRAM, ...args], { detached: true, stdio: "ignore", windowsHide: true });
  // A failed start leaves the ticket to its time limit and to the next Stop of any session.
  child.on("error", () => {});
  child.unref();
  return { ok: child.pid !== undefined };
}

// start({kind: "run" | "settle", ticketId}) — what hooks and commands call.
const start = ({ kind, ticketId }, o) => detach(["relay", kind, "--ticket", ticketId], o);

// relay({kind, ticketId}) — the middle process.
const relay = ({ kind, ticketId }, o) => detach([kind, "--ticket", ticketId], o);

module.exports = { start, relay };
