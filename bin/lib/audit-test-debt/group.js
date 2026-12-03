"use strict";
// bin/lib/audit-test-debt/group.js — groups new test debt pins that share one cause (#2488): the same
// range and the same normalised failure text (the run-tests baseline fingerprint body of the re-run
// result dir, so durations, paths and line numbers do not split a group).
const crypto = require("node:crypto");
const { readSide } = require("../run-tests-baseline-compare/records");
const { makeNormalizer } = require("../run-tests-baseline-compare/normalize");
const { bodyOf } = require("../run-tests-baseline-lines");

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

// fingerprintOf(resDir, {root, baseWt}) -> sha256 hex of the normalised fail-details body.
function fingerprintOf(resDir, { root, baseWt }) {
  return sha256(bodyOf(readSide(resDir), makeNormalizer({ root, baseWt })).body);
}

// groupOf({range, fingerprint}) -> "g-<12 hex>".
function groupOf({ range, fingerprint }) {
  return `g-${sha256(`${range}\n${fingerprint}`).slice(0, 12)}`;
}

// assignGroups(pins) — pins = [{entry, fingerprint}]; an id goes only to a group of 2 or more pins
// (a lone pin keeps "-"). Mutates entry.group.
function assignGroups(pins) {
  const count = new Map();
  const ids = pins.map((p) => (p.fingerprint ? groupOf({ range: p.entry.range, fingerprint: p.fingerprint }) : null));
  for (const id of ids) if (id) count.set(id, (count.get(id) || 0) + 1);
  pins.forEach((p, i) => { p.entry.group = ids[i] && count.get(ids[i]) > 1 ? ids[i] : "-"; });
}

module.exports = { fingerprintOf, groupOf, assignGroups };
