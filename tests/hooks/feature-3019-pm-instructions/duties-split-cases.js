"use strict";
// #3328 S6 duties-md split cases of tests/hooks/feature-3019-pm-instructions-render.js. No case markers: the entry
// wraps each exported function in caseBegin/caseEnd. The duties md moves its `## PML2 delta` into the part file the
// CONTRACT entry names (`md`, relative to the md's directory). loadSections reads each file once, finds every
// contract heading in its own file, and fails as md_unreadable / heading_missing / heading_duplicate instead of
// silently dropping a duty; the Source line names each H2's own file (mdRelOf). Fixture mds sit in a temp dir
// through PM_INSTRUCTIONS_MD_PATH; the real md's prose and line count are not checked here.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SEC = require(path.join(ROOT, "hooks", "lib", "pm-instructions", "sections.js"));
const MD_ENV = "PM_INSTRUCTIONS_MD_PATH";
const MAIN_NAME = path.basename(SEC.MD_REL);
// The part location written in the detail plan; the code's CONTRACT entry must name the same one.
const PLAN_PART = "pm-supervisor-duties/pml2-delta.md";
const PML2 = SEC.CONTRACT.find((c) => c.recipient === "pml2");
const PART_REL = (PML2 && PML2.md) || PLAN_PART;
const mark = (c) => `BODY-${c.recipient}-${c.timing}`;
const inMain = SEC.CONTRACT.filter((c) => c.h2 !== "PML2 delta");
const inPart = SEC.CONTRACT.filter((c) => c.h2 === "PML2 delta");

// mdText(entries, extra) -> a duties-shaped md holding each entry's H2/H3 with its BODY marker line.
function mdText(entries, extra) {
  const out = ["# PM supervisor duties (fixture 3328)", "", "<!-- BODY-in-a-comment must never be read -->", ""];
  let h2 = null;
  for (const c of entries) {
    if (c.h2 !== h2) { h2 = c.h2; out.push(`## ${c.h2}`, ""); }
    out.push(`### ${c.h3}`, "", `- ${mark(c)} directive line.`, "");
  }
  return out.concat(extra || []).join("\n");
}
function withMd(file, fn) {
  const saved = process.env[MD_ENV];
  process.env[MD_ENV] = file;
  try { return fn(); } finally { if (saved === undefined) delete process.env[MD_ENV]; else process.env[MD_ENV] = saved; }
}

