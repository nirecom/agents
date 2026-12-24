"use strict";
// hooks/stop-confirm-plan-guard/ending.js — how a turn ends while an approval is awaited: quiet, one
// continue, or a notice the user sees. The table: docs/architecture/claude-code/settings/hooks.md.

const CC = require("../lib/confirm-continuation");
const PS = require("../lib/presentation-state");
const V = require("../lib/presentation-version");
const { memberRow } = require("../lib/presentation-members");
const { parseLines } = require("../lib/plan-link-turn-check");
const { tailReadUntil } = require("./deadline");

const { PRESENT_ASKED, SENTINEL_ASKED, DIALOG_REACHED } = PS.STAGES;
const QUIET = Object.freeze({ kind: "quiet" });

const isPlan = (p) => !!p.member && memberRow(p.member).kind === "plan";

// shownOf(ctx, p) -> the present line for the output; with no time left the line is left out.
function shownOf({ sid, deadline }, p) {
  if (!isPlan(p) || Date.now() >= deadline) return {};
  try {
    return CC.presentPlanLine(sid, p.member);
  } catch (_) {
    return {};
  }
}

const noticeOf = (ctx, p, why) => ({ kind: "notice", text: CC.waitingNotice(p, shownOf(ctx, p), why), why: why || "already asked in this turn" });

// ask(ctx, p, stage, reasonOf) -> the continue when this turn has not asked for it yet, else a notice.
function ask(ctx, p, stage, reasonOf) {
  const { sid, turnId, deadline } = ctx;
  const reason = reasonOf();
  if (Date.now() >= deadline) return noticeOf(ctx, p, "the time budget ran out");
  const moved = PS.advance(sid, p.member, { version: p.version, turnId, stage }, { deadline });
  if (moved === "advanced") return { kind: "continue", reason };
  return noticeOf(ctx, p, moved === "failed" ? "its state could not be written" : "");
}

// transcriptOf(ctx) -> the session's tail as far back as the time allows; what is not read does not count.
function transcriptOf({ input, deadline }) {
  return require("../lib/transcript-reader").readTurnTail({ input, reachedBy: () => false, deadlineAt: tailReadUntil(deadline) });
}

// userRejected(ctx, tail, member) -> whether the user rejected the newest echo. A tail without the final message may
// lack that echo, so it proves nothing; `undecidable` is not used, since it is also true for a partly read tail.
function userRejected({ input }, tail, member) {
  const message = input.last_assistant_message;
  if (typeof message === "string" && !require("../lib/transcript-reader").flushed(tail.lastTextBlock, message)) return false;
  return require("../lib/presentation-turn/echo-rejection").userRejectedEcho(tail.entries, member);
}

function judge(ctx, p) {
  const { sid, text, cwd, deadline } = ctx;
  if (p.kind === "none") return QUIET;
  const lines = parseLines(text).filter((l) => l.member === p.member);
  if (p.member && lines.length === 0 && require("../lib/next-step-pause-marker").isPauseActive(sid, p.step)) return QUIET;
  if (p.kind === "unknown") return noticeOf(ctx, p, p.why);
  const presentable = p.ready &&
    lines.some((l) => V.sameVersion(V.lineVersion(l, { sid, current: p.version, cwd, deadline }), p.version));
  const transcript = presentable ? null : transcriptOf(ctx);
  if (!presentable && require("../lib/background-wait").openBackgroundTasks(transcript.entries).length > 0) return QUIET;

  const broken = p.stage.kind === "broken";
  if (broken) PS.discardState(sid, p.member);
  const s = broken ? null : p.stage.state;
  // An unreadable turn id: a continued Stop keeps the stored turn so the forward-only stage bounds it.
  const turnId = ctx.turnId || (ctx.active ? s && s.turnId : `unread-${Date.now()}`);
  if (!turnId) return noticeOf(ctx, p, "the turn id could not be read");
  const at = Object.assign({}, ctx, { turnId });
  // The dialog was asked for in this very turn: only the user's own rejection starts the way to it again.
  if (s && s.stage === DIALOG_REACHED && s.turnId === turnId && V.sameVersion(s.version, p.version) &&
    !userRejected(ctx, transcript || transcriptOf(ctx), p.member)) {
    return noticeOf(ctx, p, "the approval echo ended without the user's answer");
  }
  if (!presentable) return ask(at, p, PRESENT_ASKED, () => CC.showAgainReason(p, shownOf(at, p)));
  const relint = isPlan(p) ? require("../lib/presentation-turn/block-reasons").planRelintReason(sid, p.member) : null;
  if (relint) return ask(at, p, PRESENT_ASKED, () => require("../lib/conv-lang").withConvLang(relint.reason));
  return ask(at, p, SENTINEL_ASKED, () => CC.sentinelReason(p.member));
}

// endingOf({sid, input, text, cwd, turnId, active, deadline}, pending) -> {kind: "quiet"} | {kind: "continue", reason}
// | {kind: "notice", text, why}. A judgment that throws is a notice: never a block, never silence.
function endingOf(ctx, pending) {
  try {
    return judge(ctx, pending);
  } catch (e) {
    return noticeOf(ctx, pending, String((e && e.message) || e));
  }
}

module.exports = { endingOf };
