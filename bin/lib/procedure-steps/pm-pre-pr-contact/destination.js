"use strict";
// Which PM is contacted (#3331): the bin/pm-destination answer, the user's choice, and the gate route of a plan audit.
const { step, run, cont, line, quoted, tool, sentinel, cli, whyOf, parseKv, need, stop, isObject, isText } = require("../lib/core");
const P = require("../lib/peer");

const NAME = "pm-pre-pr-contact";
const DESTINATION = "bin/pm-destination";
const NO_ANSWER = "pm-review.no-answer";
const CONVENTIONAL = "WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN";
const TIMING = { plan: "before-plan-confirm", "user-verified": "before-user-verification" };
const PLAN_STEPS = ["clarify_intent", "outline", "detail"];
const RUN_ID = /^[A-Za-z0-9._#-]{1,80}$/;
const ROUTE = /^(?:pm|pm-once|pm-session):[A-Za-z0-9_.-]+$/;

const gateCommand = (c, route) => run(tool("bin/workflow/next-step", "--gate", { "--audit-route": route, "--session": c.sid }));
// base(s): what outlives one round of the contact.
const base = (s) => ({ kind: s.kind, run: s.run, step: s.step, pr: s.pr });

function toGate(c, s, route, before = []) {
  c.save({ ...base(s), gate: true });
  return c.go("gate", [...before, gateCommand(c, route)]);
}

function toPeer(c, s) {
  c.save(s);
  return c.go("peer", [TIMING[s.kind] && [step("Follow the output of the next command."), cont(tool("bin/pm-instructions", { "--timing": TIMING[s.kind], "--session": c.sid }))], P.LIST_STEP]);
}

function askOwner(c, s, out) {
  const reason = parseKv(out).REASON || "unknown";
  const rows = [...out.matchAll(/^CANDIDATE_\d+=(.*)$/gm)].map((m) => m[1].trim().split("\t"));
  const cands = rows.map((r) => /^(--pm|--pm-session) (\S+)$/.exec(r[r.length - 1])).map((m) => m && [m[1], m[2]]);
  need(cands.every(Boolean), `${DESTINATION} printed a CANDIDATE line without its argument`);
  const once = reason === "record-write-failed" && Boolean(s.args && s.args.length);
  c.save({ ...s, cands, once });
  const options = [...rows.map((r) => r.join(" ")), "Look the PM up again", ...(once ? ["Use the last choice for this contact only"] : []), "Stop"];
  const question = once ? `The choice cannot be recorded (${reason}); it would hold for this contact only. Which PM is contacted?` : `Which PM is contacted? (${reason})`;
  return c.ask(`${NAME}.owner-unresolved`, "choose", { question, options },
    [line("REASON", reason), ...rows.map((r, i) => line(`CANDIDATE_${i + 1}`, r.join("\t")))],
    `Show REASON and every CANDIDATE line; name no PM of your own. Pass the number of the candidate, retry${once ? ", once" : ""} or stop.`);
}

// contact(c, s, args): asks bin/pm-destination anew; args name the user's choice.
function contact(c, s, args = []) {
  const next = { ...base(s), args };
  const r = cli(DESTINATION, [{ "--session": c.sid, "--audit-run": s.kind === "plan" ? s.run : undefined }, ...args]);
  const kv = parseKv(r.out);
  if (r.code === 3 && kv.DESTINATION === "ask") return s.kind === "plan" ? toGate(c, next, "pm") : askOwner(c, next, r.out);
  if (r.code !== 0) stop(whyOf(DESTINATION, r));
  if (kv.DESTINATION === "none") {
    return s.kind === "plan" ? toGate(c, next, "pm") : c.done([], "No PM is assigned: there is nothing to send.");
  }
  need(kv.DESTINATION === "pm" && kv.PM_SESSION_ID, `${DESTINATION} named no PM session`);
  return toPeer(c, { ...next, args: undefined, pm: kv.PM_SESSION_ID });
}

// pickOf(input) -> the argument pair of {pm} | {pm_session}.
function pickOf(input) {
  need(isObject(input) && (isText(input.pm) || isText(input.pm_session)), "pick needs --input JSON {pm} or {pm_session}");
  const pick = isText(input.pm) ? ["--pm", input.pm] : ["--pm-session", input.pm_session];
  need(ROUTE.test(`pm:${pick[1]}`), "the picked PM is not an id");
  return pick;
}
const routeOf = ([flag, id]) => `${flag === "--pm" ? "pm" : "pm-session"}:${id}`;
const repick = (c, s, pick) => (s.kind === "plan" ? toGate(c, s, routeOf(pick)) : contact(c, s, pick));

// conventional(c, s, input): this one audit is the conventional audit; a PM the user picked too is recorded first.
function conventional(c, s, input) {
  need(isObject(input) && isText(input.reason), "conventional needs --input JSON {reason}");
  const target = s.kind === "plan" ? s.step : `PR#${s.pr}`;
  need(target, "the plan step of this audit is unknown; give `step` at --at start");
  const also = isText(input.pm) || isText(input.pm_session)
    ? [step("When the next command cannot record the PM: report it and ask nothing again."), cont(tool(DESTINATION, { "--session": c.sid }, ...pickOf(input)))] : [];
  const body = [...also, step("The user approves the next command in the permission dialog."), run(sentinel(CONVENTIONAL, `${target} ${input.reason}`))];
  return s.kind === "plan" ? toGate(c, s, undefined, body) : c.done(body, "Go on as the calling skill does for a conventional audit.");
}

function askGate(c, s, hint) {
  const found = [...hint.matchAll(/(?:the assigned PM (\S+) (\S+) )?\(rerun next-step --gate --audit-route ([^\s)]+)\)/g)].filter((m) => ROUTE.test(m[3]));
  c.save({ ...s, gate: true, routes: found.map((m) => m[3]) });
  const options = found.length > 0 ? [...found.map((m) => [m[1], m[2], m[3]].filter(Boolean).join(" ")), "Stop"] : ["Yes: the conventional audit", "Stop"];
  return c.ask(NO_ANSWER, "gate-choice", { question: found.length > 0 ? "Which PM is contacted for this audit?" : "Is this one audit the conventional supervisor audit?", options },
    [...quoted(hint, "GATE"), found.length > 0 && step("On the same screen ask a second, separate question: whether this one audit is the conventional audit (no: the PM reviews it | yes).")],
    "Never fall back on your own. Pass the number of the PM; conventional when the user says yes, with the chosen PM in the input; or stop.");
}

