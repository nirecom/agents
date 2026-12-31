"use strict";
// Cases of tests/hooks/feature-3019-pm-instructions-role.js (#2944): the real SessionStart output of a PM session
// carries its duties (session-start.js) and the watch's start hint (session-start-followup.js, #3380), each inside the
// hook output budget, also with long mailbox summaries.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { makeWorld, MAX_BYTES, P } = require("./world");

const HINT = 'bin/pm-watch" run';

function sessionStart(S) {
  const cases = { "an empty inbox": 0, "an inbox of long summaries": 3 };
  Object.entries(cases).forEach(([name, count], k) => {
    test(`#2944 a PM session's SessionStart with ${name}: the start hint is there, within ${MAX_BYTES} bytes`, () => {
      const w = makeWorld(S, `watch-hint-${k}`);
      const sid = P.uuid(0x29440e00 + k);
      const id = `pm-hintaaaaa${"ab"[k]}`;
      w.pm(sid, P.pm({ id, name: "PM-hint", issues: [{ repo: "o/r", number: 4951 }] }));
      const from = P.uuid(0x29440e10);
      const box = Array.from({ length: count }, (_, i) => ({
        id: `nt-hint-${i}`, point: "pr-created", issue: `o/r#${4951 + i}`, from_session: from, at: "2026-11-01T00:00:00.000Z",
        pr: { repo: "o/r", number: 60 + i }, summary: `summary ${i} ${"s".repeat(5000)}`,
      }));
      fs.mkdirSync(path.join(w.state, "pm-mailbox"), { recursive: true });
      fs.writeFileSync(path.join(w.state, "pm-mailbox", `${id}.jsonl`), box.map((e) => `${JSON.stringify(e)}\n`).join(""));
      const [first, followup] = ["session-start.js", "session-start-followup.js"].map((file) => {
        const r = w.hook(file, sid, "SessionStart", {}, { source: "startup" });
        assert.strictEqual(r.code, 0, r.err);
        const size = Buffer.byteLength(r.ctx, "utf8");
        assert.ok(size <= MAX_BYTES, `${file}: ${size} bytes`);
        return r.ctx;
      });
      assert.ok(first.includes("[pm-instructions role=pm"), "the duties are missing");
      for (const e of box) assert.ok(followup.includes(e.issue), `the inbox line of ${e.issue} is missing`);
      assert.ok(followup.includes(HINT), `no start hint: ${followup.slice(-600)}`);
    });
  });
}

module.exports = { sessionStart };
