"use strict";
// The pm key writer's output stage (#2941, #3056), run on a command's result after the PM lock is released:
// the SKILL.md guidance line, the PM inbox, and the PM duties of a route that gives the session its PM role.
// Each step is fail-open: it never changes whether the command was applied.

const C = require("./writer-common");
const { budgetOf } = require("./budget");
const { PM_STATE_SKILLS, skillMdPath } = require("./names");
const { forgeKindOf } = require("../../bin/lib/forge-kind");

// forgeKindFor(origin, deps) -> the forge kind of the writer's home origin; deps.forgeKindOf is the test seam.
// The overlap check and the inbox both follow it, so one writer run reads one forge kind.
const forgeKindFor = (origin, deps) => ((deps && deps.forgeKindOf) || forgeKindOf)({ origin: origin || "" });

// withSkillGuidance(r, name) -> r with the SKILL.md line added for a successful PM state command: a pasted
// command is recorded here but never expanded, and the model's Skill call is refused (#3056).
function withSkillGuidance(r, name) {
  if (!r || r.block || !r.context || !PM_STATE_SKILLS.includes(name)) return r;
  const line = `If the Skill tool refuses /${name}, Read ${skillMdPath(name)} and follow its procedure: the state is already recorded, so never ask the user to type the command again.`;
  return Object.assign({}, r, { context: `${r.context}\n${line}` });
}

function withWatchHint(sid, r) {
  try {
    const lines = require("../../bin/lib/pm-watch/hint").watchLines(sid);
    return lines.length > 0 ? Object.assign({}, r, { context: [r.context, ...lines].join("\n") }) : r;
  } catch (_) {
    return r;
  }
}

// withInbox(sid, r, name, input, deps) -> r with the PM's inbox (#2942) appended to its context. /pm-rename skips
// it. The inbox reads the forge of the writer's home origin (input.cwd's). An inherit reports the PML2 notices it
// carried over in this same turn (#3056 p3), next to the duties that name the inherited level. The PM watch hint
// (#2944) goes before the inbox, so that an inbox cut at the output limit leaves it.
function withInbox(sid, given, name, input, deps) {
  if (!given || given.block || !given.context || name === "pm-rename") return given;
  const r = withWatchHint(sid, given);
  try {
    const home = C.homeOriginOf(input, deps);
    // a home not judged GitHub hands null: the inbox then reads no forge.
    const origin = forgeKindFor(home, deps) === "github" ? home : null;
    const inbox = require("../../bin/lib/pm-notify/inbox");
    const budget = budgetOf(deps);
    const budgetMs = budget.limited ? budget.inboxMs() : inbox.DEFAULT_BUDGET_MS;
    const text = inbox.runInbox(sid, { budgetMs, drift: false, origin, spawnSync: deps && deps.spawnSync, notices: true });
    return text ? Object.assign({}, r, { context: `${r.context}\n${text}` }) : r;
  } catch (_) {
    return r;
  }
}

const QUEUED_NOTE = "[pm-session] the rest of this output follows in the next hook outputs.";
const OVERFLOW_FILE = "pm-inbox-overflow.md";
const overflowNote = (file) => `[pm-session] the rest of this output did not fit and was appended to ${file}: Read that file now (the newest entry is at its end).`;

// splitHead(context, room, note) -> {kept, over}: the leading lines of context within room bytes, ended by note,
// and the lines after them. The inbox is uncapped and its notices are consumed by the read, so an over line is
// queued or spilled to a file, never dropped.
function splitHead(context, room, note = QUEUED_NOTE) {
  if (Buffer.byteLength(context, "utf8") <= room) return { kept: context, over: [] };
  const lines = context.split("\n");
  let used = Buffer.byteLength(note, "utf8");
  let n = 0;
  while (n < lines.length && used + Buffer.byteLength(lines[n], "utf8") + 1 <= room) used += Buffer.byteLength(lines[n++], "utf8") + 1;
  return { kept: lines.slice(0, n).concat(note).join("\n"), over: lines.slice(n) };
}

// spillOver(sid, context, part0, max) -> the head when the queue refused the over lines: they are appended (an
// unread earlier spill must survive) to a control file that needs no queue lock. null when that file cannot be
// written either.
function spillOver(sid, context, part0, max) {
  try {
    const file = require("../lib/control-sidecar").sidecarPath(sid, OVERFLOW_FILE, { forWrite: true });
    if (!file) return null;
    const note = overflowNote(file.replace(/\\/g, "/"));
    const { kept, over } = splitHead(context, max - Buffer.byteLength(part0, "utf8") - 1, note);
    if (over.length) require("fs").appendFileSync(file, `## ${new Date().toISOString()}\n${over.join("\n")}\n\n`, "utf8");
    return kept;
  } catch (_) {
    return null;
  }
}

