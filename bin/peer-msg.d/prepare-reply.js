"use strict";
// peer-msg prepare-reply — what a reply to a [peer-msg v1] message needs, in one call (#3331): the destination, the
// ack and the text of the named issues. Each part settles on its own under <PART>_STATUS=, with <PART>_REASON= on failure.
//   prepare-reply --msg-id <id> --from-session <sid> --agents-file <p> [--from <address>] [--issue <N>]...
//     [--repo <owner/name>] [--timing <t>] [--only destination [--probe-wait] [--failed 0]]
// NEXT / NEXT_ON_SEND_FAILURE are `--only destination` calls that carry the received arguments, so no part repeats.
// Issue text comes last and blockquoted: it is untrusted, and no line of it may read as an output key.
// exit 0 all parts ok | 2 usage | 3 probes to send first | 4 a part failed (also when probes are waiting).

const path = require("path");
const { spawnSync } = require("child_process");
const C = require("./common");
const { compose } = require("./ack");
const S = require(path.join(C.HOOKS, "lib", "untrusted-text-sanitize"));
const { tool } = require("../lib/procedure-steps/lib/render");

const GH_TIMEOUT_MS = 30000;
const ISSUE_RE = /^[1-9][0-9]*$/;
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*(\/[A-Za-z0-9][A-Za-z0-9_.-]*){1,2}$/;
const VALUED = ["--msg-id", "--from-session", "--agents-file", "--from", "--repo", "--timing", "--only", "--failed"];
const LIST_REASONS = ["agents-list-required", "agents-file-unreadable", "agents-list-unparsable"];
const TELL_USER = "Send nothing; tell the user.";

// Control characters and the Unicode line ends: a value holding one cannot be printed back on a single line.
const isPrintable = (v) => v !== "" && ![...v].some((ch) => { const c = ch.codePointAt(0); return c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029; });
const inline = (v) => S.sanitizeInline(String(v).replace(/[\v\f]/g, " ")).trim();

// parse(argv) -> {o, issues, probeWait} | {usage: message}
function parse(argv) {
  const o = {};
  const issues = [];
  let probeWait = false;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--probe-wait") { probeWait = true; continue; }
    if (flag !== "--issue" && !VALUED.includes(flag)) return { usage: `unknown argument: ${flag}` };
    if (++i >= argv.length) return { usage: `${flag} needs a value` };
    if (flag === "--issue") {
      if (!ISSUE_RE.test(argv[i])) return { usage: "--issue must be an issue number" };
      if (!issues.includes(argv[i])) issues.push(argv[i]);
    } else if (o[flag] !== undefined) return { usage: `${flag} is given twice` };
    else o[flag] = argv[i];
  }
  const usage = usageOf(o, issues, probeWait);
  return usage ? { usage } : { o, issues, probeWait };
}

function usageOf(o, issues, probeWait) {
  if (!C.MSG_ID_RE.test(o["--msg-id"] || "")) return "--msg-id must be a UUID";
  if (!C.SID_RE.test(o["--from-session"] || "")) return "--from-session must be a session id";
  if (o["--agents-file"] === undefined) return "--agents-file is required";
  for (const f of ["--agents-file", "--from"]) if (o[f] !== undefined && !isPrintable(o[f])) return `${f} must be one line of printable text`;
  if (o["--repo"] !== undefined && !REPO_RE.test(o["--repo"])) return "--repo must be owner/name";
  if (o["--timing"] !== undefined && !C.headingOf(o["--timing"])) return `--timing must be one of ${Object.values(C.REVIEW_TIMING).join(", ")}`;
  if (o["--failed"] !== undefined && o["--failed"] !== "0") return "--failed takes only 0";
  if (o["--only"] === undefined) return probeWait || o["--failed"] !== undefined ? "--probe-wait and --failed need --only destination" : "";
  if (o["--only"] !== "destination") return "--only takes only destination";
  return issues.length || o["--timing"] !== undefined ? "--only destination takes no --issue and no --timing" : "";
}

const failedPart = (key, reason, more = []) => ({ status: "failed", lines: [[`${key}_STATUS`, "failed"], [`${key}_REASON`, inline(reason)], ...more] });

// attempt(key, fn) -> fn's part; a throw fails that part alone.
function attempt(key, fn) {
  try { return fn(); } catch (e) { return failedPart(key, e && e.message ? e.message : e); }
}