// cases(tmp) -> the case functions; tmp is a dir of the entry's own temp root, made here.
module.exports = function cases(tmp) {
  fs.mkdirSync(tmp, { recursive: true });
  let n = 0;
  // world({main, part}) -> the main md path in a dir of its own; part null writes no part file.
  function world(o) {
    n += 1;
    const dir = path.join(tmp, `w${n}`);
    fs.mkdirSync(dir, { recursive: true });
    const main = path.join(dir, MAIN_NAME);
    if (o.main !== null) fs.writeFileSync(main, o.main);
    if (o.part !== null && o.part !== undefined) {
      const f = path.join(dir, PART_REL);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, o.part);
    }
    return main;
  }
  const splitWorld = () => world({ main: mdText(inMain), part: mdText(inPart) });
  // reasonOf(file) -> the SectionError reason loadSections throws under that md, or null when it loads.
  function reasonOf(file) {
    try { withMd(file, () => SEC.loadSections()); return null; } catch (e) {
      assert.ok(e instanceof SEC.SectionError, `not a SectionError: ${e && e.stack}`);
      return String(e.reason);
    }
  }
  // sourceLine(role, recipients) -> the Source line of the session-start block rendered from the split fixture.
  function sourceLine(role, recipients) {
    const R = require(path.join(ROOT, "hooks", "lib", "pm-instructions", "render.js"));
    const loaded = withMd(splitWorld(), () => SEC.loadSections());
    const timing = role.role === "workflow" ? "issue-start" : "session-start";
    const text = R.render(role, timing, SEC.sectionsFor(recipients, timing, loaded));
    const line = String(text).split("\n").find((l) => l.startsWith("Source: "));
    assert.ok(line, `no Source line: ${String(text).slice(0, 400)}`);
    return line;
  }
  // fileBefore(line, h2) -> the last *.md path written before `## <h2>` in the line.
  function fileBefore(line, h2) {
    const at = line.indexOf(`## ${h2}`);
    assert.ok(at >= 0, `the Source line names no ## ${h2}: ${line}`);
    const paths = line.slice(0, at).match(/[\w./-]+\.md\b/g) || [];
    return paths.pop();
  }

  function contractNamesThePart() {
    test("the PML2 delta entry alone names the part file; every other entry stays in the md", () => {
      assert.ok(PML2, "no pml2 entry in CONTRACT");
      assert.strictEqual(PML2.md, PLAN_PART, `PML2 delta entry md: ${PML2.md}`);
      for (const c of inMain) assert.ok(!c.md || c.md === MAIN_NAME, `${c.h2} / ${c.h3} left the md: ${c.md}`);
    });
    test("mdRelOf(entry) gives the repo-relative file of each entry", () => {
      assert.strictEqual(typeof SEC.mdRelOf, "function", "sections.js exports no mdRelOf");
      assert.strictEqual(SEC.mdRelOf(PML2), path.posix.join(path.posix.dirname(SEC.MD_REL), PLAN_PART));
      for (const c of inMain) assert.strictEqual(SEC.mdRelOf(c), SEC.MD_REL, `${c.h2} / ${c.h3}`);
    });
    test("the real md and its part file load every contract key", () => {
      const saved = process.env[MD_ENV];
      delete process.env[MD_ENV];
      try {
        assert.ok(fs.existsSync(path.join(ROOT, ...SEC.mdRelOf(PML2).split("/"))), "the real part file does not exist");
        const got = SEC.loadSections();
        for (const c of SEC.CONTRACT) assert.ok(got.get(`${c.recipient}/${c.timing}`), `${c.recipient}/${c.timing} missing`);
      } finally { if (saved !== undefined) process.env[MD_ENV] = saved; }
    });
  }

  function loadFromTwoFiles() {
    test("loadSections returns every contract entry from the md and the part, each body from its own file", () => {
      const got = withMd(splitWorld(), () => SEC.loadSections());
      assert.strictEqual(got.size, SEC.CONTRACT.length, `keys: ${[...got.keys()].join(", ")}`);
      for (const c of SEC.CONTRACT) {
        const s = got.get(`${c.recipient}/${c.timing}`);
        assert.ok(s, `${c.recipient}/${c.timing} missing`);
        assert.strictEqual(s.entry, c, `${c.recipient}/${c.timing} entry`);
        assert.strictEqual(s.body, `- ${mark(c)} directive line.`, `${c.recipient}/${c.timing} body`);
      }
    });
    test("a heading is looked up only in its own file: the PML2 delta in the md alone is not found", () => {
      const r = reasonOf(world({ main: mdText(SEC.CONTRACT), part: mdText([]) }));
      assert.ok(r !== null, "the PML2 delta was read from the md although the part holds it");
    });
  }

  function headingDuplicate() {
    test("the PML2 delta left in the md as well as in the part -> heading_duplicate", () => {
      const r = reasonOf(world({ main: mdText(SEC.CONTRACT), part: mdText(inPart) }));
      assert.ok(r && r.startsWith("heading_duplicate"), `reason: ${r}`);
    });
    test("a main-file contract heading repeated in the part -> heading_duplicate", () => {
      const pm = inMain.filter((c) => c.recipient === "pm");
      const r = reasonOf(world({ main: mdText(inMain), part: mdText(pm.concat(inPart)) }));
      assert.ok(r && r.startsWith("heading_duplicate"), `reason: ${r}`);
    });
  }

  function partUnreadable() {
    test("the part file missing -> md_unreadable, never a load without the PML2 delta", () => {
      const r = reasonOf(world({ main: mdText(inMain), part: null }));
      assert.ok(r && r.startsWith("md_unreadable"), `reason: ${r}`);
    });
    test("control: the md itself missing -> md_unreadable", () => {
      const dir = path.join(tmp, "absent");
      assert.ok(reasonOf(path.join(dir, MAIN_NAME)).startsWith("md_unreadable"));
    });
  }

  function headingMissing() {
    test("the part without the PML2 delta heading -> heading_missing", () => {
      const r = reasonOf(world({ main: mdText(inMain), part: "# part\n\n## Something else\n\n### Session start\n\n- x\n" }));
      assert.ok(r && r.startsWith("heading_missing"), `reason: ${r}`);
    });
    test("the md without one of its own headings -> heading_missing", () => {
      const r = reasonOf(world({ main: mdText(inMain.filter((c) => c.timing !== "after-final-report")), part: mdText(inPart) }));
      assert.ok(r && r.startsWith("heading_missing"), `reason: ${r}`);
    });
  }

  function sourceLinePerFile() {
    test("a PML2 PM's Source line names each H2's own file", () => {
      const line = sourceLine({ role: "pm", level: "pml2", name: "PM-split", id: "pm-split00001", issues: [] }, ["pm", "pml2"]);
      assert.strictEqual(fileBefore(line, "PM session"), SEC.MD_REL, line);
      assert.strictEqual(fileBefore(line, "PML2 delta"), path.posix.join(path.posix.dirname(SEC.MD_REL), PLAN_PART), line);
    });
    test("control: a PML1 PM's Source line names the md alone", () => {
      const line = sourceLine({ role: "pm", level: "pml1", name: "PM-split", id: "pm-split00001", issues: [] }, ["pm"]);
      assert.strictEqual(fileBefore(line, "PM session"), SEC.MD_REL, line);
      assert.ok(!line.includes(PLAN_PART), line);
    });
  }

  return { contractNamesThePart, loadFromTwoFiles, headingDuplicate, partUnreadable, headingMissing, sourceLinePerFile };
};
