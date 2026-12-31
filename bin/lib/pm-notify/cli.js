"use strict";
// bin/pm-notify (#2942, #3205): the notification-point layer between workflow sessions and their PM.
//   record  keep a pending notification          next    hand out the next one to send
//   settle  file the outcome of a send           close   last resync at session-close
//   inbox   the PM's mailbox and meta detach     detach  owner record around a dispatch
//   delivery, next-tasks  read the completion reports of a sender session (completion.js)
// Each verb's file (<verb>.js unless named) gives its arguments.
// Output: KEY=VALUE lines (and SEND) on stdout; a refusal adds REASON= there, its text on stderr.
// Exit 0 on success, 1 on a refusal, 2 on a malformed request.

const C = require("./common");

const VERBS = {
  record: () => require("./record").record,
  next: () => require("./next").next,
  settle: () => require("./settle").settle,
  close: () => require("./close").close,
  inbox: () => require("./inbox").inbox,
  detach: () => require("./detach").detach,
  delivery: () => require("./completion").delivery,
  "next-tasks": () => require("./completion").nextTasks,
};

function main(argv, deps) {
  const d = deps || {};
  const out = d.out || ((s) => process.stdout.write(s));
  const err = d.err || ((s) => process.stderr.write(s));
  const print = (lines) => { if (lines.length > 0) out(`${lines.join("\n")}\n`); };
  try {
    const verb = Object.prototype.hasOwnProperty.call(VERBS, argv[0]) ? VERBS[argv[0]]() : null;
    if (!verb) C.fail(2, `usage: pm-notify ${Object.keys(VERBS).join("|")} …`, ["REASON=usage"]);
    print(verb(argv.slice(1)));
    return 0;
  } catch (e) {
    if (!(e instanceof C.Exit)) { err(`pm-notify: ${e.message}\n`); return 1; }
    print(e.lines);
    err(`pm-notify: ${e.message}\n`);
    return e.code;
  }
}

module.exports = { main };
