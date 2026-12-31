"use strict";
// Tests: bin/check-root-names/structural.js
// Tags: TL2, scope:issue-specific, issue-3331, root-names, structural, carrier, static-check, bin
// #3331: a listed script that only writes the payload key into an object literal has nothing to compare;
// a script that reads the key must still compare it with its own checkout root.
// TL3 gap (what this test does NOT catch):
// - the real classification table and the real tree; tests/bin/feature-2561-root-names-scan.sh runs the gate over them.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const { isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const { check } = require("../../bin/check-root-names/structural");
const { parseTable, SCR } = require("../../bin/check-root-names/table-match");

const restore = isolate();
after(restore);

const KEY = "fixture_root_key";
const PROPERTY = "anchors.fixtureRoot";
const SOURCE = "hooks/key-src.js";
const LISTED = "skills/s/scripts/parts.js";
const TABLE = parseTable(JSON.stringify({
  rules: [{ glob: "**", repo: "agents", allow: [], reason: "fixture" }],
  exceptions: [
    { carrier: PROPERTY, kind: "property", source: "bin/prop-src.js", files: [LISTED], reason: "fixture" },
    { carrier: KEY, kind: "payload-key", source: SOURCE, files: [LISTED], reason: "fixture" },
  ],
}));

// scan(lines): the violations of a tree holding the key's source and one listed script.
function scan(lines, rel = LISTED) {
  const files = [{ rel: SOURCE, text: `const KEY = "${KEY}";\n` }, { rel, text: `${lines.join("\n")}\n` }];
  return check({ repo: "agents", files, table: () => TABLE });
}
const REPORTED = [`${LISTED}: structural: a script that reads the payload key must compare it with its own checkout root`];

const ONLY_WRITES = {
  "the key on its own line of an object": ["const payload = {", `  ${KEY}: root,`, "  mode: \"x\",", "};"],
  "the key first in an inline object": [`send({ ${KEY}: root });`],
  "the key after another key": [`send({ mode: 1, ${KEY}: root });`],
  "a quoted key": [`send({ "${KEY}": root });`],
  "two separate writes": [`send({ ${KEY}: root });`, `send({ mode: 2, ${KEY}: root });`],
  "an object passed to a call": [`publish({ ${KEY}: p });`],
  "an object over several lines passed to a call": ["publish({", "  mode: 1,", `  ${KEY}: p,`, "});"],
  "a write next to a comment naming the key": [`// payload.${KEY} is compared by the worker`, `send({ ${KEY}: root });`],
};
for (const [name, lines] of Object.entries(ONLY_WRITES)) {
  test(`only writes the key, accepted: ${name}`, () => assert.deepStrictEqual(scan(lines), []));
}

const READS = {
  "the key used as a code path": [`require(path.join(payload.${KEY}, "x.js"));`],
  "a bracket read": [`use(payload["${KEY}"]);`],
  "a write and a read on separate lines": [`send({ ${KEY}: root });`, `use(payload.${KEY});`],
  "a read and a write on one line": [`send({ ${KEY}: payload.${KEY} });`],
  "a destructuring read": [`const { ${KEY}: root } = payload;`],
  "a destructuring over several lines": ["const {", `  ${KEY}: p,`, "} = payload;"],
  "a destructured function parameter": [`function f({ ${KEY}: p }) {}`],
  "a destructured arrow parameter": [`const f = ({ ${KEY}: p }) => p;`],
  "a destructuring assignment without a declaration": [`({ ${KEY}: p } = payload);`],
  "a destructuring in for-of": [`for (const { ${KEY}: p } of rows) {}`],
  "an assignment to a property": [`payload.${KEY} = root;`],
};
for (const [name, lines] of Object.entries(READS)) {
  test(`not an object-literal write only, reported: ${name}`, () => assert.deepStrictEqual(scan(lines), REPORTED));
  test(`the same file is accepted once it uses the property carrier: ${name}`, () => {
    assert.deepStrictEqual(scan([...lines, `if (${PROPERTY} !== other) stop();`]), []);
  });
}

test("a script the carrier does not list is not judged by this rule", () => {
  assert.deepStrictEqual(scan([`use(payload.${KEY});`], "skills/s/scripts/other.js"), []);
});

const ENV_READS = {
  "a destructuring on one line": [`const { ${SCR}: x } = process.env;`],
  "a destructuring over several lines": ["const {", `  ${SCR}: x,`, "  PATH: p,", "} = process.env;"],
};
for (const [name, lines] of Object.entries(ENV_READS)) {
  test(`the checkout root read from the environment, accepted: ${name}`, () => assert.deepStrictEqual(scan(lines), []));
}

// Each entry: the lines, and the line number that holds the key.
const ENV_WRITES = {
  "an inline env literal": [[`spawnSync(cmd, args, { env: { ...process.env, ${SCR}: x } });`], 1],
  "an env literal over several lines": [["spawnSync(cmd, args, {", "  env: {", "    ...process.env,", `    ${SCR}: x,`, "  },", "});"], 4],
  "a literal assigned before it is passed": [[`const childEnv = { ${SCR}: x };`, "spawnSync(cmd, args, { env: childEnv });"], 1],
};
for (const [name, [lines, at]] of Object.entries(ENV_WRITES)) {
  test(`the checkout root handed over in an environment, reported: ${name}`, () => {
    assert.deepStrictEqual(scan(lines), [
      `${LISTED}:${at}: structural: the checkout root stays inside its own process, but it is put into an environment`,
    ]);
  });
}
