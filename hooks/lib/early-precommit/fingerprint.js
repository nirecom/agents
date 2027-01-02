"use strict";
// Identity of a set of pre-commit violations (#3085): one SHA-256 over the sorted violation lines,
// duplicates kept, taken before any value is hidden. Only what differs between two runs over the same
// problem is dropped: the line number of a position and the path of the temporary directory.

const crypto = require("crypto");

const PATH_LINE = /([^\s:]*[./][^\s:]*):\d+(?=[:\s]|$)/g;
const BLOCK_RANGE = /\bL\d+-L\d+\b/g;

const sha256 = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");
const withoutPositions = (text) => text.replace(PATH_LINE, "$1").replace(BLOCK_RANGE, "L");

function withoutTmpDir(text, tmpDir) {
  if (!tmpDir) return text;
  const forward = tmpDir.replace(/\\/g, "/");
  return text.split(forward).join("<tmp>").split(forward.replace(/\//g, "\\")).join("<tmp>");
}

// setHash(items, tmpDir) — items: [{ name, text, exact }]; exact text already holds no position.
function setHash(items, tmpDir) {
  const lines = items.map(({ name, text, exact }) => {
    const stable = withoutTmpDir(String(text), tmpDir);
    return JSON.stringify([name, exact ? stable : withoutPositions(stable)]);
  });
  return sha256(lines.sort().join("\n"));
}

// acceptKey(step, hash) — the short key an approval sentinel names; it holds for one step only.
const acceptKey = (step, hash) => sha256(`${step}\n${hash}`).slice(0, 8);

module.exports = { setHash, acceptKey };
