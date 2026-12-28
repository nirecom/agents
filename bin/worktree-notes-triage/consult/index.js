"use strict";

// `consult prepare | resolve | dialog` of bin/worktree-notes-triage.js (#3198): the follow-up
// consultation with the PM that owns the closed issues. Fail-open: no owner, a failed lookup, a failed
// send or an unverified reply all fall back to the session's own judgment (SELF_FILE).
// The record <plans>/<sid>-followup-consult.json is consumed by the first good resolve; later
// resolves reprint its result and never rewrite it. io carries the CLI's readNotes / err.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { getWorkflowPlansDir } = require("../../../hooks/lib/workflow-plans-dir");
const { findingKey } = require("../../../hooks/lib/finding-approval");
const { issueDialog } = require("../../lib/filing-dialog");
const { checkPlacement } = require("../../github-issues/placement-check");
const { triageEntries } = require("../groups");
const { collectCandidates, displayTitle } = require("./candidates");
const { messageText, handledKeys, interpret } = require("./reply");
const { combine, result, singleOption, layout } = require("./plan");
const { SID_RE, recordFile, readRecord } = require("./record");

const CONSULT_WAIT_SECONDS = 300;
const MSG_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BIN = path.join(__dirname, "..", "..");
const VALUE_FLAGS = ["--session", "--closes", "--self-file", "--reply-file", "--msg-id"];

function parseFlags(argv) {
  const o = { adds: [] };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined) return null;
    if (flag === "--add-single") o.adds.push(value);
    else if (VALUE_FLAGS.includes(flag) && o[flag] === undefined) o[flag] = value;
    else return null;
  }
  return o;
}

const messageFileOf = (sid) => path.join(getWorkflowPlansDir(), `${sid}-followup-consult-message.md`);
const selfFileOf = (sid) => path.join(getWorkflowPlansDir(), `${sid}-followup-consult-self.txt`);

function writeFileAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function runNode(envName, defaultBin, args) {
  return spawnSync(process.execPath, [process.env[envName] || path.join(BIN, defaultBin)].concat(args), {
    encoding: "utf8", timeout: 30000, windowsHide: true,
  });
}

// { sessionId, tags } when exactly one PM session owns the issues, else { sessionId: null, tags }.
// tags: the owners' PM names and PM ids, the words removed from the text sent to the PM.
function pmOwner(issues) {
  const sessions = new Set();
  const tags = [];
  for (const n of issues) {
    const r = runNode("PM_STATE_BIN", "pm-state", ["owner", "--issue", n]);
    let j;
    try { j = r.status === 0 ? JSON.parse(r.stdout) : null; } catch (_e) { j = null; }
    if (!j || typeof j !== "object") return { sessionId: null, tags };
    for (const k of ["name", "id"]) if (typeof j[k] === "string" && j[k] !== "" && !tags.includes(j[k])) tags.push(j[k]);
    if (typeof j.session_id === "string" && SID_RE.test(j.session_id)) sessions.add(j.session_id);
  }
  return { sessionId: sessions.size === 1 ? [...sessions][0] : null, tags };
}

