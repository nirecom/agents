"use strict";
// Fixture texts of tests/bin/feature-3331-procedure-steps*.js (#3331): what the CLIs and the reader hand back. No case markers.
const fs = require("node:fs");
const path = require("node:path");
const { H, S, M1 } = require("./world");

const LIST = "fixture ListAgents output\n";
const PM_TAIL = "PM_ID=PM1\nPM_NAME=pm-one\nPM_SESSION_ID=pm-full-1\nRECORDED=yes\nREASON=assigned\n";
const PM = `DESTINATION=pm\nROW=1\n${PM_TAIL}`;
const CANDIDATES = ["CANDIDATE_1=PM1\tpm-one\t--pm PM1\n", "CANDIDATE_2=-\tpm-two\t--pm-session pm-full-2\n"];
// askRule(reason, n, stderr): pm-destination that cannot decide and lists n candidates, exit 3.
const askRule = (reason, n) => ({ stdout: `DESTINATION=ask\nROW=2\nRECORDED=no\nREASON=${reason}\n${CANDIDATES.slice(0, n).join("")}`, exit: 3 });
const PROBE = { stdout: "ROLE=pml1\nPROBE_COUNT=1\nPROBE_TO_0=peer-7\nPROBE_TEXT_0=[peer-probe v1] nonce=n7\nNEXT=send the probes\n", exit: 3 };
const PROBED = [{ match: "--probe-wait", stdout: "DESTINATION=peer-7\n" }, PROBE];
const noPeer = (reason, exit = 5) => [{ stdout: `REASON=${reason}\nSTOP_REASON=${reason}\n`, exit }];
// SEND_FAILS: the first address can fail over; the retry names another one, or stops.
const failover = (retry) => [{ match: "--failed", ...retry }, { stdout: "DESTINATION=peer-1\nDESTINATION_STAGE=0\nNEXT_ON_SEND_FAILURE=node \"bin/find-peer\" --session pm-full-1 --failed 0\n" }];
const peer = (decision, verify = 0, remarks = "") => ({
  [S.peerMsg]: [{ match: "^header", stdout: require("./world").HEADER }, { match: "^verify", exit: verify }, { match: "^remarks", stdout: remarks },
    { match: "^resend-decision", stdout: decision }],
});
const PAUSE = "echo <<WORKFLOW_NEXT_STEP_PAUSE: ";
const RESUME = "echo <<WORKFLOW_NEXT_STEP_RESUME: ";
const timer = (seconds) => ["bin/peer-msg timer", `--msg-id ${M1} `, `--seconds ${seconds} `];
const wait = (seconds) => [PAUSE, timer(seconds)];

// gate(action, {step, reason, extra, hint}): what `next-step --gate` prints.
const gate = (action, o = {}) => `GATE_ACTION=${action}\nGATE_CONFIRM_DETAIL=on\n${o.extra || ""}GATE_HINT="${o.hint || `fixture hint of ${action}`}"\n`
  + `REASON="${o.reason || `${o.step || "detail"}: CONFIRM_DETAIL=on`}"\n`;

const QUESTION = { header: "Follow-ups", question: "Which findings are filed?", multiSelect: true };
const DIALOG = {
  questions: [{ ...QUESTION, options: [{ label: "One finding", description: "HIGH" }, { label: "A bundle", description: "2 findings" }] }],
  overflow: [], metadata: { source: "notes-promotion.final-list" },
  selections: [{ label: "One finding", issueCreateArgs: ["--finding-key", "aaaaaaaa"] },
    { label: "A bundle", issueCreateArgs: ["--finding-key", "bbbbbbbb", "--finding-key", "cccccccc", "--placement-sub-of", 12] }],
};
const RESOLVED = { excluded: [], options: [], reasonLine: "none excluded", ignored: [], pmReply: false };
const entry = (key, lineNumber, title, more) => ({ key, lineNumber, section: "BugsFound", severity: "HIGH", body: `HIGH ${title}`, title, ...more });
const NO_GROUPS = { autoHigh: [], finalList: [], overflow: [], discard: [], testFailureHandoff: [] };
const FINAL = [entry("aaaaaaaa", 3, "first"), entry("bbbbbbbb", 4, "second"), entry("cccccccc", 5, "third")];
const prepared = (self) => `PM=absent\nWAIT_SECONDS=600\nNOTICE=The follow-ups are judged in this session.\nNEXT=Write your own judgment to SELF_FILE.\nMESSAGE_FILE=C:/x/message.txt\nSELF_FILE=${self}\n`;
const SELF = "C:/x/self file.txt";

