"use strict";
// lang-check: ignore -- the Japanese reply bodies are the fixtures under test.
// Shared #3171 fixtures: synthetic ids, the sanitized reply bodies observed from PM sessions, the ask-1..7
// table, and the seeding helpers (the workflow state request record, the supervisor audit ledger, the
// pm-review rows). Every helper writes under the caller's isolate(); none of them runs a writer under test.
// Bodies keep only the shape that decides the class (key order, marker lines, free-text structure); ids,
// names, titles and issue numbers are synthetic, and an id that was the same in one original body is the
// same synthetic id here.
const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");
const F = require("../feature-2668-find-peer/fixtures");

const { ROOT, agentsListText, realAgentsListText, makeFixtures, REAL_OWN_LINE_2026_11_09, REAL_OWN_LINE_NO_SUFFIX } = F;
const rel = (p) => path.join(ROOT, p);
const fwd = (p) => p.replace(/\\/g, "/");

// id(p8) -> a fixed lower-case UUID that starts with p8.
const id = (p8) => `${p8}-3171-4171-8171-${p8}0000`;
const IDS = { SELF: id("5e1f3171"), PM: id("e0e03171"), MSG: id("a0a03171"), OTHER: id("0f0f3171"), THIRD: id("7a7a3171"), MSG2: id("c0c03171") };
const REPO = "example-owner/example-repo";
const SIG = (e8) => `— [PM] PM-alpha: ${REPO}#4101 ${REPO}#4102 Group: fixture issues sid-${e8}`;
const pmHeader = (e, o) => `[peer-msg v1] from-session=${e} msg-id=${o} reply-to=from reply-kind=from role=pm pm-issues=${REPO}#4101,${REPO}#4102,${REPO}#4103`;

// The two review timings: kind -> the --timing value and the h3 text of its duty heading (sections.js CONTRACT).
const TIMING = { "plan-review": "before-plan-confirm", "pr-review": "before-user-verification" };
const HEADING = { "plan-review": "Before plan confirmation sentinel", "pr-review": "Before user verification" };

