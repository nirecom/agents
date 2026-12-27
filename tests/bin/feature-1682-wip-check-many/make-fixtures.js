"use strict";
// make-fixtures.js <dir> — writes the board models tests/bin/feature-1682-wip-check-many.sh reads.
// All numbers, ids and session ids are invented.

const fs = require("node:fs");
const path = require("node:path");

const OWN = "own-sid";
const STATUS = { id: "FS_status", name: "Status", options: ["Todo", "In Progress", "Done"] };
const SID = { id: "FT_sid", name: "session-id" };
const STAGE = { id: "FS_stage", name: "Stage", options: ["Todo", "In Progress"] };
const LEGACY = { id: "FT_legacy", name: "fingerprint" };
const board = (fields) => [{ id: "PVT_main", number: 7, fields }];
const FULL = [STATUS, SID, STAGE, LEGACY];

let seq = 0;
const card = (status, holder, more = {}) => ({
  id: `PVTI_${++seq}`, project: "PVT_main",
  selects: status ? { FS_status: status } : {}, texts: holder === undefined ? {} : { FT_sid: holder }, ...more,
});
const foreign = (n) => ({ ...card("In Progress", OWN), project: `PVT_other${n}` });
const wip = (holder, more) => ({ items: [card("In Progress", holder, more)] });
const others = (from, count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [from + i, wip("other-sid")]));

const verdicts = {
  601: wip(OWN),
  602: wip("other-sid"),
  603: { items: [] },
  604: { items: [card("Todo", OWN)] },
  605: wip(undefined),
  606: { items: [card(null, OWN)] },
  608: wip(OWN, { error: true }),
  609: { items: [foreign(0)] },
  610: { items: [...Array.from({ length: 30 }, (_, i) => foreign(i)), card("In Progress", OWN)] },
  611: wip(undefined, { texts: { ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`FT_x${i}`, "x"])), FT_sid: OWN } }),
  612: wip(`${OWN}\r\nsecond line`),
  613: wip("other-sid", { texts: { FT_legacy: OWN, FT_sid: "other-sid" } }),
};

const out = {
  verdicts: { projects: board(FULL), issues: verdicts },
  "no-sid-field": { projects: board([STATUS]), issues: { 601: { items: [card("In Progress")] }, 604: { items: [card("Todo")] } } },
  "no-status-field": { projects: board([SID]), issues: { 601: { items: [card(null, OWN)] } } },
  "no-link": { projects: [], issues: { 601: { items: [] } } },
  stage: { projects: board(FULL), issues: {
    601: wip(OWN, { selects: { FS_status: "In Progress", FS_stage: "Todo" } }),
    602: wip(OWN, { selects: { FS_status: "Todo", FS_stage: "In Progress" } }) } },
  // 1001-1200: all held by another session, except 1031 (free) and 1200 (own).
  many: { projects: board(FULL), issues: { ...others(1001, 200), 1031: { items: [] }, 1200: wip(OWN) } },
};
for (const [name, fx] of Object.entries(out)) fs.writeFileSync(path.join(process.argv[2], `${name}.json`), JSON.stringify(fx));
