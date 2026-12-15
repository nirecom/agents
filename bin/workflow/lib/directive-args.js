"use strict";
// Argument parsing shared by the #3275 drivers: valued and boolean flags, a session id safe to paste
// into a RUN= line, and a path the drivers double-quote there. Leaf module.

const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// parseFlags(argv, {valued: {"--flag": "name"}, bool: {"--flag": "name"}}) -> opts, or null on an
// unknown flag, a missing value or a repeated flag.
function parseFlags(argv, spec) {
  const valued = spec.valued || {};
  const bool = spec.bool || {};
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (has(bool, a)) {
      opts[bool[a]] = true;
      continue;
    }
    if (!has(valued, a) || i + 1 >= argv.length || has(opts, valued[a])) return null;
    opts[valued[a]] = argv[++i];
  }
  return opts;
}

const isSession = (s) => typeof s === "string" && SESSION_RE.test(s);

// quotablePath(p) -> p with forward slashes, or null when it cannot sit inside a double-quoted argument.
function quotablePath(p) {
  if (typeof p !== "string" || p === "") return null;
  const fwd = p.replace(/\\/g, "/");
  return /["$`!\r\n]/.test(fwd) ? null : fwd;
}

module.exports = { parseFlags, isSession, quotablePath };
