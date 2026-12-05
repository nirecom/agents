"use strict";

const { expandStaticShellTokens } = require("../../lib/bash-write-targets/helpers");
const { expandForDetection } = require("../../lib/bash-write-targets/detection-expand");
const {
  PROTECTED_MARKER_BASENAME_RE,
  hitsProtectedMarkerBasename,
  hitsTokenBasename,
} = require("../../lib/protected-basenames");

// Session markers and OFF-clearance tokens are symmetric members of one
// protected-basename class (CPR-ORTH); both are consulted together everywhere a
// write is being detected, so the pairing is written once here. `opts` carries
// `{ sessionCtx }` out of the hook's stdin (#2108) — a basename only confers
// clearance when its stem is an effective session id, and only stdin knows it.
function hitsAnyProtectedBasename(basename, opts) {
  return hitsProtectedMarkerBasename(basename, opts) || hitsTokenBasename(basename, opts);
}
const { isContainedUnder, normalizeTarget, isUnplaceableTarget } = require("./target-normalize");
const { realResolve } = require("./realpath-resolve");

// Every state root, realpath'd (#2511: a legacy-routed session still writes under
// the legacy root). The two directions fail closed differently:
// - allow (areAllBashTargetsUnderWorkflowDir): any resolution fault yields [], so nothing is allowed;
// - detection (targetsHitOtherSessionWorkflowState): a rejected (relative) WORKFLOW_STATE_DIR
//   still leaves the default roots guarded — [] there would wave every write through.
// Same fallback as placement-guard.js#stateRoots and bash-target-context/classify.js (CPR-ORTH).
function listRoots(opts) {
  const { listStateRoots } = require("../../workflow-state");
  return listStateRoots(opts).filter(Boolean).map((r) => realResolve(r));
}

function resolvedStateRoots() {
  try { return listRoots(); } catch (_) { return []; }
}

function guardedStateRoots() {
  try { return listRoots(); } catch (_) { /* fall through to the default roots */ }
  try { return listRoots({ envFallback: false }); } catch (_) { return []; }
}

// The workflow-dir allow fast-path approves every write beneath the workflow dir,
// including the session-marker files that gate clearance (session-markers.js
// authorizes purely on a marker's existence) — without this exclusion a bare
// `echo x > <sid>.workflow-off` would forge full clearance state.
//
// Defence in depth only: enforce-worktree.js is a worktree-LOCATION guard, so a
// linked worktree on a feature branch still allows. Marker integrity is enforced
// primarily by hooks/block-clearance-token-write.js; both read the same SSOT,
// hooks/lib/protected-basenames.js, so the two can never diverge (CPR-SSOT).

