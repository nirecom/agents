"use strict";
// Hides private information in the lines of a full report (#3085): each line goes through the outbound
// scanner, and a hit leaves at most the leading `path:line`. Without a readable list nothing can be
// judged, so only the check name and a count remain.

const path = require("path");
const { listPaths, loadLists } = require("../../lib/outbound-scan/lists");
const { prepareScan } = require("../../lib/outbound-scan/scan-text");

const HIDDEN = "[hidden: the line holds private information]";
const LEADING_POSITION = /^\s*([^\s:]+:\d+)(?=[:\s]|$)/;
const oneLine = (text) => String(text).replace(/[\r\n]+/g, " ");

// loadScanner(cfgDir, env) -> { scanLine } or null when the lists cannot be read.
function loadScanner(cfgDir, env) {
  try {
    const loaded = loadLists(listPaths(path.join(cfgDir, "bin"), env));
    if (loaded.error) return null;
    const scanner = prepareScan(loaded.lists);
    return scanner.incomplete ? null : scanner;
  } catch (_) {
    return null;
  }
}

function createMask({ cfgDir, env }) {
  let scanner;
  const hits = (text) => scanner.scanLine("", 1, text).length > 0;

  function line(name, violation) {
    const text = oneLine(violation.text);
    if (violation.finding) {
      const { file, line: number, kind } = violation.finding;
      return hits(oneLine(file)) ? `[hidden path]:${number}: ${kind}` : text;
    }
    if (!hits(text)) return text;
    const position = LEADING_POSITION.exec(text);
    return position && !hits(position[1]) ? `${position[1]}: ${HIDDEN}` : `${name}: ${HIDDEN}`;
  }

  // lines(name, violations, what) -> the texts that may leave the process.
  return function lines(name, violations, what) {
    if (violations.length === 0) return [];
    if (scanner === undefined) scanner = loadScanner(cfgDir, env);
    if (scanner === null) return [`${name}: ${violations.length} ${what} (details withheld: the private-info lists cannot be read)`];
    return violations.map((v) => line(name, v));
  };
}

module.exports = { createMask };
