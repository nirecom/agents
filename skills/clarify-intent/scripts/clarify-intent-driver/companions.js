"use strict";
// --at companions of clarify-intent-driver.js: the pre-check, the offered candidates and the check of the answers.
// Nothing is adopted before every question is settled, because the merge closes each adopted issue.

const F = require("../../../../bin/lib/skill-driver/frame");
const { formatLines, percentEncode } = require("../../../../bin/workflow/lib/directive-output");
const { controlPath } = require("../../../../hooks/workflow-state/state-io/control-dir");
const { load, split, clean, readOr } = require("./common");
const { openInterview } = require("./interview");

const { step, need, isObject, isText, raw, parseKv, oneLine, inHint, renderBody } = F;
const PRECHECK = "skills/clarify-intent/scripts/precheck-companions.sh";
const REFERENCE = "skills/clarify-intent/reference/companion-batch-presentation.md";
const PER_QUESTION = 3;
const note = (text) => raw(`NOTICE: ${clean(text)}`);

function snapshotOf(c, runId) {
  try {
    const data = JSON.parse(readOr(controlPath(c.sid, "companion-precheck.json"), ""));
    return isObject(data) && isText(runId) && data.run_id === runId ? data : null;
  } catch (_e) {
    return null;
  }
}

function precheck(c, s) {
  const local = s.closes.map(split).filter((r) => !r.repo).map((r) => r.number);
  if (local.length === 0) return openInterview(c, s);
  const r = c.cli(PRECHECK, ["--seed", local[0], "--exclude", local.join(","), "--session", c.sid]);
  const without = (why) => openInterview(c, { ...s, notices: [`companion pre-check: ${why}; going on without companions`] });
  if (![0, 1, 3].includes(r.code)) return without(oneLine(r.err) || `exit ${r.code}`);
  const snap = snapshotOf(c, parseKv(r.out).RUN_ID);
  if (!snap) return r.code === 1 ? openInterview(c, s) : without("its snapshot is missing or of another run");
  const list = (v) => (Array.isArray(v) ? v : []);
  const next = { ...s, baseline: snap.baseline_verdict, signals: list(snap.baseline_signals), unreadable: list(snap.unreadable), unreadableRest: snap.unreadable_rest || 0,
    notices: list(snap.notices).map((n) => (isObject(n) ? `${n.code}: ${n.detail}` : n)),
    candidates: r.code === 1 ? [] : list(snap.candidates).filter((k) => isObject(k) && Number.isInteger(k.number)) };
  if (snap.status === "partial") next.notices.push("the pre-check is partial, so candidates may be missing");
  return next.candidates.length === 0 ? openInterview(c, next, unreadable(next)) : judge(c, next);
}

const unreadable = (s) => [s.unreadable.map((u) => raw(`UNREADABLE: ${clean(isObject(u) ? JSON.stringify(u) : u)}`)),
  s.unreadableRest > 0 && raw(`UNREADABLE: ${s.unreadableRest} more`)];
const baseline = (s) => raw(`BASELINE: ${clean(s.baseline)} (signals: ${clean((s.signals || []).join(", ")) || "none"})`);

function judge(c, s) {
  c.save({ ...s, phase: "judge" });
  return c.answer("judge", [s.notices.map(note), baseline(s),
    s.candidates.map((k) => raw(`CANDIDATE: #${k.number} sibling=${clean(k.sibling)} wip=${clean(k.wip)} decomposition=${clean(k.decomp_verdict)} tags=${clean(k.reason)} title: ${clean(k.title)}`)),
    unreadable(s),
    step(`Tell the user the NOTICE lines in one line, then judge the CANDIDATE lines by ${REFERENCE}.`),
    c.then("companions", "--result offer --input <file with JSON [{\"number\": N, \"reason\": \"<one line>\"}], [] when none is left>")]);
}

const optionOf = (s, n) => {
  const k = s.candidates.find((x) => x.number === n);
  return `#${n} ${clean(k.title)} — ${clean(s.reasons[n])}${k.wip === "unverified" ? " (not confirmed whether another session is working on it)" : ""}`;
};

function shown(s) {
  const offered = new Set(s.open.flat());
  return [baseline(s), s.candidates.map((k) => raw(`COMPANION: ${offered.has(k.number) ? "offered" : "left out"}: #${k.number} ${clean(k.title)}${
    k.decomp_verdict !== s.baseline ? ` (adding it changes the decomposition to ${clean(k.decomp_verdict)})` : ""}`)), unreadable(s)];
}
const SHOW = "Show these lines to the user in the main conversation, a left-out one with your reason, and say that a left-out one can still be added by its number.";