function areAllBashTargetsUnderWorkflowDir(targets, opts) {
  if (!targets || targets.length === 0) return false;
  const sessionCtx = opts && opts.sessionCtx;
  try {
    const nodePath = require("path");
    const normRoots = resolvedStateRoots();
    if (normRoots.length === 0) return false;
    // Containment is decided by isContainedUnder(), which folds case only on a
    // filesystem proven case-insensitive by probe — pre-folding both sides
    // here made `<wf>/State` look contained in `<wf>/state` on a
    // case-sensitive volume, an allow for a path outside the workflow dir.
    const isUnder = (rawT) => {
      const t = normalizeTarget(rawT);
      if (t.malformed === true || isUnplaceableTarget(t)) return false; // fail-closed
      const raw = String(t.path).replace(/^["']|["']$/g, "");
      let resolved = raw;
      if (raw.includes("$") || raw.includes("~")) {
        const expanded = expandStaticShellTokens(raw, { fromQuotedContext: "unquoted" });
        if (expanded === null) return false;            // fail-closed: unresolvable $VAR
        resolved = expanded;
      }
      if (/(?:^|[/\\])\.\.(?:[/\\]|$)/.test(resolved)) return false; // no traversal
      const n = realResolve(resolved);
      // Both the lexical basename and the realpath'd one are tested: a two-step
      // symlink indirection (`ln -s <wf>/<sid>.workflow-off lnk`) never matches
      // the marker rule on its own path, so only the realpath'd form fails it
      // closed. `resolved` still carries the raw glob metachars and trailing
      // whitespace-dots (the real shell resolves those at execution time), so
      // both forms are normalized before testing — same treatment as
      // hooks/block-clearance-token-write.js (CPR-ORTH). The OFF-clearance token
      // shares this directory and grants the same clearance, so it is excluded
      // on identical grounds; the sanctioned mint route writes it from a
      // subprocess no PreToolUse hook sees, so nothing legitimate loses its allow.
      if (hitsAnyProtectedBasename(nodePath.basename(resolved), { sessionCtx })) return false;
      if (hitsAnyProtectedBasename(nodePath.basename(n), { sessionCtx })) return false;
      // Directory itself is NOT allowed (unlike the plans-dir variant): that keeps
      // `rm -rf <workflowDir>` blocked. Only strict descendants of some root pass.
      return normRoots.some((r) => isContainedUnder(n, r, { allowEqual: false }));
    };
    return targets.every(isUnder);
  } catch (_) {
    return false; // fail-closed
  }
}

// areAllBashTargetsUnderWorkflowDir() is the only function that consults
// PROTECTED_MARKER_BASENAME_RE, but several independent allow fast-paths
// approve a Bash write purely on "target resolves outside session scope" —
// trivially true for the default workflow-dir location — without ever
// calling it, so a marker write can slip through untouched. Rather than
// scatter a marker check into each allow path, this predicate is a single,
// location-independent early gate: true iff any extracted target's basename
// (raw, shell-token-expanded, or realpath'd) hits a protected marker
// basename, regardless of where it resolves. Callers must skip ALL allow
// paths (not just the workflow-dir one) when this returns true.
function bashTargetsHitProtectedMarker(targets, opts) {
  if (!targets || targets.length === 0) return false;
  const nodePath = require("path");
  const sessionCtx = opts && opts.sessionCtx;
  return targets.some((rawT) => {
    const t = normalizeTarget(rawT);
    // This predicate runs in the DETECTION direction — `true` means "skip
    // every allow fast-path" — so a target the normalizer couldn't make sense
    // of must NOT be waved through. Its sibling above (the permission
    // direction) answers `false` on malformed for the same "cannot vouch"
    // reason, just inverted: `false` there, `true` here.
    if (t.malformed === true) return true;
    const raw = String(t.path).replace(/^["']|["']$/g, "");
    if (hitsAnyProtectedBasename(nodePath.basename(raw), { sessionCtx })) return true;
    let resolved = raw;
    if (raw.includes("$") || raw.includes("~")) {
      // #2417: a known alias we cannot place fails closed; a resolved one is judged exactly.
      const d = expandForDetection(raw);
      if (d.aliasUnresolved) return true;
      if (!d.dynamicTail) resolved = d.path;
    }
    if (hitsAnyProtectedBasename(nodePath.basename(resolved), { sessionCtx })) return true;
    try {
      // No case-folding here: this is a DETECTION test and the marker regex
      // already carries the `i` flag, so folding would add nothing.
      const n = realResolve(resolved);
      if (hitsAnyProtectedBasename(nodePath.basename(n), { sessionCtx })) return true;
    } catch (_) { /* unresolvable — lexical checks above already covered */ }
    return false;
  });
}

// #1324: the workflow dir sits outside every session repo, so the outside-scope
// allow paths wave through writes to ANOTHER session's `<sid>.*` state. True when
// any target under the workflow dir has a session-id-shaped (UUID) first-component
// stem other than this session's id; a missing session id cannot vouch for any
// such stem (fail-closed). Non-UUID stems are shared state, left to other gates.
const SESSION_STEM_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function targetsHitOtherSessionWorkflowState(targets, sessionCtx) {
  if (!Array.isArray(targets) || targets.length === 0) return false;
  const nodePath = require("path");
  const normRoots = guardedStateRoots();
  if (normRoots.length === 0) return false;
  const ownSid = sessionCtx && typeof sessionCtx.sessionId === "string" ? sessionCtx.sessionId.toLowerCase() : "";
  return targets.some((rawT) => {
    const t = normalizeTarget(rawT);
    if (t.malformed === true) return false; // cannot place it; other gates own malformed targets
    let resolved = String(t.path).replace(/^["']|["']$/g, "");
    if (resolved.includes("$") || resolved.includes("~")) {
      const d = expandForDetection(resolved);
      if (d.aliasUnresolved) return true;
      if (d.dynamicTail) return false;
      resolved = d.path;
    }
    let n;
    try { n = realResolve(resolved); } catch (_) { return false; }
    const normWf = normRoots.find((r) => isContainedUnder(n, r, { allowEqual: false }));
    if (normWf === undefined) return false;
    const first = nodePath.relative(normWf, n).split(/[\\/]/)[0];
    const stem = first.split(".")[0].toLowerCase();
    if (!SESSION_STEM_RE.test(stem)) return false;
    return ownSid === "" || stem !== ownSid;
  });
}

const OTHER_SESSION_STATE_REASON =
  "ENFORCE_WORKTREE: write to another session's workflow state blocked.\n" +
  "Reason: files under the workflow dir whose name stem is a different session id\n" +
  "belong to that session; only the owning session may write them (#1324).";

module.exports = {
  OTHER_SESSION_STATE_REASON,
  PROTECTED_MARKER_BASENAME_RE,
  areAllBashTargetsUnderWorkflowDir,
  bashTargetsHitProtectedMarker,
  targetsHitOtherSessionWorkflowState,
};
