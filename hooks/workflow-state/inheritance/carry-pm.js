"use strict";
// The PM-related records that travel to the session-downstream on inheritance (#2942, #3171):
// pm_notifications (by id), pm_owner_records and peer_msg_requests (by key). On the same id or key the
// session-downstream's own entry wins, so each is kept once; a key neither side has is not added.

const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const copy = (v) => JSON.parse(JSON.stringify(v));

function mergeByKey(clone, down, key) {
  const merged = Object.assign({}, isPlainObject(clone[key]) ? clone[key] : {}, isPlainObject(down[key]) ? down[key] : {});
  if (Object.keys(merged).length > 0) clone[key] = copy(merged);
}

// carryPmNotifications(clone, downstream) — mutates clone (the copy of the session-upstream state).
function carryPmNotifications(clone, downstream) {
  const down = downstream || {};
  const notes = new Map();
  for (const list of [clone.pm_notifications, down.pm_notifications]) {
    for (const n of Array.isArray(list) ? list : []) if (n && typeof n.id === "string") notes.set(n.id, n);
  }
  if (notes.size > 0) clone.pm_notifications = copy([...notes.values()]);
  mergeByKey(clone, down, "pm_owner_records");
  mergeByKey(clone, down, "peer_msg_requests");
}

module.exports = { carryPmNotifications };
