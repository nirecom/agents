"use strict";
// What one start of the cron jobs runner still has to run (#3383). schedule.plan answers what is owed at one moment;
// the agenda adds what only this start knows: the slots that came while it was running, and what it already tried.

const ledger = require("../../../hooks/lib/qcd-kpi/ledger");
const { latestSlot, nextSlot, plan } = require("../../../hooks/lib/cron-jobs/schedule");

const slotKey = (job, t) => `${job}/${t.id}@${t.slot}`;

// createAgenda({now, times, targets, gates, readLog}) -> {next(now), giveUp(group)}
//   next: the job to run now as {job, targets: [{id, slot, attempt}]}, or null. The ledger and the log are read each time.
//     A target this start already tried waits until every other one ran, and no attempt is given out twice.
//   giveUp: the job's rows are not in the log, so its attempts cannot be counted; this start does not try it again.
function createAgenda({ now: startedAt, times, targets, gates, readLog }) {
  const slots = [latestSlot({ now: startedAt, times, cadence: "every-slot" })];
  const tried = new Map();
  const dropped = new Set();

  function takeArrived(now) {
    for (;;) {
      const s = nextSlot({ now: new Date(slots[slots.length - 1]), times });
      if (Date.parse(s) > now.getTime()) return;
      slots.push(s);
    }
  }

  function next(now) {
    takeArrived(now);
    const groups = plan({ now, times, targets, gates, ledger: ledger.readRows().rows, log: readLog(), carried: slots });
    const fresh = [];
    const again = [];
    for (const { job, targets: named } of groups) {
      const open = named.filter((t) => !dropped.has(slotKey(job, t)) && !(tried.get(slotKey(job, t)) >= t.attempt));
      const first = open.filter((t) => !tried.has(slotKey(job, t)));
      const retry = open.filter((t) => tried.has(slotKey(job, t)));
      if (first.length) fresh.push({ job, targets: first });
      if (retry.length) again.push({ job, targets: retry });
    }
    const group = fresh[0] || again[0] || null;
    if (group) for (const t of group.targets) tried.set(slotKey(group.job, t), t.attempt);
    return group;
  }

  return { next, giveUp: (group) => group.targets.forEach((t) => dropped.add(slotKey(group.job, t))) };
}

module.exports = { createAgenda };