function prepare(io, notesPath, f) {
  const issues = String(f["--closes"] || "").split(/[,\s]+/).filter(Boolean).map((s) => s.replace(/^#/, ""));
  if (issues.some((n) => !/^[1-9][0-9]{0,9}$/.test(n))) {
    io.err(`--closes must be issue numbers, got: ${f["--closes"]}`);
    return 1;
  }
  const notes = io.readNotes(notesPath);
  if (!notes) return 1;
  const owner = issues.length > 0 ? pmOwner(issues) : { sessionId: null, tags: [] };
  const candidates = collectCandidates(notes.text, owner.tags);
  const pmSession = candidates.length > 0 ? owner.sessionId : null;
  const sid = f["--session"];
  const messageFile = messageFileOf(sid);
  const selfFile = selfFileOf(sid);
  writeFileAtomic(messageFile, messageText(candidates));
  writeFileAtomic(selfFile, "");
  const record = {
    version: 1, session: sid, pm_session: pmSession, sent: candidates.map((c) => c.key),
    candidates: candidates.map((c) => ({ key: c.key, lineNumber: c.lineNumber, section: c.section, severity: c.severity, title: c.title })),
    consumed: false, result: null,
  };
  writeFileAtomic(recordFile(sid), `${JSON.stringify(record, null, 2)}\n`);
  const resolveCmd = `consult resolve ${notes.resolved} --session ${sid} --self-file ${selfFile}`;
  const lines = [`PM=${pmSession ? "present" : "absent"}`, `WAIT_SECONDS=${CONSULT_WAIT_SECONDS}`];
  if (pmSession) {
    lines.push(
      `NOTICE=Consulting the PM on the follow-up proposals; waiting up to ${CONSULT_WAIT_SECONDS} seconds for the reply.`,
      `NEXT=Send MESSAGE_FILE to PM session ${pmSession} as skills/_shared/pm-notify.md PN-2 does (peer-msg header, find-peer --session ${pmSession}, SendMessage); `
        + `then as PN-3: emit the PAUSE sentinel and start peer-msg timer --msg-id <msg-id> --seconds ${CONSULT_WAIT_SECONDS} in the background; `
        + "meanwhile write your own judgment of every key to SELF_FILE in the message's statement format; "
        + `when the reply arrives or the timer ends, emit the RESUME sentinel and run ${resolveCmd} --reply-file <reply file> --msg-id <msg-id> (no reply: omit both); `
        + "if the send fails, treat the PM as absent.",
    );
  } else {
    lines.push(
      "NOTICE=No single PM owns the closed issues; the follow-ups are judged in this session.",
      `NEXT=Write your own judgment of every key to SELF_FILE in the statement format of MESSAGE_FILE, then run ${resolveCmd}.`,
    );
  }
  lines.push(`MESSAGE_FILE=${messageFile}`, `SELF_FILE=${selfFile}`);
  process.stdout.write(`${lines.join("\n")}\n`);
  return 0;
}

// The verified PM reply text, or null (no file, no msg-id, verify failed).
function verifiedReply(record, f) {
  const file = f["--reply-file"];
  if (!record.pm_session || !file || !MSG_ID_RE.test(f["--msg-id"] || "") || !fs.existsSync(file)) return null;
  const v = runNode("PEER_MSG_BIN", "peer-msg", ["verify", "--msg-id", f["--msg-id"], "--expect-session", record.pm_session, "--ack-file", file]);
  if (v.status !== 0) return null;
  try { return fs.readFileSync(file, "utf8"); } catch (_e) { return null; }
}

function resolve(io, notesPath, f) {
  const sid = f["--session"];
  const record = readRecord(sid);
  if (!record) {
    io.err("no consult record for this session; run consult prepare first");
    return 1;
  }
  if (record.consumed && record.result) {
    process.stdout.write(`${JSON.stringify(record.result)}\n`);
    return 0;
  }
  let selfText;
  try { selfText = f["--self-file"] ? fs.readFileSync(f["--self-file"], "utf8") : null; } catch (_e) { selfText = null; }
  if (selfText === null) {
    io.err("resolve needs --self-file with the session's own judgment of every sent key");
    return 2;
  }
  const sent = new Set(record.sent);
  const handled = handledKeys(selfText, sent);
  const missing = record.sent.filter((k) => !handled.has(k));
  if (missing.length > 0) {
    io.err(`SELF_FILE leaves keys unhandled; write one statement for each: ${missing.join(" ")}`);
    return 2;
  }
  const byKey = new Map(record.candidates.map((c) => [c.key, c]));
  const placements = new Map();
  const ctx = {
    sent,
    severityOf: (k) => (byKey.get(k) || {}).severity,
    checkPlacement: (kind, n) => {
      const id = `${kind}=${n}`;
      if (!placements.has(id)) placements.set(id, checkPlacement(kind, n));
      return placements.get(id);
    },
  };
  const replyText = verifiedReply(record, f);
  const pm = replyText === null ? null : interpret(replyText, "pm", ctx);
  const self = interpret(selfText, "session", ctx);
  const res = result(record.candidates, combine(record.candidates, pm, self));
  res.ignored = (pm ? pm.ignored : []).concat(self.ignored);
  res.pmReply = pm !== null;
  record.result = res;
  record.consumed = true;
  writeFileAtomic(recordFile(sid), `${JSON.stringify(record, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(res)}\n`);
  return 0;
}

function dialog(io, notesPath, f) {
  const record = readRecord(f["--session"]);
  if (!record || !record.result) {
    io.err("no resolved consult record for this session; run consult resolve first");
    return 1;
  }
  const options = record.result.options.slice();
  const adds = f.adds.filter((a) => !options.some((o) => o.keys.includes(a.replace(/^key=/, ""))));
  if (adds.length > 0) {
    const notes = io.readNotes(notesPath);
    if (!notes) return 1;
    const entries = triageEntries(notes.text);
    for (const a of adds) {
      const m = /^key=([0-9a-f]{8})$/.exec(a);
      const hit = m ? entries.filter((e) => findingKey(e.section, e.body) === m[1]) : [];
      if (hit.length !== 1) {
        io.err(`--add-single ${a}: not exactly one notes entry has this key`);
        return 1;
      }
      if (options.some((o) => o.keys.includes(m[1]))) continue;
      options.push(singleOption({ key: m[1], severity: hit[0].severity || null, title: displayTitle(hit[0].body) }));
    }
  }
  const { dialog: shown, overflow, selections } = layout(options);
  let payload;
  try {
    payload = issueDialog(f["--session"], shown);
  } catch (e) {
    io.err(`the issued record cannot be written, so no dialog is printed: ${e.message}. The user can approve one filing by typing /issue-create.`);
    return 1;
  }
  process.stdout.write(`${JSON.stringify({ questions: payload.questions, overflow, selections, metadata: payload.metadata })}\n`);
  return 0;
}

const VERBS = { prepare, resolve, dialog };

function runConsult(io, argv) {
  const [verb, notesPath, ...rest] = argv;
  const f = parseFlags(rest);
  if (!Object.prototype.hasOwnProperty.call(VERBS, verb) || !notesPath || f === null || !SID_RE.test(f["--session"] || "")) {
    io.err("usage: consult prepare|resolve|dialog <absolute-path> --session <session-id> [...]");
    return 1;
  }
  return VERBS[verb](io, notesPath, f);
}

module.exports = { CONSULT_WAIT_SECONDS, runConsult };