function issuePart(n, repo) {
  const key = `ISSUE_${n}`;
  const args = ["issue", "view", n, "--json", "number,title,state,body,comments", ...(repo ? ["--repo", repo] : [])];
  const r = spawnSync("gh", args, { encoding: "utf8", timeout: GH_TIMEOUT_MS, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  if (r.error || r.status !== 0) return failedPart(key, r.error ? r.error.message : r.stderr || `gh exit ${r.status}`);
  const issue = JSON.parse(r.stdout);
  if (!issue || typeof issue.title !== "string") return failedPart(key, "gh returned no issue");
  const { renderCommentsSection } = require("../workflow/lib/workflow-init/issue-comments");
  const text = ["## Issue body", S.quoteBlock(issue.body || "(empty)"), "", renderCommentsSection(issue), ""].join("\n").replace(/[\v\f]/g, " ");
  return { status: "ok", lines: [[`${key}_STATUS`, "ok"], [`${key}_TITLE`, inline(issue.title)], [`${key}_STATE`, inline(issue.state)]], text };
}

function ackPart(msgId, timing) {
  const a = compose(msgId, timing === undefined ? null : C.headingOf(timing));
  if (a.reason) return failedPart("ACK", a.reason);
  return { status: "ok", lines: [["ACK_STATUS", "ok"], ["ACK", a.ack], ["HEADING", a.heading]] };
}

function destinationPart({ o, probeWait }) {
  const { "--from-session": sid, "--agents-file": agentsFile, "--from": from, "--failed": failed } = o;
  const again = (more) => tool("bin/peer-msg", "prepare-reply", {
    "--msg-id": o["--msg-id"], "--from-session": sid, "--agents-file": agentsFile, "--from": from, "--only": "destination", "--failed": failed, ...more,
  });
  const flags = [...(failed === undefined ? [] : ["--failed", failed]), ...(probeWait ? ["--probe-wait"] : [])];
  const r = require("../find-peer.d/main").run(["--session", sid, "--agents-file", agentsFile, ...flags]);
  const kv = C.kvOf(r.stdout);
  const reason = kv.STOP_REASON || kv.REASON || `find-peer exit ${r.code}`;

  if (r.code === 0 && kv.DESTINATION) {
    const next = kv.NEXT_ON_SEND_FAILURE ? again({ "--failed": "0" }) : undefined;
    let onFailure = "tell the user.";
    if (next) onFailure = "run NEXT_ON_SEND_FAILURE.";
    else if (from !== undefined && failed === undefined) onFailure = "send it to the --from address.";
    return { status: "ok", lines: [["DESTINATION_STATUS", "ok"], ["DESTINATION", kv.DESTINATION], ["DESTINATION_KIND", kv.DESTINATION_KIND],
      ["NEXT_ON_SEND_FAILURE", next], ["HINT", `Start the reply with the ACK and HEADING values, one per line, and SendMessage it to DESTINATION; if that send fails, ${onFailure}`]] };
  }
  if (r.code === 3 && kv.PROBE_COUNT) {
    const probes = Object.entries(kv).filter(([k]) => /^PROBE_(COUNT|TO_\d+|TEXT_\d+)$/.test(k));
    return { status: "probe", lines: [["DESTINATION_STATUS", "probe"], ...probes, ["NEXT", again({ "--probe-wait": true })],
      ["HINT", "SendMessage each PROBE_TEXT_<i> to its PROBE_TO_<i> as the whole message, with no header and no other text; then run ListAgents, rewrite the --agents-file with its output, and run NEXT."]] };
  }
  if (kv.STOP_REASON || r.code === 5 || r.code === 6) {
    return failedPart("DESTINATION", reason, [["STOP_REASON", reason], ["HINT", kv.HINT || TELL_USER], ["SUPERSEDED_BY", kv.SUPERSEDED_BY],
      ["USER_NOTICE", kv.USER_NOTICE || `no destination for session ${sid} (${reason}); nothing was sent.`]]);
  }
  if (r.code === 8 || LIST_REASONS.includes(kv.REASON)) {
    return failedPart("DESTINATION", reason, [["NEXT", again({ "--probe-wait": probeWait })], ["HINT", "Run ListAgents, write its output to the --agents-file, and run NEXT."]]);
  }
  const fallback = failed === undefined ? from : undefined;
  return failedPart("DESTINATION", reason, fallback === undefined
    ? [["HINT", TELL_USER], ["USER_NOTICE", `no destination for session ${sid} (${reason}); nothing was sent.`]]
    : [["FALLBACK", fallback], ["HINT", "Send the reply to FALLBACK."]]);
}

function prepareReply(argv) {
  const p = parse(argv);
  if (p.usage) return C.usage(p.usage);
  const parts = [attempt("DESTINATION", () => destinationPart(p))];
  if (p.o["--only"] === undefined) {
    parts.push(attempt("ACK", () => ackPart(p.o["--msg-id"], p.o["--timing"])));
    for (const n of p.issues) parts.push(attempt(`ISSUE_${n}`, () => issuePart(n, p.o["--repo"])));
  }
  const show = ({ lines, text }) => lines.filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}\n`).join("") + (text || "");
  process.stdout.write(parts.map(show).join(""));
  if (parts.some((x) => x.status === "failed")) return 4;
  return parts.some((x) => x.status === "probe") ? 3 : 0;
}

module.exports = { prepareReply };