// withDuties(sid, r, input) -> r with the full PM duties of r.delivery.route after its context (#3056 p3): part 0
// (the minimal form) here, parts 1..n from the slots of this event and queued as their backstop (a promote has no
// slot: the queue alone delivers them, routes.isSlotted). Duties that
// cannot be assembled for a PM give the [pm-session] fallback note instead. delivery never leaves the writer.
function withDuties(sid, r, input, deps) {
  if (!r || !r.delivery) return r;
  const { delivery, ...rest } = r;
  if (rest.block || !rest.context) return rest;
  try {
    const D = require("../lib/pm-instructions/delivery");
    const cwd = input && typeof input.cwd === "string" && input.cwd ? input.cwd : undefined;
    // The deadline follows the writer's own budget and starts now; left to prepare it would anchor at process start.
    const budget = budgetOf(deps);
    const deadline = require("../lib/hook-deadline").createDeadline({
      hookTimeoutMs: budget.limited ? budget.left() + 700 : 20000, uptimeSec: () => 0,
    });
    const p = D.prepare(sid, { route: delivery.route, timing: "session-start", cwd, pm: true, deadline });
    if (p.kind === "failed") return Object.assign(rest, { context: `${rest.context}\n${D.fallbackNote(p.reason)}` });
    if (p.kind !== "pm") return rest;
    const { assembleWithinBudget, HOOK_OUTPUT_MAX_BYTES } = require("../lib/hook-output-budget");
    const { kept, over } = splitHead(rest.context, HOOK_OUTPUT_MAX_BYTES - p.face.minimalBytes - 1);
    // Part 0 after this writer's own write; the over lines lead the queue, ahead of parts 1..n (S1-3).
    const d = D.splitDelivery(sid, p.face, { lead: over.concat(p.face.waitLead || []), slotted: require("./routes").isSlotted(delivery.route) });
    const part0 = { minimalBytes: Buffer.byteLength(d.text, "utf8"), renderWithin: () => d.text };
    // A queue that cannot take the over lines spills them to a file; failing that, they stay here: too large beats lost.
    const head = over.length && !d.queued ? spillOver(sid, rest.context, d.text, HOOK_OUTPUT_MAX_BYTES) || rest.context : kept;
    return Object.assign(rest, { context: assembleWithinBudget({ anchor: [], head: [head], pm: part0 }) });
  } catch (_) {
    return withFallbackNote(rest);
  }
}

// withFallbackNote(r) -> r with the [pm-session] fallback note after its context; r unchanged when even that fails.
function withFallbackNote(r) {
  try {
    const note = require("../lib/pm-instructions/delivery").fallbackNote();
    return Object.assign({}, r, { context: `${r.context}\n${note}` });
  } catch (_) {
    return r;
  }
}

// Room left after the hand-over scan for the inbox and the duties of the same hook output.
const HANDOVER_RESERVE_MS = 1500;

// withHandover(sid, r, input, deps) -> r after the PM hand-over of an inherit (#3056 p3): the WIP holders and the
// pending PM destinations move to sid. The duties stay with withDuties; a scan cut by the hook budget resumes at a
// later event (clear-handover.maybeRun). The WIP retarget lives in bin, so it is injected from here.
function withHandover(sid, r, input, deps) {
  const from = r && !r.block && r.delivery && r.delivery.handoverFrom;
  if (!from) return r;
  try {
    const budget = budgetOf(deps);
    const deadline = budget.limited ? budget.hookDeadlineAt - HANDOVER_RESERVE_MS : undefined;
    const { retargetWipHolders } = require("../../bin/lib/resume-session/wip-holder-retarget");
    const cwd = input && typeof input.cwd === "string" && input.cwd ? input.cwd : null;
    require("../lib/pm-handover").transfer({ upstreamSid: from, downstreamSid: sid, cwd, mode: "hook", deadline, retargetWip: retargetWipHolders });
  } catch (_) { /* fail-open: the PM role is already inherited */ }
  return r;
}

module.exports = { forgeKindFor, withSkillGuidance, withInbox, withDuties, withHandover };