// notes(P, groups, text) -> {file, cli}: a real notes file and the answers of the triage CLI for it.
let seq = 0;
function notes(P, groups, text) {
  const dir = path.join(P.W.tmp, "it's local", `notes ${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "WORKTREE_NOTES.md");
  fs.writeFileSync(file, text || "# Notes\n## BugsFound\n- HIGH first\n- HIGH second\n- HIGH third\n## ManualReminders\n- turn the fixture lamp off\n");
  const found = JSON.stringify({ action: "promote", resolvedVia: "fixture", notesPath: H.fwd(file) });
  return { file: H.fwd(file), cli: { [S.triage]: [{ match: "^resolve", stdout: found }, { match: "^list", stdout: JSON.stringify({ ...NO_GROUPS, ...groups }) }] } };
}
const CALLER = { args: ["--caller", "issue-close-finalize", "--issue", "7"], closes: [7] };

// tsv(rows): the finder's output; a row is {query, verdict, reason, target, languages, shapes}.
const FINDER = ["query", "verdict", "reason", "target", "target_lines", "candidates", "viable", "excluded", "languages", "shapes", "time"];
const tsv = (rows) => [FINDER, ...rows.map((r) => FINDER.map((k) => r[k] || "-"))].map((c) => c.join("\t")).join("\n").concat("\n");
const UNSUPPORTED = { query: "bin/tool.rb", verdict: "skipped", reason: "unsupported-language:bin/tool.rb", languages: "unsupported" };
const APPEND = { query: "bin/a.js", verdict: "append", reason: "same-set", target: "tests/bin/a.js", target_lines: "90", languages: "js" };

// row(id, cls, o): one line of `review-loop-upstream list` (16 columns).
const row = (id, cls, o = {}) => ["1", id, `h-${id}`, "test-cause", o.rec || "A", o.rec || "A", o.b || "outline", o.down || "", o.prior || "", "Scope",
  o.quote || `quote ${id}`, "Steps", `defect ${id}`, `reason ${id}`, cls, `${id.startsWith("O") ? "planner-objection" : "reviewer"}:${id}`].join("\t");
const SOURCE = "codex-review-loop.upstream-inconsistency";
const source = (fmt, ...ids) => `${SOURCE}~v1;f=${fmt};c=1;e=1;r=2;q=${ids.map((id) => `${id.startsWith("O") ? "planner-objection" : "reviewer"}:${id}>outline`).join(",")}`;

const PR = "https://github.com/example/widget/pull/7";
const preflight = (o = {}) => `RUN_TL4=${o.tl4 || "ON"}\nGATE_RC=${o.rc === undefined ? 0 : o.rc}\n${(o.cats || []).map((c) => `CATEGORY: ${c}\tQUESTION: Did you check ${c}?\n`).join("")}`
  + `${o.extra || ""}PR_URL=${PR}\nPR_NUMBER=7\nPREFLIGHT=${o.status || "ok"}\nPREFLIGHT_REASON=\n`;

// The SEND output of `bin/pm-notify next` (bin/lib/pm-notify/next.js): the fields, then the message between two marks.
const NOTE_HEAD = "SEND\nID=note-1\nPM_ID=PM1\nPM_NAME=pm-one\nSESSION=pm-full-1\nISSUE=#7\nPOINT=plan-approved\nPR=-\n";
const NOTE_MESSAGE = ["plan-approved #7", "first summary line of the fixture", "second summary line of the fixture"];
const note = (message = NOTE_MESSAGE, head = NOTE_HEAD) => `${head}MESSAGE_BEGIN\n${message.map((l) => `${l}\n`).join("")}MESSAGE_END\n`;

module.exports = {
  NOTE_HEAD, NOTE_MESSAGE, note,
  LIST, PM, askRule, PROBE, PROBED, noPeer, failover, peer, PAUSE, RESUME, timer, wait, gate, DIALOG, RESOLVED, entry, FINAL, prepared, SELF,
  notes, CALLER, tsv, UNSUPPORTED, APPEND, row, SOURCE, source, PR, preflight,
};
