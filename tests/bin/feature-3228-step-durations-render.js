"use strict";
// Tests: bin/step-durations/render.js
// Tags: step-durations, report, csv, markdown, peer-wait, TL2, scope:issue-specific, issue-3228
// #3228: the markdown and CSV reports carry a peer-wait column beside the user-wait column, and net
// excludes both (net = span - wait - peerWait). Rows are built by hand in the shape collectSessions
// returns: { sid, title, source, segs:[{label,s,e,w,pw}], gross, wait, peerWait, wall, start }.
// TL2: the renderer runs in-process on fixture rows; no transcript or state file is read.
// TL3 gap: column widths and spreadsheet import of the real report are not checked.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const restore = isolate();
after(() => restore());

const { renderMarkdown, renderCsv, CSV_HEADER } = require(path.join(__dirname, "../../bin/step-durations/render.js"));

const MIN = 60000;
const S = Date.parse("2026-05-15T12:00:00Z");
// One session: segment A 0-20 min (wait 10), segment B 20-60 min (peer wait 20). gross 60, net 30.
const ROW = {
  sid: "e3228aaa-1111-2222-3333-444444444444", title: "fixture", source: "transcript", start: S,
  wall: 60 * MIN, gross: 60 * MIN, wait: 10 * MIN, peerWait: 20 * MIN,
  segs: [
    { label: "outline", s: S, e: S + 20 * MIN, w: 10 * MIN, pw: 0 },
    { label: "write_code", s: S + 20 * MIN, e: S + 60 * MIN, w: 0, pw: 20 * MIN },
  ],
};
const EXPECTED_HEADER = "kind,session,title,source,segment,start,end,wall_min,span_min,wait_min,peer_wait_min,net_min";

function csvRows() {
  const lines = renderCsv([ROW]).replace(/^\u{FEFF}/u, "").split(/\r\n/).filter((l) => l !== "");
  const header = lines[0].split(",");
  const pick = (line, name) => {
    const i = header.indexOf(name);
    assert.ok(i >= 0, `CSV header lacks ${name}: ${lines[0]}`);
    return line.split(",")[i];
  };
  return { lines, pick };
}

caseBegin("csv-header-has-peer-wait-column", "bin/step-durations/render.js");
test("CSV_HEADER puts peer_wait_min between wait_min and net_min", () => {
  assert.strictEqual(CSV_HEADER.join(","), EXPECTED_HEADER);
  assert.strictEqual(csvRows().lines[0], EXPECTED_HEADER);
});
caseEnd();

caseBegin("csv-net-excludes-user-and-peer-wait", "bin/step-durations/render.js");
test("the CSV session row and segment rows show peer wait and net = span - wait - peer wait", () => {
  const { lines, pick } = csvRows();
  const session = lines.find((l) => l.startsWith("session,"));
  const segs = lines.filter((l) => l.startsWith("segment,"));
  const five = (l) => ["span_min", "wait_min", "peer_wait_min", "net_min"].map((n) => pick(l, n)).join("/");
  assert.strictEqual(five(session), "60.0/10.0/20.0/30.0");
  assert.deepStrictEqual(segs.map(five), ["20.0/10.0/0.0/10.0", "40.0/0.0/20.0/20.0"]);
});
caseEnd();

caseBegin("markdown-has-peer-wait-column", "bin/step-durations/render.js");
test("markdown summary and segment tables carry a (peer wait) column and net excludes both waits", () => {
  const md = renderMarkdown([ROW]);
  assert.ok(md.includes("| Start | session | title | source | wall h | span h | (wait h) | (peer wait h) | net h |"), md);
  assert.ok(md.includes("| Segment | Start | min | (wait min) | (peer wait min) | net min |"), md);
  assert.ok(md.includes("| transcript | 1.0 | 1.0 | (0.2) | (0.3) | 0.5 |"), md);
  assert.ok(/\| outline \| [^|]+ \| 20 \| \(10\) \| \(0\) \| 10 \|/.test(md), md);
  assert.ok(/\| write_code \| [^|]+ \| 40 \| \(0\) \| \(20\) \| 20 \|/.test(md), md);
});
caseEnd();
