"use strict";
// hooks/lib/jev/two-stage/detail-form.js — the detail form derived from the recorded detail-skip
// conditions (#3077 S13): skip when every key is true, light when only the open-decision key is
// false, full otherwise (missing or non-boolean values count as not true).

const { CONDITION_SCHEMAS } = require("../../../workflow-state/skip-signal-resolver/condition-schemas");

function detailForm(conditions) {
  const c = conditions && typeof conditions === "object" ? conditions : {};
  const [single, noOpen] = CONDITION_SCHEMAS.detail.map((k) => c[k]);
  if (single === true && noOpen === true) return "skip";
  if (single === true && noOpen === false) return "light";
  return "full";
}

module.exports = { detailForm };