const pointer = (re, text) => (re.exec(text) || [])[1];
const unquote = (v) => String(v || "").replace(/^"(.*)"$/, "$1");

const points = {
  start: {
    results: ["pre-pr", "plan", "user-verified"], input: "json?", inputNote: "JSON {audit_run, step} of the gate hint for plan, {pr} for user-verified",
    run(c) {
      const v = c.input;
      if (c.result === "pre-pr") {
        const state = parseKv(c.ok("bin/workflow/pr-state")).PR_STATE;
        need(state, "bin/workflow/pr-state printed no PR_STATE");
        if (state === "OPEN") return c.done([], "The PR is open, so the contact already happened.");
        return contact(c, { kind: "pre-pr" });
      }
      if (c.result === "plan") {
        need(isObject(v) && RUN_ID.test(v.audit_run || ""), "plan needs --input JSON {audit_run} from the gate hint");
        need(v.step === undefined || PLAN_STEPS.includes(v.step), `step must be one of ${PLAN_STEPS.join(", ")}`);
        return contact(c, { kind: "plan", run: v.audit_run, step: v.step });
      }
      need(isObject(v) && /^[1-9]\d*$/.test(String(v.pr)), "user-verified needs --input JSON {pr}");
      return contact(c, { kind: "user-verified", pr: Number(v.pr) });
    },
  },
  choose: {
    results: /^(?:[1-9]\d{0,3}|retry|once|stop)$/, resultNote: "number of the candidate|retry|once|stop",
    run(c) {
      const s = c.load();
      need(Array.isArray(s.cands), "no PM question is open");
      if (c.result === "stop") stop("the user stopped the PM contact");
      if (c.result === "retry") return contact(c, s);
      if (c.result === "once") {
        need(s.once, "once is offered only after a choice could not be recorded");
        return contact(c, s, [...s.args.filter((a) => a !== "--once"), "--once"]);
      }
      const pick = s.cands[Number(c.result) - 1];
      need(pick, `there is no candidate ${c.result}`);
      return contact(c, s, pick);
    },
  },
  gate: {
    input: "text", inputNote: "the output of next-step --gate",
    run(c) {
      const s = c.load();
      need(s.kind === "plan" && s.gate, "no gate run of a plan audit is open");
      const kv = parseKv(c.input);
      need(kv.GATE_ACTION, "the gate printed no GATE_ACTION");
      const reason = unquote(kv.REASON);
      const hint = unquote(kv.GATE_HINT);
      const named = pointer(/^(clarify_intent|outline|detail):/, reason);
      const now = { ...s, step: named || s.step };
      if (/pm-route:ask/.test(reason)) return askGate(c, now, hint);
      const opened = pointer(/\bplan-review:([A-Za-z0-9._#-]*[A-Za-z0-9_#-])/, hint) || pointer(/\bSend run (\S+) to that PM\b/, hint);
      if (opened) return contact(c, { ...now, run: opened });
      return c.done(quoted(c.input, "GATE"), "Follow the GATE_ACTION and GATE_HINT shown here as the calling skill says.");
    },
  },
  "gate-choice": {
    results: /^(?:[1-9]\d{0,3}|conventional|stop)$/, resultNote: "number of the PM|conventional|stop",
    input: "json?", inputNote: "JSON {reason, pm | pm_session}, conventional only",
    run(c) {
      const s = c.load();
      need(Array.isArray(s.routes), "no question of the gate is open");
      if (c.result === "stop") stop("the user stopped the plan audit; waiting and running next-step --gate later is also possible");
      if (c.result === "conventional") return conventional(c, s, c.input);
      const route = s.routes[Number(c.result) - 1];
      need(route, `there is no PM ${c.result} to choose`);
      return toGate(c, s, route);
    },
  },
};

module.exports = { NAME, NO_ANSWER, points, contact, repick, pickOf, conventional, toGate, gateCommand };