// BODIES: the 16 observed replies. text({M, E, S, O}) with M = request msg-id, E = the PM (expected sender),
// S = the requesting session, O = another msg-id. survey = the type survey-code gave; reason / result = the
// expected classifyReply reason and verify RESULT; code = the verify exit with a full --expect-session.
const BODIES = [
  { name: "key-variant-1", survey: "key-variant", reason: "key-variant", result: "no-ack", code: 3,
    text: ({ M }) => `[peer-ack v1] reply-to-msg-id=${M}\nPR を作成してください。\n` },
  { name: "key-variant-2", survey: "key-variant", reason: "key-variant", result: "no-ack", code: 3,
    text: ({ M }) => `[peer-ack v1] reply-to-msg-id=${M}\n着手を確認しました。範囲はこの issue だけです。\n` },
  { name: "key-variant-3", survey: "key-variant", reason: "key-variant", result: "no-ack", code: 3,
    text: ({ M, E }) => `[peer-ack v1] msg-id=${M}\n\`git push\` のあとで PR を作ってください。\n${SIG(E.slice(0, 8))}\n` },
  { name: "key-variant-4", survey: "key-variant", reason: "key-variant", result: "no-ack", code: 3,
    text: ({ M, E }) => `[peer-ack v1] msg-id=${M} heading=Before user verification\nPR の review を確認しました。\n${SIG(E.slice(0, 8))}\n` },
  { name: "key-variant-5", survey: "key-variant", reason: "key-variant", result: "no-ack", code: 3,
    text: ({ M }) => `[peer-ack v1] msg-id=${M}\n` },
  { name: "key-variant-6", survey: "key-variant", reason: "key-variant", result: "no-ack", code: 3,
    text: ({ M }) => `[peer-ack v1] msg-id=${M} heading=Before user verification\n` },
  { name: "key-variant-7", survey: "key-variant", reason: "key-variant", result: "no-ack", code: 3,
    text: ({ M }) => `[peer-ack v1] reply-to-msg-id=${M}\nPR #4101 は PM OK です。user_verified に進めてください。\n` },
  // The expected sender's one header, then a broken ack naming this msg-id: the peer-message exception, key-variant.
  { name: "key-variant-8", survey: "key-variant", reason: "key-variant", result: "no-ack", code: 3,
    text: ({ M, E, O }) => `${pmHeader(E, O)}\n[peer-ack v1] msg-id=${M} session=${E}\n` },
  { name: "free-text-1", survey: "free-text", reason: "free-text", result: "no-ack", code: 3,
    text: () => "ack。次の点を確認しました。\n- PR の範囲は #4101 だけ\n- test は追加済み\n- docs の更新は不要\n" },
  { name: "free-text-2", survey: "free-text", reason: "free-text", result: "no-ack", code: 3,
    text: () => "ack: #4101 の着手を了承します。\n" },
  { name: "free-text-3", survey: "free-text", reason: "free-text", result: "no-ack", code: 3,
    text: ({ E }) => `ack: \`/pm-add #4101 #4102\` を実行しました。\n[PM] PM-alpha sid-${E.slice(0, 8)}\n` },
  // The msg-id this wrapper names is the request's own, so it carries no other id (free-text, not conflict).
  { name: "free-text-4", survey: "free-text", reason: "free-text", result: "no-ack", code: 3,
    text: ({ M }) => `<cross-session-message from="uds:\\\\.\\pipe\\LOCAL\\cc-msg-${"0".repeat(32)}" from-name="[PM] PM-alpha: ${REPO}#4101 ${REPO}#4102" from-mode="prompting">\nPM-alpha: ack msg-id=${M}。#4101 の PR 作成を了承します。\n- 範囲はこの issue だけ\n- test を先に書く\n- docs は後で\n</cross-session-message>\n` },
  { name: "own-format", survey: "own-format", reason: "own-format", result: "no-ack", code: 3,
    text: ({ M, E }) => `[peer-msg v1] ack msg-id=${M}。#4101 の着手を受け取りました。PM-alpha(sid-${E.slice(0, 8)})からの指示です。\n- 範囲を守る\n- test を先に書く\n- PR は 1 本\n- review を待つ\n[PM] PM-alpha sid-${E.slice(0, 8)}\n` },
  { name: "peer-message", survey: "peer-message", reason: "peer-message", result: "no-ack", code: 3,
    text: ({ E, O }) => `${pmHeader(E, O)}\nPR の前に確認してほしい点があります。\n- 範囲\n- test\n- docs\n` },
  { name: "session-self", survey: "session-self", reason: "session-self", result: "mismatch", code: 4,
    text: ({ M, S }) => `[peer-ack v1] ack-of=${M} session=${S}\n[PM alpha → S3] 内容を確認しました。PR を作成してください。\n` },
  // Observed with an 8-digit --expect-session: the reply is a valid ack, the argument is what is wrong.
  { name: "short-expect-session", survey: "match", reason: "match", result: "match", code: 0, shortExpect: true,
    text: ({ M, E }) => `[peer-ack v1] ack-of=${M} session=${E}\n確認しました。進めてください。\n` },
];
const body = (name) => BODIES.find((b) => b.name === name);
const textOf = (name, ids = {}) => body(name).text(Object.assign({ M: IDS.MSG, E: IDS.PM, S: IDS.SELF, O: IDS.OTHER }, ids));

// ASKS: the seven replies that made a session ask the user. ask-1..5 are pre-pr replies whose first
// decision must be resend; ask-6 / ask-7 are own-session lines on which `header` must fall back to from.
const ASKS = [
  { name: "ask-1", body: "session-self" }, { name: "ask-2", body: "free-text-1" }, { name: "ask-3", body: "free-text-2" },
  { name: "ask-4", body: "key-variant-7" }, { name: "ask-5", body: "free-text-3" },
  { name: "ask-6", ownLine: REAL_OWN_LINE_2026_11_09 }, { name: "ask-7", ownLine: REAL_OWN_LINE_NO_SUFFIX },
];

