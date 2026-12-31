"use strict";
// Send the recorded notifications to the issues' PM (#3331): start -> note -> peer -> [probed] -> sent -> ack -> note.
// No failure here blocks the workflow: it settles the notification and takes the next one.
const { step, run, tool, parseKv, need } = require("./lib/core");
const P = require("./lib/peer");

const NOTIFY = "bin/pm-notify";
const WAIT_SECONDS = 60;
const next = () => run(tool(NOTIFY, "next"));

function settle(c, s, result, before = []) {
  c.save({});
  return c.go("note", [...before, run(tool(NOTIFY, "settle", { "--id": s.note.ID, "--result": result })), next()], "Never resend a settled notification.");
}
function send(c, s) {
  const { POINT, ISSUE } = s.note;
  c.save(s);
  return c.go("sent", [...P.messageLines(s, false),
    step(`SendMessage to DESTINATION: the HEADER value as the first line, then one line \`${POINT} ${ISSUE}\` with a one-sentence summary.`)]);
}
function reached(c, s, r) {
  if (r.probes) {
    c.save(s);
    return c.go("probed", r.probes);
  }
  if (!r.found || (!s.header && P.makeHeader(s))) return settle(c, s, "offline");
  return send(c, s);
}
const open = (c) => {
  const s = c.load();
  need(s.note, "no notification is open; begin again at --at start");
  return s;
};

module.exports = { points: {
  start: {
    run(c) {
      c.save({});
      return c.go("note", [next()]);
    },
  },
  note: {
    input: "text", inputNote: `the output of ${NOTIFY} next`,
    run(c) {
      c.load();
      if (!/^SEND\s*$/m.test(c.input)) return c.done([], "No notification is left.");
      const note = parseKv(c.input);
      need(note.ID && note.SESSION && note.ISSUE && note.POINT, "the SEND output has no ID, SESSION, ISSUE or POINT");
      c.save({ note: { ...note } });
      return c.go("peer", [P.LIST_STEP]);
    },
  },
  peer: {
    input: "text", inputNote: P.LIST_NOTE,
    run(c) {
      const s = open(c);
      return reached(c, s, P.find(s, s.note.SESSION, c.inputPath));
    },
  },
  probed: {
    input: "text", inputNote: `${P.LIST_NOTE} after the probes`,
    run(c) {
      const s = open(c);
      return reached(c, s, P.find(s, s.note.SESSION, c.inputPath, true));
    },
  },
  sent: {
    results: ["ok", "failed"],
    run(c) {
      const s = open(c);
      need(s.header, "no message was prepared for this notification");
      if (c.result === "failed") return reached(c, s, P.failover(s, s.note.SESSION));
      return c.go("ack", P.wait(s, "waiting for PM ack of a notification", WAIT_SECONDS),
        "End the turn and wait: when a [peer-ack v1] arrives, Write it to a file and pass received; when the timer ends first, pass timeout.");
    },
  },
  ack: {
    results: ["received", "timeout"], input: "text?", inputNote: "the reply, received only",
    run(c) {
      const s = open(c);
      need(s.msg, "no message was sent for this notification");
      need(c.result === "timeout" || c.inputPath !== undefined, "received needs the --input file of the reply");
      const ok = c.result === "received" && P.verify(s, s.note.SESSION, c.inputPath);
      return settle(c, s, ok ? "ack" : "timeout", [P.resume("PM ack wait ended")]);
    },
  },
} };
