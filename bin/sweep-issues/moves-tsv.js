"use strict";
// The moved-paths TSV (#2708): written by moved-paths.js, read by every consumer of --moves.
// Apart from moved-paths.js because that file needs scan-stale-paths.js, which reads this format.
//   # moved-paths/1 head=<sha> history=complete|incomplete reason=<word|->
//   <path> TAB <state> TAB <target|-> TAB <reason|->

const STATES = ["exists", "moved", "ambiguous", "never-existed", "gone", "unknown"];

function formatMoves(map, history) {
  const header = `# moved-paths/1 head=${history.head} history=${history.complete ? "complete" : "incomplete"} reason=${history.reason || "-"}`;
  const rows = [...map.values()].map((m) => [m.path, m.state, m.target || "-", m.reason || "-"].join("\t"));
  return `${[header, ...rows].join("\n")}\n`;
}

// parseMoves(text) -> Map<path, {path, state, target, reason}>; throws on a malformed row.
function parseMoves(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (line === "" || line.startsWith("#")) continue;
    const cells = line.split("\t");
    const [path, state, target, reason] = cells;
    if (cells.length !== 4 || !STATES.includes(state)) throw new Error(`malformed moved-paths row: ${JSON.stringify(line)}`);
    map.set(path, { path, state, target: target === "-" ? null : target, reason: reason === "-" ? "" : reason });
  }
  return map;
}

module.exports = { formatMoves, parseMoves };
