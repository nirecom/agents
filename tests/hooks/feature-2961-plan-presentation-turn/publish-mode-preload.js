"use strict";
// NODE_OPTIONS --require preload of the #2961 drivers. CC_PUBLISH_MODE picks what hooks/lib/plan-link.js
// sees from ./plan-sync (no git, no network): published (default) | not-published | plan-sync-off.
const Module = require("module");
const path = require("path");

const REMOTE = "https://example.invalid/test-owner/test-repo.git";
const BLOB = "https://example.invalid/test-owner/test-repo/blob/main/";
const MODE = process.env.CC_PUBLISH_MODE || "published";

const stub = {
  resolveRemoteUrl: () => ({ value: MODE === "plan-sync-off" ? "" : REMOTE, loadFailed: false }),
  checkProvisioned: () => ({ ok: true, pushUrl: REMOTE }),
  readProjectHostState: () => "match",
  resolveRemoteTarget: () => ({ type: "github" }),
  publishedBlobUrl: (_dir, abs) => (MODE === "not-published" ? null : BLOB + path.basename(String(abs))),
};

const orig = Module._load;
Module._load = function (request, parent, ...rest) {
  const fromPlanLink = parent && /[\\/]plan-link\.js$/.test(String(parent.filename || ""));
  if (fromPlanLink && /(^|[\\/])plan-sync(\.js)?$/.test(String(request))) return stub;
  return orig.call(this, request, parent, ...rest);
};