const io = () => require(rel("hooks/workflow-state/state-io"));
const supSchema = () => require(rel("hooks/lib/supervisor-state-schema"));
const supShared = () => require(rel("hooks/lib/supervisor-state-writer/shared"));
const ctlDir = (sid) => require(rel("hooks/workflow-state/state-io/control-dir")).getSessionControlDir(sid);

const AT = "2026-11-20T00:00:00.000Z";
// entry(kind, msgIds, resends, v) -> one peer_msg_requests value in the detail's Request record shape.
const entry = (kind, msgIds, resends = 0, v = 1) => ({ v, kind, msg_ids: msgIds.slice(), resends, last_decision: null, created_at: AT });
const kindOf = (key) => key.slice(0, key.indexOf(":"));
// ledgerEntry(runId, outcome, verdict) -> an audit.ledger entry of the supervisor state.
const ledgerEntry = (runId, outcome, verdict) => ({ id: runId, tr_ids: ["TR2"], cause: "pre-confirm:detail", transitions: [], verdict,
  verdict_summary: verdict ? "fixture" : null, outcome, armed_at: AT, terminal_at: outcome === "terminal" ? AT : null, sub_checks: [], input_key: {} });
// pmRow(round, pr, source) -> the variable columns of a PM verdict row, or of the user's row (source "user").
const pmRow = (round, pr, source = "pm") => Object.assign({ counter_round: round, source, run_id: `pr:${pr}`, fingerprint: "a".repeat(40) },
  source === "pm" ? { verdict: "OK", writer_sid: IDS.PM } : { verdict: "ACCEPTED" });
// storedRow(sid, row, prev) -> row in the schema v2 column set that review-rounds-store.js appendRow writes.
const storedRow = (sid, r, prev) => ({
  schema_version: 2, format: "pm-review", reentry: 0, reentry_cause: "", round: r.counter_round, state_sid: sid, event_seq: 0,
  fingerprint: r.fingerprint, fingerprint_changed: prev ? r.fingerprint !== prev.fingerprint : null, verdict: r.verdict, exit: null,
  source: r.source, run_id: r.run_id, writer_sid: r.writer_sid || sid, at: AT, counter_round: r.counter_round,
});