function askBatch(c, s, body = []) {
  c.save({ ...s, phase: "batch" });
  const ordered = s.offered;
  const pairs = s.open.flatMap((group) => {
    const range = `${ordered.indexOf(group[0]) + 1}-${ordered.indexOf(group[group.length - 1]) + 1}`;
    const none = ordered.length > PER_QUESTION ? `none of candidates ${range}` : "none of these";
    return [["QUESTION", percentEncode("Which of these issues should this session also resolve? The merge closes them.")],
      ["OPTIONS_DISPLAY", percentEncode([...group.map((n) => optionOf(s, n)), none].map((o, i) => `${i + 1}) ${o}`).join(" | "))]];
  });
  const hint = "Decode each QUESTION / OPTIONS_DISPLAY pair (percent-encoded) and ask all pairs in one AskUserQuestion call, multiSelect, metadata.source = the ASK_ID value, "
    + "with the reason after the dash in the option description. Then carry out the STEP lines.";
  return formatLines([["ACTION", "ask_user"], ["ASK_ID", "clarify-intent.companion-batch"], ...pairs, ["NEXT_HINT", `'${inHint(hint)}'`]])
    + renderBody([body, c.then("companions", `--result answered --input <file with JSON {"answers": [one list per QUESTION], "add": [numbers of other issues the user named]}; ${
      "a list holds candidate numbers, \"none\", or \"unclear\" when the free text does not say whether to add>"}`)]);
}

function parse(c, ok, what) {
  let v;
  try {
    v = JSON.parse(c.input.replace(/^\uFEFF/, ""));
  } catch (e) {
    need(false, `the input is not JSON: ${e.message}`);
  }
  need(ok(v), `the input must be ${what}`);
  return v;
}

function offer(c, s) {
  const known = new Set(s.candidates.map((k) => k.number));
  const list = parse(c, Array.isArray, "a list of {number, reason}");
  for (const o of list) need(isObject(o) && known.has(o.number) && isText(o.reason), "each entry needs the number of a CANDIDATE line and a reason");
  const offered = [...new Set(list.map((o) => o.number))];
  const open = [];
  for (let i = 0; i < offered.length; i += PER_QUESTION) open.push(offered.slice(i, i + PER_QUESTION));
  const next = { ...s, offered, open, reasons: Object.fromEntries(list.map((o) => [o.number, o.reason])) };
  if (offered.length === 0) return openInterview(c, next, [shown(next), step(SHOW)]);
  return askBatch(c, next, [shown(next), step(`Before the dialog: ${SHOW} Name the number of candidates and of questions.`)]);
}

function answered(c, s) {
  const input = parse(c, isObject, "an object with answers and add");
  const { answers, add = [] } = input;
  need(Array.isArray(answers) && answers.length === s.open.length, `answers needs ${s.open.length} list(s), one per open question`);
  need(Array.isArray(add) && add.every((n) => Number.isInteger(n) && n > 0), "add must be a list of issue numbers");
  const again = [];
  const picked = [...s.picked];
  s.open.forEach((group, i) => {
    const labels = answers[i];
    need(Array.isArray(labels) && labels.length > 0 && labels.every((l) => l === "none" || l === "unclear" || group.includes(l)),
      `answers[${i}] may hold only ${group.join(", ")}, "none" and "unclear"`);
    const numbers = group.filter((n) => labels.includes(n) || add.includes(n));
    if (labels.includes("unclear") || (labels.includes("none") && numbers.length > 0)) again.push(group);
    else picked.push(...numbers);
  });
  const asked = again.flat();
  const next = { ...s, picked, adds: [...new Set([...s.adds, ...add.filter((n) => !asked.includes(n))])], open: again };
  return again.length > 0 ? askBatch(c, next, [step("Say which answer was contradictory or unclear.")]) : settle(c, next);
}

// settle(c, s): takes the numbers the user added; one that was never shown needs its own approval.
function settle(c, s) {
  const known = new Set([...s.picked, ...s.candidates.map((k) => k.number)]);
  const [n] = s.adds.filter((x) => !known.has(x) && !s.closes.includes(`#${x}`));
  if (n !== undefined) return askAdd(c, { ...s, adding: n });
  const picked = [...new Set([...s.picked, ...s.adds])];
  const closes = [...new Set([...s.closes, ...picked.map((x) => `#${x}`)])];
  return openInterview(c, { ...s, picked, closes, adds: [], open: [] });
}

function askAdd(c, s) {
  c.save({ ...s, phase: "add-confirm" });
  return c.ask("clarify-intent.companion-add-confirm", { question: `Add #${s.adding} to the issues of this session? The merge closes it.`,
    options: ["confirmed: add it", "declined: leave it out"] },
  [step(`Before the dialog: read #${s.adding} and the primary issue, and show its title and the reason it belongs here, or that you find none or cannot read it.`),
    c.then("companions", "--result <confirmed on an explicit approval|declined>")]);
}

function companions(c) {
  if (c.result === undefined) {
    const s = load(c, "companions", "judge", "batch", "add-confirm");
    return { companions: precheck, judge, batch: askBatch, "add-confirm": askAdd }[s.phase](c, s);
  }
  if (c.result === "offer") return offer(c, load(c, "judge"));
  if (c.result === "answered") return answered(c, load(c, "batch", "interview"));
  const s = load(c, "add-confirm");
  const adds = s.adds.filter((n) => n !== s.adding);
  return settle(c, c.result === "confirmed" ? { ...s, adds, picked: [...s.picked, s.adding] } : { ...s, adds });
}

module.exports = { companions };
