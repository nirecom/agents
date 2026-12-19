"use strict";
// The registry of routes that change a PM's role or level (#3056 p3). Every assignment-log and level write in
// hooks/pm-session carries one of these ids, so a new write site cannot appear without a delivery decision:
// tests/hooks/feature-3056-pm-level/route-table.js holds one row per id with the duties it must deliver.

const ROUTES = Object.freeze({
  init: "init",
  inheritFrom: "inherit-from",
  inheritClear: "inherit-clear",
  promotePml2: "promote-pml2",
  promoteLoser: "promote-loser",
  demote: "demote",
  promoteOnPml2: "promote-on-pml2",
  add: "add",
  remove: "remove",
});

const isRoute = (id) => Object.values(ROUTES).includes(id);
// A route whose event no pm-duties slot prints for (hooks/pm-duties-slot/gate.js): its parts 1..n reach the session
// only through the queue, so the drain must not skip them for a slot mark of an earlier event (user decision, row 6).
const UNSLOTTED = Object.freeze([ROUTES.promotePml2]);
const isSlotted = (id) => !UNSLOTTED.includes(id);

module.exports = { ROUTES, isRoute, isSlotted };
