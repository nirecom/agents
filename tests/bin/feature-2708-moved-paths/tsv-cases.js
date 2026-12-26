"use strict";
// moves-tsv.js cases of tests/bin/feature-2708-moved-paths.js (#2708), through the exports of moved-paths.js.

const assert = require("node:assert");
const { test } = require("node:test");
const { FULL_CASES, MANY, LOG_FAILED, api, row, picked, load } = require("./fixtures");

function roundTripChecks(F) {
  const cases = [
    { name: "complete history", header: `# moved-paths/1 head=${F.head} history=complete reason=-` },
    { name: "incomplete history", onLog: LOG_FAILED, header: `# moved-paths/1 head=${F.head} history=incomplete reason=git-log-failed` },
  ];
  for (const { name, onLog, header } of cases) {
    test(`formatMoves then parseMoves gives the same map: ${name}`, () => {
      const history = load(F.repo, onLog);
      const map = api("classifyPaths")(FULL_CASES.map((c) => c.want.path), history);
      const text = api("formatMoves")(map, history);
      assert.strictEqual(text.split("\n")[0], header, name);
      const back = api("parseMoves")(text);
      assert.ok(back instanceof Map, name);
      assert.deepStrictEqual(back, map, name);
      assert.deepStrictEqual([...back.keys()], [...map.keys()], name);
    });
  }
}

function commentChecks() {
  test("parseMoves: skips every line that starts with #", () => {
    const text = "# moved-paths/1 head=abc history=complete reason=-\n# note\nbin/a.js\tmoved\tbin/b.js\t-\nbin/c.js\tambiguous\t-\tmultiple-targets\n";
    assert.deepStrictEqual([...api("parseMoves")(text).values()].map(picked), [row("bin/a.js", "moved", "bin/b.js"), row("bin/c.js", "ambiguous", null, MANY)]);
  });
}

// A row read wrongly could turn a living path into `gone`, the state that makes an issue a candidate.
function malformedChecks() {
  const good = "bin/a.js\tgone\t-\t-\n";
  const cases = [
    { name: "a column is missing", bad: "bin/b.js\tgone\t-" },
    { name: "a column too many", bad: "bin/b.js\tgone\t-\t-\t-" },
    { name: "spaces instead of tabs", bad: "bin/b.js gone - -" },
    { name: "a state outside the six words", bad: "bin/b.js\tdeleted\t-\t-" },
    { name: "a state in capitals", bad: "bin/b.js\tGONE\t-\t-" },
    { name: "an empty state", bad: "bin/b.js\t\t-\t-" },
  ];
  for (const { name, bad } of cases) {
    test(`parseMoves refuses a malformed row: ${name}`, () => {
      const parseMoves = api("parseMoves");
      assert.deepStrictEqual([...parseMoves(good).values()].map(picked), [row("bin/a.js", "gone")], "the good row alone is read");
      assert.throws(() => parseMoves(`${good}${bad}\n`), Error, name);
    });
  }
}

module.exports = { roundTripChecks, commentChecks, malformedChecks };
