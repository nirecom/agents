"use strict";
// Slots of the cron jobs (#3383): which times a PC starts at, and which targets are still owed for a slot.
// A slot is the planned local time as a UTC ISO text. Times keep their written order: the first one is the slot
// of every once-a-day or weekly target, every time is a slot of an `every-slot` target.
// Only registeredTimes reads files; nothing here writes or talks to the network.

const fs = require("node:fs");
const files = require("./files");
const { isDue } = require("../qcd-kpi/cadence");

const TIME_RE = /^[ \t]*([01]?[0-9]|2[0-3]):([0-5][0-9])[ \t]*$/;
const MAX_TIMES = 2;
const MAX_ATTEMPTS = 2;
const EVERY_SLOT = "every-slot";
const GATE_OF_JOB = { "qcd-kpi": "RUN_QCD_KPI", "qcd-kpi-backfill": "RUN_QCD_KPI", "audit-test-debt": "RUN_AUDIT_TEST_DEBT" };
const KPI_JOB = "qcd-kpi";

const defaultTimes = () => [{ h: 3, m: 0 }, { h: 15, m: 0 }];

// parseSchedule(text) -> {times: [{h, m}], error}: "H:MM" or "H:MM; H:MM"; anything else is the default with an error.
function parseSchedule(text) {
  if (text === undefined || text === null || String(text).trim() === "") return { times: defaultTimes(), error: null };
  const bad = (why) => ({ times: defaultTimes(), error: `CRON_JOBS_SCHEDULE ${JSON.stringify(String(text))} ${why}; using 3:00; 15:00` });
  const parts = String(text).split(";");
  if (parts.length > MAX_TIMES) return bad(`names more than ${MAX_TIMES} times`);
  const times = [];
  for (const part of parts) {
    const m = TIME_RE.exec(part);
    if (m === null) return bad(`is not one or two H:MM times separated by ";"`);
    const t = { h: Number(m[1]), m: Number(m[2]) };
    if (!times.some((x) => x.h === t.h && x.m === t.m)) times.push(t);
  }
  return { times, error: null };
}

// registeredTimes() -> the times the timer on this PC was registered with, else the times of the current setting.
function registeredTimes() {
  const marker = files.readMarker();
  if (marker && Array.isArray(marker.times) && marker.times.length > 0) {
    const r = parseSchedule(marker.times.join(";"));
    if (r.error === null) return r.times;
  }
  // --- BEGIN temporary: nightly-jobs → cron-jobs migration added 2026-12-31 ---
  // deletion-condition: every PC is confirmed to keep only the cron-jobs timer (removed by a separate issue)
  if (!marker && fs.existsSync(files.legacyMarkerPath())) return [{ h: 3, m: 0 }];
  // --- END temporary: nightly-jobs → cron-jobs migration ---
  return parseSchedule(files.configValue("CRON_JOBS_SCHEDULE")).times;
}

// slotsAround(now, times) -> every slot from the day before now to two days after, as ms, ascending.
function slotsAround(now, times) {
  const d = new Date(now);
  const out = [];
  for (let day = -1; day <= 2; day++) {
    for (const t of times) out.push(new Date(d.getFullYear(), d.getMonth(), d.getDate() + day, t.h, t.m).getTime());
  }
  return out.sort((a, b) => a - b);
}

const slotTimes = (times, cadence) => (cadence === EVERY_SLOT ? times : times.slice(0, 1));

// latestSlot({now, times, cadence}) -> the newest slot of that cadence at or before now.
function latestSlot({ now, times, cadence }) {
  const at = new Date(now).getTime();
  return new Date(slotsAround(now, slotTimes(times, cadence)).filter((s) => s <= at).pop()).toISOString();
}

// nextSlot({now, times}) -> the first slot after now.
function nextSlot({ now, times }) {
  const at = new Date(now).getTime();
  return new Date(slotsAround(now, times).find((s) => s > at)).toISOString();
}

const validTime = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));

function sameSlot(a, b, cadence) {
  if (!validTime(a) || !validTime(b)) return false;
  const [x, y] = [new Date(a), new Date(b)];
  return cadence === EVERY_SLOT ? x.getTime() === y.getTime() : x.toDateString() === y.toDateString();
}

// slotAt(ms, ctx) -> the slot a row without a recorded slot belongs to: the newest one when it was started.
const slotAt = (ms, ctx) => (Number.isFinite(ms) ? latestSlot({ now: ms, times: ctx.times(), cadence: ctx.cadence }) : null);

// ledgerRuns(target, ledger, ctx) -> [{slot, attempt, value, status, measuredAt}] of the KPI's rows, in ledger order.
function ledgerRuns(target, ledger, ctx) {
  if (target.job !== KPI_JOB) return [];
  return ledger.filter((r) => r && r.kpi_id === target.id).map((r) => ({
    slot: validTime(r.schedule_slot) ? r.schedule_slot : slotAt(Date.parse(r.measured_at), ctx),
    attempt: Number.isInteger(r.attempt) ? r.attempt : 1,
    value: r.value,
    status: r.status,
    measuredAt: r.measured_at,
  }));
}

