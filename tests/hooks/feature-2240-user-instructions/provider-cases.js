"use strict";
// Provider cases of tests/hooks/feature-2240-user-instructions.js: hooks/lib/user-instructions.js loaded
// from the temp checkout (fixture.js). No case markers.
const fs = require("fs");
const path = require("path");
const { test } = require("node:test");

function absentEmptyBlank(F) {
  const { check, eq, setFile, inject } = F;
  test("provider-absent-empty-blank-is-null", F.verdict(() => {
    setFile(null);
    check("U1: file absent -> null", () => eq(inject(), null, "injection"));
    setFile("");
    check("U2: file empty -> null", () => eq(inject(), null, "injection"));
    setFile("  \n\t\r\n  \n");
    check("U3: whitespace-only file -> null", () => eq(inject(), null, "injection"));
    fs.rmSync(F.UI_FILE, { force: true });
    fs.mkdirSync(F.UI_FILE);
    check("U4: a directory at the file path (unreadable) -> null, no throw", () => eq(inject(), null, "injection"));
    fs.rmSync(F.UI_FILE, { recursive: true, force: true });
  }));
}

function normalContent(F) {
  const { check, eq, setFile, inject, show, count, HEADER, MARK } = F;
  test("provider-normal-content", F.verdict(() => {
    const body = "Prefer short sentences.\nName every file by its absolute path.";
    setFile(body + "\n");
    let r = null;
    check("N1: normal file -> a string whose first line starts with the [user-instructions] header", () => { r = inject(); eq([typeof r, String(r).split("\n")[0].startsWith(HEADER)], ["string", true], "[type, header]"); });
    check("N2: the content is carried verbatim", () => eq(String(r).includes(body), true, `content in ${show(r)}`));
    check("N3: no truncation marker under the limit", () => eq([typeof r, String(r).includes(MARK)], ["string", false], "[type, marker present]"));
    setFile("x".repeat(4096));
    check("N4: boundary — exactly 4096 bytes -> kept whole, no marker", () => { const s = inject(); eq([count(s, "x"), s.includes(MARK)], [4096, false], "[x count, marker]"); });
  }));
}

function truncatesOnUtf8Boundary(F) {
  const { check, eq, setFile, inject, count, HEADER, MARK } = F;
  test("provider-truncates-on-utf8-boundary", F.verdict(() => {
    setFile("a".repeat(5000));
    check("T1: 5000 ASCII bytes -> exactly 4096 kept and the marker appended", () => { const s = inject(); eq([count(s, "a".repeat(1)) - count(HEADER + MARK, "a"), s.trimEnd().endsWith(MARK)], [4096, true], "[a count, ends with marker]"); });
    // 'あ' is 3 bytes; 4096 / 3 is not whole, so a byte cut would split a character.
    // lang-check: ignore -- the multi-byte fixture is the point of this case.
    setFile("あ".repeat(1700));
    check("T2: multi-byte content -> cut at a character boundary (1365 whole characters, no U+FFFD)", () => { const s = inject(); eq([count(s, "あ"), s.includes("�"), s.includes(MARK)], [1365, false, true], "[chars, replacement char, marker]"); });
    setFile("x" + "😀".repeat(1100));
    check("T3: 4-byte characters after a 1-byte lead -> 1023 whole emoji kept, no lone surrogate", () => { const s = inject(); eq([count(s, "😀"), /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(s), s.includes(MARK)], [1023, false, true], "[emoji, lone surrogate, marker]"); });
  }));
}

// #2731: the loader reads user-instructions.md (not the old .local.md name) and strips <!-- --> comments.
function readsRenamedFileOnly(F) {
  const { check, eq, setFile, inject } = F;
  test("provider-reads-renamed-file-only", F.verdict(() => {
    check("R1: USER_INSTRUCTIONS_FILE names user-instructions.md", () => { delete require.cache[require.resolve(F.UI_LIB)]; eq(path.basename(require(F.UI_LIB).USER_INSTRUCTIONS_FILE), "user-instructions.md", "basename"); });
    const OLD = path.join(F.COPY, "user-instructions.local.md");
    setFile(null);
    fs.writeFileSync(OLD, F.UI_BODY + "\n");
    check("R2: only the old user-instructions.local.md present -> null (old name is not read)", () => eq(inject(), null, "injection"));
    fs.rmSync(OLD, { force: true });
  }));
}

