"use strict";
// Reads the QCD-KPI block's omitted line (#3331) for the tests that check it (No case markers):
//   omitted: <id> <WARN|HARD> owner=<PM id> at=<measured_at>, …
// Assumed, as the plan gives no form for it: a line that cannot name every dropped row ends in `+<N> more`, as the
// `unmeasured:` line does.
const assert = require("node:assert");

const ITEM_RE = /^(\S+) (WARN|HARD) owner=(\S+) at=(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/;
const DETAIL_RE = /^(\S+) (WARN|HARD)(?: .*)? value=.* owner=(\S+) measured=(\S+)/;
const byId = (a, b) => (a.id < b.id ? -1 : Number(a.id > b.id));

// omittedOf(text) -> {items: [{id, kind, owner, at}], more} | null with no omitted line; an item cut midway throws.
function omittedOf(text) {
  const lines = String(text).split("\n").filter((l) => l.startsWith("omitted:"));
  assert.ok(lines.length <= 1, `more than one omitted line: ${lines.join(" | ")}`);
  if (!lines.length) return null;
  const items = lines[0].replace(/^omitted: /, "").split(", ");
  const more = /^\+(\d+) more$/.exec(items[items.length - 1]);
  if (more) items.pop();
  return {
    more: more ? Number(more[1]) : 0,
    items: items.map((x) => {
      const m = ITEM_RE.exec(x);
      assert.ok(m, `not a whole omitted item: ${JSON.stringify(x)}`);
      return { id: m[1], kind: m[2], owner: m[3], at: m[4] };
    }),
  };
}
// detailsOf(text) -> [{id, kind, owner, at}] of the block's detail lines.
const detailsOf = (text) => String(text).split("\n").map((l) => DETAIL_RE.exec(l)).filter(Boolean).map((m) => ({ id: m[1], kind: m[2], owner: m[3], at: m[4] }));

// checkCover(text, want, label) -> {omitted, details}: every wanted row is on a detail line or in the omitted line,
// never both and none only counted, with its kind, owner and full time.
function checkCover(text, want, label) {
  const { items: omitted, more } = omittedOf(text) || { items: [], more: 0 };
  const details = detailsOf(text);
  assert.deepStrictEqual(omitted.concat(details).sort(byId), want.slice().sort(byId), `${label}: a broken row is lost, repeated or misnamed`);
  assert.strictEqual(more, 0, `${label}: every row is named, yet more are counted`);
  return { omitted, details };
}
// checkPartial(text, want, label) -> {omitted, details, more}: for rows whose names alone overrun the cap. Some dropped
// rows are named, each with its own kind, owner and full time, and `+N more` is exactly the rest.
function checkPartial(text, want, label) {
  const o = omittedOf(text);
  assert.ok(o, `${label}: no omitted line: ${String(text).slice(-200)}`);
  const details = detailsOf(text);
  const named = o.items.concat(details).sort(byId);
  const ids = new Set(named.map((x) => x.id));
  assert.ok(o.items.length > 0, `${label}: no dropped row is named`);
  assert.deepStrictEqual(named, want.filter((x) => ids.has(x.id)).sort(byId), `${label}: a row is repeated or misnamed`);
  assert.strictEqual(o.more, want.length - named.length, `${label}: the count of the rows not named`);
  return { omitted: o.items, details, more: o.more };
}

// smallSpec(hard, warn) -> a budget-world.js ledger spec whose rows each have their own owner and time.
function smallSpec(hard, warn) {
  const row = (kind, i, prio) => [`kpi-${kind === "HARD" ? "hard" : "warn"}-${i}`, kind, prio, { owner_pm: `pm-owner${kind.toLowerCase()}${i}`, measured_at: new Date(Date.now() - (prio + 1) * 1001).toISOString() }];
  return Array.from({ length: hard }, (_, i) => row("HARD", i, i)).concat(Array.from({ length: warn }, (_, i) => row("SOFT", i, hard + i)));
}
// wantOf(spec) -> the {id, kind, owner, at} each row of a smallSpec must show.
const wantOf = (spec) => spec.map(([id, kind, , over]) => ({ id, kind: kind === "HARD" ? "HARD" : "WARN", owner: over.owner_pm, at: over.measured_at }));

module.exports = { omittedOf, detailsOf, checkCover, checkPartial, smallSpec, wantOf, byId };
