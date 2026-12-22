"use strict";

const path = require("path");
const { repoState, digest } = require(path.join(__dirname, "diff"));
const { traceDeps } = require(path.join(__dirname, "trace-deps"));

const PER_PATH_MS = 30000;
const clean = (s) => String(s).replace(/[\t\r\n]+/g, " ");

function judge(repo, state, testRel) {
  if (!state.ok) return { scope: "undeterminable", digest: "error", reason: "git could not list the diff against the base" };
  let t;
  try {
    t = traceDeps(repo, state, testRel, Date.now() + PER_PATH_MS);
  } catch (e) {
    t = { deps: new Set(), errors: [`analyzer error: ${e.message}`] };
  }
  const hit = [...t.deps].sort().find((d) => state.diffSet.has(d));
  const unsure = t.errors.length > 0;
  const dig = digest(repo, unsure ? [...state.diffSet] : [...t.deps]);
  if (hit) return { scope: "inside", digest: dig, reason: `dependency in the diff: ${hit}` };
  if (unsure) return { scope: "undeterminable", digest: dig, reason: t.errors[0] };
  return { scope: "outside", digest: dig, reason: `${t.deps.size} dependency files, none in the diff` };
}

function scopeRows(repo, base, paths) {
  const state = repoState(repo, base);
  return paths.map((p) => {
    const rel = p.replace(/\\/g, "/").replace(/^\.\//, "");
    const r = judge(repo, state, rel);
    return { path: p, scope: r.scope, digest: r.digest, reason: clean(r.reason) };
  });
}

module.exports = { scopeRows };
