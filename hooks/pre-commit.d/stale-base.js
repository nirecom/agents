"use strict";
// Advice for a gate that judges against the main checkout (#3085): a violation there can come from
// this branch being behind origin's default branch. It never changes a verdict.

const { originDefaultRef } = require("../lib/origin-default-ref");
const { git } = require("./lib/support");

const REMOTE_PREFIX = "refs/remotes/";

// staleBaseAdvice({ repoTop, env }) -> one line, or null when the branch is not provably behind.
function staleBaseAdvice({ repoTop, env }) {
  const runGit = (args) => git(repoTop, args, { env });
  const ref = originDefaultRef(runGit);
  if (!ref || !ref.startsWith(REMOTE_PREFIX)) return null;
  const r = runGit(["merge-base", "--is-ancestor", ref, "HEAD"]);
  if (r.error || r.status !== 1) return null;
  const name = ref.slice(REMOTE_PREFIX.length);
  return `Note: this branch is behind ${name}; this gate also reads the main checkout, so merge ${name} first and check again.`;
}

module.exports = { staleBaseAdvice };