let serial = 0;
// make(tmp) -> helpers bound to one tmp root. The caller runs isolate() first.
function make(tmp) {
  const P = makeFixtures(tmp);
  const newSid = () => `5e1f3171-3171-4171-8171-${String(++serial).padStart(12, "0")}`;
  const statePath = (sid) => io().getStatePath(sid);
  function writeJson(p, v) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof v === "string" ? v : JSON.stringify(v, null, 2)); }
  // seedState(sid, requests, patch) -> a v5 workflow state with peer_msg_requests (omitted when null).
  function seedState(sid, requests, patch) {
    const st = io().createInitialState(sid, { cwd: fwd(tmp), git_branch: "fixture" });
    if (requests) st.peer_msg_requests = requests;
    writeJson(statePath(sid), Object.assign(st, patch || {}));
    return sid;
  }
  const rawState = (sid) => { try { return JSON.parse(fs.readFileSync(statePath(sid), "utf8")); } catch (_) { return null; } };
  const record = (sid, key) => { const st = rawState(sid); return st && st.peer_msg_requests ? st.peer_msg_requests[key] : undefined; };
  const corruptState = (sid) => writeJson(statePath(sid), "{ not json");
  // seedLedger(sid, entries) -> the supervisor state of sid with exactly these audit.ledger entries.
  function seedLedger(sid, entries) {
    const st = supSchema().createEmptyState(sid);
    st.audit.ledger = entries;
    supShared().writeAtomic(supShared().getStatePath(sid, { forWrite: true }), st);
  }
  const supBytes = (sid) => { try { return fs.readFileSync(supShared().getStatePath(sid), "utf8"); } catch (_) { return null; } };
  const recPath = (sid) => path.join(ctlDir(sid), "pm-review-review-rounds.jsonl");
  function seedPmRows(sid, rows) {
    const text = rows.map((r, i) => JSON.stringify(storedRow(sid, r, rows[i - 1]))).join("\n");
    writeJson(recPath(sid), rows.length ? `${text}\n` : "");
  }
  const pmRowsBytes = (sid) => { try { return fs.readFileSync(recPath(sid), "utf8"); } catch (_) { return null; } };

  // The agents file of the requesting session: its own row and the PM's row (production policy: name).
  const agents = (self) => P.writeFile("agents.txt", agentsListText([
    { ref: "r7", name: `#3171 Fixture sid-${self.slice(0, 8)}`, sessionId: self },
    { ref: "r8", name: `[PM] PM-alpha sid-${IDS.PM.slice(0, 8)}`, sessionId: IDS.PM }]));
  const badAgents = () => P.writeFile("agents-bad.txt", realAgentsListText([{ ref: "d4e5f6", name: "#1 Other sid-0f0f3171" }], { raw: "This session is [PM] x [42d2bd]" }));
  const ownLineAgents = (line) => P.writeFile("agents-own.txt", realAgentsListText([{ ref: "d4e5f6", name: `[PM] PM-alpha sid-${IDS.PM.slice(0, 8)}` }], { raw: line }));
  const ackFile = (text) => P.writeFile("ack.txt", text);
  const missingFile = () => path.join(tmp, "no-such-ack.txt");

  // cli(args, as, env) -> bin/peer-msg run as session `as` (null: no session id).
  const cli = (args, as, env) => P.runBin("bin/peer-msg", args, { env: Object.assign({ CLAUDE_CODE_SESSION_ID: as === undefined ? null : as }, env || {}) });
  // verify runs as the requesting session (IDS.SELF by default): its own id is what session-self compares.
  const verify = (msgId, expect, file, as = IDS.SELF) => cli(["verify", "--msg-id", msgId, "--expect-session", expect, "--ack-file", file], as);
  const ack = (msgId, as, timing) => cli(["ack", "--msg-id", msgId, ...(timing ? ["--timing", timing] : [])], as);
  const header = (self, args) => cli(["header", "--agents-file", agents(self), ...args], self);
  // decide({self, key, msgId, reply, agentsFile, file}) -> resend-decision as the requesting session.
  function decide(o) {
    const file = o.file || (o.reply === null ? missingFile() : ackFile(o.reply));
    return cli(["resend-decision", "--request", o.key, "--msg-id", o.msgId, "--expect-session", o.expect || IDS.PM,
      "--ack-file", file, "--agents-file", o.agentsFile || agents(o.self)], o.self);
  }
  const remarks = (file) => cli(file === undefined ? ["remarks"] : ["remarks", "--ack-file", file]);
  // runAckCommand(value, as) -> the ACK_COMMAND value run as is by a bash shell, with the main root at this checkout.
  function runAckCommand(value, as) {
    const r = cp.spawnSync("bash", ["-c", value], { cwd: P.neutral, env: P.childEnv({ AGENTS_MAIN_ROOT: fwd(ROOT), CLAUDE_CODE_SESSION_ID: as }), encoding: "utf8", timeout: 60000 });
    return { code: r.status, out: r.stdout || "", err: `${r.stderr || ""}${r.error ? String(r.error) : ""}` };
  }
  return { P, newSid, statePath, seedState, rawState, record, corruptState, seedLedger, supBytes, seedPmRows, pmRowsBytes, recPath,
    agents, badAgents, ownLineAgents, ackFile, missingFile, cli, verify, ack, header, decide, remarks, runAckCommand };
}

const brief = (r) => `exit=${r.code}\n${r.out}${r.err}`;
const HEADER_LINE_RE = /^\[peer-msg v1\] from-session=(\S+) msg-id=(\S+) reply-to=(.*) reply-kind=(\S+?)(?: role=pm pm-issues=\S+)?$/;
const headerLine = (out) => String(out).split(/\r?\n/).find((l) => l.startsWith("[peer-msg v1] ")) || null;

module.exports = { ROOT, IDS, REPO, TIMING, HEADING, BODIES, ASKS, body, textOf, entry, kindOf, ledgerEntry, pmRow, make, brief,
  HEADER_LINE_RE, headerLine, load: F.load, tmpRoot: F.tmpRoot, uuid: F.uuid };
