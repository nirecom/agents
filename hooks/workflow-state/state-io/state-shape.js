"use strict";
// isSessionStateShape(v) -> true when v looks like a session state: a non-array object with a string
// session_id, plus an events array or a non-array steps object (#3205).
// Apply it to the raw parse, before normalizeStateVersion: normalizing gives a v1-looking record an epoch created_at.

function isSessionStateShape(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  if (typeof v.session_id !== "string") return false;
  if (Array.isArray(v.events)) return true;
  return v.steps !== null && typeof v.steps === "object" && !Array.isArray(v.steps);
}

module.exports = { isSessionStateShape };
