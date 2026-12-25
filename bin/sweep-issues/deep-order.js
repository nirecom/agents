"use strict";
// Which issues the semantic sweep verifies next (#2708). Pure functions: no I/O, no clock, no ids.
// The oldest deep verification goes first. An issue that missed it twice in a row ("retry") only gets
// a limited share of the places, and each retry issue is taken once per round.

const RETRY_AFTER = 2;
const RETRY_SHARE = 5;
const SHARED_OLDEST = "";

const utcDay = (time) => new Date(time).toISOString().slice(0, 10);

function orderDay(issue, storeCreatedAt) {
  if (issue.lastDeepAt) return utcDay(issue.lastDeepAt);
  return Date.parse(issue.createdAt) < Date.parse(storeCreatedAt) ? SHARED_OLDEST : utcDay(issue.createdAt);
}

function inOrder(issues, storeCreatedAt) {
  return issues
    .map((issue) => ({ number: issue.number, suspicious: Boolean(issue.suspicious), day: orderDay(issue, storeCreatedAt) }))
    .sort((a, b) => {
      if (a.day !== b.day) return a.day < b.day ? -1 : 1;
      if (a.suspicious !== b.suspicious) return a.suspicious ? -1 : 1;
      return a.number - b.number;
    })
    .map((entry) => entry.number);
}

// Goes on while a target can still be selected; one that is excluded, busy, closed or verified does
// not hold the round open.
function currentRound(round, retryNumbers, newRoundId) {
  if (round && retryNumbers.some((n) => round.targets.includes(n) && !round.done.includes(n))) return round;
  if (retryNumbers.length === 0) return null;
  return { id: newRoundId, started_at: null, targets: retryNumbers, done: [] };
}

function selectDeep({ issues, round, count, newRoundId, storeCreatedAt }) {
  if (!Number.isInteger(count) || count < 2) throw new Error(`selectDeep: count must be an integer of 2 or more: ${count}`);
  const eligible = issues.filter((issue) => !issue.excluded && !issue.busy && !issue.closed);
  const isRetry = (issue) => issue.missedCount >= RETRY_AFTER;
  const retryNumbers = inOrder(eligible.filter(isRetry), storeCreatedAt);
  const normalNumbers = inOrder(eligible.filter((issue) => !isRetry(issue)), storeCreatedAt);

  const retryPlaces = Math.max(1, Math.floor(count / RETRY_SHARE));
  const now = currentRound(round, retryNumbers, newRoundId);
  const retry = retryNumbers.filter((n) => now.targets.includes(n) && !now.done.includes(n)).slice(0, retryPlaces);
  const normal = normalNumbers.slice(0, count - retry.length);
  return {
    selected: [...normal.map((number) => ({ number, slot: "normal" })), ...retry.map((number) => ({ number, slot: "retry" }))],
    round: now,
    quota: { normal: count - retryPlaces, retry: retryPlaces },
  };
}

function settleRound(round, number) {
  if (!round || !round.targets.includes(number) || round.done.includes(number)) return round;
  return { ...round, done: [...round.done, number] };
}

module.exports = { selectDeep, settleRound };
