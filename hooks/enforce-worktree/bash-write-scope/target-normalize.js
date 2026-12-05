"use strict";

// Two different concerns used to share this file (CPR-SC). Path containment
// across filesystems of unknown case-sensitivity now lives in
// hooks/lib/path-containment.js — hooks/block-clearance-token-write/ asks the
// same question about the same directory and had grown a second, weaker
// (lexical, win32-only) answer (CPR-SSOT). Re-exported here so existing
// requirers keep working. normalizeTarget() stays: it's about the
// WRITE-TARGET OBJECT SHAPE, not paths.
const {
  isCaseInsensitiveFsAt,
  isContainedUnder,
  _flipCase,
  _probeCaseInsensitive,
} = require("../../lib/path-containment");
const { classifyPathNotation, isDeviceSink } = require("../../lib/path-normalize");

// The write-target contract is a typed {resolveVia, path} object. A caller
// passing a bare string must not silently fail-open to "outside scope" — it's
// normalized to {resolveVia:"ancestor", path: str} so it's still resolved and
// scope-checked. An object with a missing/non-string `path` used to coerce to
// String(undefined)="undefined", producing a surprising allow; instead it's
// marked malformed:true so scope predicates treat it as in-session /
// parse-failure — the safe direction — never a clean "outside scope" allow.
function normalizeTarget(t) {
  if (typeof t === "string") return { resolveVia: "ancestor", path: t };
  if (!t || typeof t !== "object" || typeof t.path !== "string") {
    return { malformed: true, resolveVia: "ancestor", path: "" };
  }
  return t;
}

// placeBashTarget(t) -> t with its path notation settled (#1840), for resolveVia "ancestor" only:
// a drive-letter spelling is rewritten to the native path, and a spelling the hook cannot place
// (an MSYS mount such as /tmp/x on win32) gets `unnormalizable: true` so handle-bash-write stops
// every allow. A device sink (/dev/null ...) is not flagged. `malformed` is never set here: the
// protected-marker check reads malformed as a marker hit.
function placeBashTarget(t) {
  if (!t || t.resolveVia !== "ancestor" || typeof t.path !== "string") return t;
  const bare = t.path.replace(/^["']|["']$/g, "");
  if (bare === "" || isDeviceSink(bare)) return t;
  const r = classifyPathNotation(bare);
  if (r.kind === "normalized") return { ...t, path: r.path };
  if (r.kind === "unnormalizable") return { ...t, unnormalizable: true };
  return t;
}

// isUnplaceableTarget(t) -> true for a target placeBashTarget flagged as a spelling the hook cannot
// place. Every allow-direction predicate answers "cannot vouch" (false) on it, independent of the
// handle-bash-write gate, so no predicate reached another way can allow it (#1840).
function isUnplaceableTarget(t) {
  return !!t && typeof t === "object" && t.unnormalizable === true;
}

module.exports = {
  isCaseInsensitiveFsAt,
  isContainedUnder,
  isUnplaceableTarget,
  normalizeTarget,
  placeBashTarget,
  _flipCase,
  _probeCaseInsensitive,
};
