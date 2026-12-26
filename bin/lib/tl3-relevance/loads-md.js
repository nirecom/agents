"use strict";
// The repo files a markdown file mentions by repo-relative path.

const LEADING_VARIABLE = /["']?\$(?:\w+|\{\w+\})["']?\//g;
const SLOT = "<[^<>/\\n]*>";
const MENTION = new RegExp(`(?:${SLOT}|[\\w.*@+/-])+`, "g");
const PATTERN_PART = new RegExp(`${SLOT}|\\*+|[^<*]+|<`, "g");

function patternOf(mention) {
  const body = mention.match(PATTERN_PART).map((p) => {
    if (p.length > 1 && p.startsWith("<")) return "[^/]+";
    if (p.startsWith("*")) return p.length > 1 ? ".*" : "[^/]*";
    return p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  });
  return new RegExp(`^${body.join("")}(?:/.*)?$`);
}

// mdLoads(tree, rel, text) -> { deps: [path], undecided: [reason] }; a mentioned directory is every file below it.
function mdLoads(tree, rel, text) {
  const deps = [];
  const undecided = [];
  const mentions = new Set((text.replace(LEADING_VARIABLE, " ").match(MENTION) || []).map((m) => m.replace(/[./]+$/, "")));
  for (const mention of mentions) {
    if (!mention || mention.startsWith("/")) continue;
    // A leading <slot>/ can stand for the repo root, like a variable.
    const inRepo = mention.replace(new RegExp(`^${SLOT}/`), "");
    // Slots and globs alone ("<TYPE>/<NAME>") name no file and would match nearly all.
    const hasFixedText = /\w/.test(inRepo.replace(new RegExp(SLOT, "g"), ""));
    if (!hasFixedText || (inRepo !== mention && !inRepo.includes("/"))) continue;
    const files = !mention.includes("/") ? [mention].filter(tree.has) : tree.matching(patternOf(inRepo));
    deps.push(...files);
    if (!files.length && mention.includes("/") && tree.isTopDir(mention.slice(0, mention.indexOf("/")))) {
      undecided.push(`${rel} mentions a path that matches no file: ${mention}`);
    }
  }
  return { deps, undecided };
}

module.exports = { loads: mdLoads, extensions: [".md"], interpreters: [] };
