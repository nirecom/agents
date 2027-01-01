"use strict";
// Reaching a peer session (#3331), shared by pm-pre-pr-contact and pm-notify. The stored state s holds:
//   agents  the ListAgents file   dest / stage / canFail  where the message goes, and whether one failover is left
//   failed  the stage whose send failed   header / ack / msg / notice  the message head
const { step, run, line, sentinel, tool, cli, whyOf, parseKv } = require("./core");

const FIND = "bin/find-peer";
const MSG = "bin/peer-msg";

// find(s, session, file, probe) -> {probes} | {found} | {gone: reason} | {fail: reason}; the destination goes into s.
function find(s, session, file, probe = false) {
  s.agents = file;
  const r = cli(FIND, [{ "--session": session, "--agents-file": file, "--failed": s.failed, "--probe-wait": probe }]);
  const kv = parseKv(r.out);
  if (r.code === 0 && kv.DESTINATION && !kv.STOP_REASON) {
    Object.assign(s, { dest: kv.DESTINATION, stage: kv.DESTINATION_STAGE, canFail: Boolean(kv.NEXT_ON_SEND_FAILURE) && s.failed === undefined });
    return { found: true };
  }
  if (r.code === 3 && !probe && kv.PROBE_TO_0) {
    const probes = Object.keys(kv).filter((k) => /^PROBE_(?:TO|TEXT)_\d+$/.test(k)).map((k) => line(k, kv[k]));
    return { probes: [...probes, step("SendMessage each PROBE_TEXT_<i> to its PROBE_TO_<i> as the whole message: no [peer-msg v1] header and no other text."),
      step("Run ListAgents again and write its output into the list file with the Write tool.")] };
  }
  const reason = [kv.REASON || kv.STOP_REASON || whyOf(FIND, r), kv.USER_NOTICE].filter(Boolean).join(": ");
  return kv.REASON === "not-in-list" || kv.STOP_REASON === "not-in-list" ? { gone: reason } : { fail: reason };
}

// failover(s, session) -> as find, after the send to s.dest failed; {gone} when no second address is left.
function failover(s, session) {
  if (!s.canFail) return { gone: "send-failed: no other destination is left" };
  s.failed = s.stage === undefined ? "0" : s.stage;
  const r = find(s, session, s.agents);
  return r.fail ? { gone: r.fail } : r;
}

// makeHeader(s, request) -> a reason, or "" with header, ack and msg in s. Only a request has an ack.
function makeHeader(s, request) {
  const r = cli(MSG, ["header", { "--agents-file": s.agents, "--request": request }]);
  const header = (/^\[peer-msg v1\].*$/m.exec(r.out) || [])[0];
  const msg = (/\bmsg-id=(\S+)/.exec(header || "") || [])[1];
  const ack = parseKv(r.out).ACK_COMMAND;
  if (r.code !== 0 || !header || !msg || (request && !ack)) return whyOf(`${MSG} header`, r);
  Object.assign(s, { header: header.trim(), msg, ack, notice: undefined });
  return "";
}

const messageLines = (s, withAck = true) => [line("DESTINATION", s.dest), line("HEADER", s.header), s.notice && line("NOTICE", s.notice), withAck && s.ack && line("ACK_COMMAND", s.ack)];

const LIST_STEP = step("Run ListAgents and write its output to a file under the session scratchpad with the Write tool.");
const pause = (why) => run(sentinel("WORKFLOW_NEXT_STEP_PAUSE", why));
const resume = (why) => run(sentinel("WORKFLOW_NEXT_STEP_RESUME", why));
const wait = (s, why, seconds) => [pause(why), step("Start the next command in the background."), run(tool(MSG, "timer", { "--msg-id": s.msg, "--seconds": seconds }))];
const verify = (s, session, ackFile) => cli(MSG, ["verify", { "--msg-id": s.msg, "--expect-session": session, "--ack-file": ackFile }]).code === 0;

const LIST_NOTE = "the ListAgents output";
module.exports = { MSG, find, failover, makeHeader, messageLines, LIST_STEP, LIST_NOTE, resume, wait, verify };