function stripsHtmlComments(F) {
  const { check, eq, setFile, inject, show, HEADER, MARK } = F;
  test("provider-strips-html-comments", F.verdict(() => {
    setFile("<!-- only a note -->\n");
    check("C1: single-line comment-only file -> null", () => eq(inject(), null, "injection"));
    setFile("\n\n<!--\nCopy this file.\nSave it as user-instructions.md.\n-->\n\n");
    check("C2: multi-line comment-only file with blank lines around it -> null", () => eq(inject(), null, "injection"));
    setFile("<!-- hidden-note-2731 -->\nLine A real.\nLine B real.\n");
    check("C3: comment + real lines -> only the real lines, header first", () => {
      const s = inject();
      eq([typeof s, String(s).split("\n")[0].startsWith(HEADER), String(s).includes("Line A real.\nLine B real."), String(s).includes("hidden-note-2731"), String(s).includes("<!--"), String(s).includes("-->")], ["string", true, true, false, false, false], `[type, header, content, comment text, <!--, -->] in ${show(s)}`);
    });
    setFile("<!-- first-c -->\nBODY-X\n<!-- second-c\nstill comment -->\n");
    check("C4: two comments around content -> only the content remains", () => {
      const s = inject();
      eq([typeof s, String(s).split("\n").slice(1).filter((l) => l.trim() !== "")], ["string", ["BODY-X"]], `[type, non-blank lines after header] in ${show(s)}`);
    });
    setFile("keep this <!-- never closed\nmore\n");
    check("C5: unterminated <!-- -> everything from it to the end of the file is dropped", () => {
      const s = inject();
      eq([typeof s, String(s).includes("keep this"), String(s).includes("never closed"), String(s).split("\n").includes("more"), String(s).includes("<!--")], ["string", true, false, false, false], `[type, kept text, comment text, "more" line, <!--] in ${show(s)}`);
    });
    setFile("REAL-HEAD\n<!-- " + "z".repeat(5000) + " -->\nREAL-TAIL\n");
    check("C6: comments are stripped before the 4096-byte cap -> both real lines kept, no marker", () => {
      const s = inject();
      eq([typeof s, String(s).includes("REAL-HEAD"), String(s).includes("REAL-TAIL"), String(s).includes("zzzz"), String(s).includes("<!--"), String(s).includes(MARK)], ["string", true, true, false, false, false], `[type, head, tail, zzzz, <!--, marker] in ${show(String(s).slice(0, 200))}`);
    });
    setFile(null);
  }));
}

// #3019: capWithHeader / stripComments are exported for hooks/lib/pm-instructions; the 4096 cap stays.
function capExports(F) {
  const { check, eq, show, count } = F;
  test("capwithheader-and-stripcomments-exported", F.verdict(() => {
    delete require.cache[require.resolve(F.UI_LIB)];
    const L = require(F.UI_LIB);
    check("E1: capWithHeader and stripComments are exported functions; MAX_BYTES stays 4096", () => eq([typeof L.capWithHeader, typeof L.stripComments, L.MAX_BYTES], ["function", "function", 4096], "[capWithHeader, stripComments, MAX_BYTES]"));
    if (typeof L.capWithHeader !== "function" || typeof L.stripComments !== "function") return;
    check("E2: under the limit -> header line + text, no marker", () => eq(L.capWithHeader("abc", "[h]", 10), "[h]\nabc", "capped"));
    check("E3: over the limit (ASCII) -> 10 bytes kept and a header-derived marker as the last line", () => {
      const s = L.capWithHeader("a".repeat(25), "[h]", 10);
      const lines = String(s).split("\n");
      eq([lines[0], count(lines.slice(1, -1).join("\n"), "a"), /^\[h.*truncated at 10 bytes\]$/.test(lines[lines.length - 1])], ["[h]", 10, true], `[header, body a count, marker] in ${show(s)}`);
    });
    check("E4: over the limit (multi-byte) -> cut on a character boundary, no U+FFFD", () => {
      // lang-check: ignore -- 10 is not a multiple of the 3-byte character.
      const s = L.capWithHeader("あ".repeat(10), "[h]", 10);
      eq([count(s, "あ"), String(s).includes("�"), /truncated at 10 bytes\]$/.test(String(s).trimEnd())], [3, false, true], `[chars, U+FFFD, marker] in ${show(s)}`);
    });
    check("E5: stripComments removes an inline <!-- --> comment", () => eq(L.stripComments("x<!-- y -->z"), "xz", "stripped"));
  }));
}

module.exports = { absentEmptyBlank, normalContent, truncatesOnUtf8Boundary, readsRenamedFileOnly, stripsHtmlComments, capExports };
