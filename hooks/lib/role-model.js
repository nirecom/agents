// Per-role model resolution: maps a role (a subagent role, or tl3 for the
// `claude -p` a TL3 test launches) to the .env key that selects its model and
// to that role's default. ROLE_TABLE is the single owner of the defaults; value
// resolution is delegated to load-env.js resolveConfigVar (the same rule
// bin/get-config-var uses), and `source` names the layer that won.
// Only ALLOWED_MODEL_ALIASES may reach a prompt; anything else falls back to the
// role default, so a .env value can never inject arbitrary text.

const ROLE_TABLE = Object.freeze({
  reviewer: Object.freeze({ key: "REVIEWER_MODEL", default: "opus" }),
  "producer-high": Object.freeze({ key: "PRODUCER_HIGH_MODEL", default: "opus" }),
  "producer-low": Object.freeze({ key: "PRODUCER_LOW_MODEL", default: "sonnet" }),
  alert: Object.freeze({ key: "ALERT_MODEL", default: "sonnet" }),
  tl3: Object.freeze({ key: "TL3_MODEL", default: "haiku" }),
});

const ALLOWED_MODEL_ALIASES = Object.freeze(["opus", "sonnet", "haiku"]);

function lookupRole(role) {
  if (!Object.prototype.hasOwnProperty.call(ROLE_TABLE, role)) {
    throw new TypeError(`role-model: unknown role "${String(role)}"`);
  }
  return ROLE_TABLE[role];
}

function resolveRoleModel(role) {
  const entry = lookupRole(role);
  let raw;
  let source;
  try {
    ({ value: raw, source } = require("./load-env").resolveConfigVar(entry.key, entry.default));
  } catch (_) {
    raw = entry.default;
    source = "default";
  }
  const normalized = String(raw).trim().toLowerCase();
  if (ALLOWED_MODEL_ALIASES.includes(normalized)) {
    return { model: normalized, key: entry.key, invalid: false, source };
  }
  return { model: entry.default, key: entry.key, invalid: true, source: "default" };
}

// Anything but "low" routes to producer-high (undecidable fails high).
function modelForLevel(level) {
  return resolveRoleModel(level === "low" ? "producer-low" : "producer-high").model;
}

function formatAgentModelLine(role) {
  return `Subagent model: pass model: "${resolveRoleModel(role).model}" to the Agent tool.`;
}

module.exports = {
  ROLE_TABLE,
  ALLOWED_MODEL_ALIASES,
  resolveRoleModel,
  modelForLevel,
  formatAgentModelLine,
};