// logRuns(target, log, ctx) -> [{slot, attempt, ended}] of the job's rows that name the target.
// A row without `event` is an end row written before slots were recorded; it stands for the job, not for one KPI.
function logRuns(target, log, ctx) {
  const out = [];
  for (const r of log) {
    if (!r || r.name !== target.job || (r.event !== undefined && r.event !== "start" && r.event !== "end")) continue;
    const ended = r.event !== "start";
    if (Array.isArray(r.targets)) {
      for (const t of r.targets) {
        if (t && t.id === target.id) out.push({ slot: t.slot, attempt: Number.isInteger(t.attempt) ? t.attempt : 1, ended });
      }
    } else if (target.id === target.job) {
      out.push({ slot: slotAt(Date.parse(r.ts) - (Number(r.duration_ms) || 0), ctx), attempt: 1, ended });
    }
  }
  return out;
}

function runsOf({ target, cadence, ledger, log, times }) {
  let known = times;
  const ctx = { cadence, times: () => (known = known || registeredTimes()) };
  return { rows: ledgerRuns(target, ledger || [], ctx), jobs: logRuns(target, log || [], ctx) };
}

function judge(target, slot, cadence, { rows, jobs }) {
  const here = (r) => sameSlot(r.slot, slot, cadence);
  const mine = rows.filter(here);
  const started = jobs.filter(here);
  const attempts = Math.max(0, ...mine.map((r) => r.attempt), ...started.map((r) => r.attempt));
  let done;
  if (target.job !== KPI_JOB) done = started.some((r) => r.ended);
  else if (cadence === EVERY_SLOT) done = mine.some((r) => r.value !== null && r.value !== undefined);
  else done = mine.length > 0;
  return { settled: done, attempts };
}

// settled({target, slot, cadence, ledger, log, times}) -> {settled, attempts}. A KPI is settled by its ledger row (an
// `every-slot` one only by a value), any other job by its end row, failed or not. times defaults to registeredTimes().
function settled({ target, slot, cadence, ledger, log, times }) {
  return judge(target, slot, cadence, runsOf({ target, cadence, ledger, log, times }));
}

// owedAttempt(target, slot, runs, now) -> the attempt number to run now, or null when nothing is owed for the slot.
// An unmeasured row does not start a new week, so a weekly KPI that got no value is owed again the next day.
function owedAttempt(target, slot, runs, now) {
  const { settled: done, attempts } = judge(target, slot, target.cadence, runs);
  if (done || attempts >= MAX_ATTEMPTS) return null;
  if (target.cadence === "weekly") {
    const last = runs.rows.filter((r) => r.status === "measured" || r.status === "empty").pop();
    if (!isDue("weekly", last ? last.measuredAt : null, new Date(now))) return null;
  }
  return attempts + 1;
}

// slotsOf(target, {now, times, carried}) -> the slots to look at, oldest first: the newest one, and the carried ones
// that are slots of this cadence.
function slotsOf(target, { now, times, carried }) {
  const newest = latestSlot({ now, times, cadence: target.cadence });
  const own = carried.filter(validTime).map((s) => new Date(s).toISOString())
    .filter((s) => s < newest && latestSlot({ now: s, times, cadence: target.cadence }) === s);
  return [...new Set([...own, newest])].sort();
}

// plan({now, times, ledger, log, gates, carried, targets}) -> [{job, targets: [{id, slot, attempt}]}] in run order.
// One element is one job run, so it never names an id twice; the runs holding an `every-slot` target come first.
// A target's gate is the one its `key` names (jobs.json owns it), else the one of GATE_OF_JOB; without a gate it never runs.
function plan({ now, times, ledger, log, gates, carried, targets }) {
  const owed = [];
  for (const target of targets) {
    const gate = gates[target.key || GATE_OF_JOB[target.job]];
    if (!gate || !gate.on) continue;
    const runs = runsOf({ target, cadence: target.cadence, ledger, log, times });
    for (const slot of slotsOf(target, { now, times, carried: carried || [] })) {
      const attempt = owedAttempt(target, slot, runs, now);
      if (attempt === null) continue;
      owed.push({ target, slot, attempt });
      if (target.cadence === "weekly") break;
    }
  }
  const first = (o) => (o.target.cadence === EVERY_SLOT ? 0 : 1);
  owed.sort((a, b) => Date.parse(a.slot) - Date.parse(b.slot) || first(a) - first(b));
  const groups = [];
  for (const { target, slot, attempt } of owed) {
    let group = groups.filter((g) => g.job === target.job).pop();
    if (!group || group.targets.some((t) => t.id === target.id)) {
      group = { job: target.job, every: false, targets: [] };
      groups.push(group);
    }
    group.every = group.every || target.cadence === EVERY_SLOT;
    group.targets.push({ id: target.id, slot, attempt });
  }
  groups.sort((a, b) => Number(b.every) - Number(a.every));
  return groups.map(({ job, targets: named }) => ({ job, targets: named }));
}

module.exports = { parseSchedule, latestSlot, nextSlot, registeredTimes, settled, plan };
