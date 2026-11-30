"use strict";
// #3170 S1-1 — the closed normalization list of a plan artifact; SSOT of the list and of the fence rule.
//   1. CRLF -> LF (everywhere).
//   2. a whitespace-only line -> an empty line          (outside fences)
//   3. a run of empty lines -> one empty line           (outside fences)
//   4. `x` -> x for a single-backtick inline code holding no backtick (outside fences, not in a paragraph
//      holding a multi-backtick run, which may open a code span, and not on a line with an escaped backtick)
// Every other difference is meaningful. A fence is a backtick-only delimiter line (``` or longer, after
// any indent and blockquote `>`), closed by one at least as long with nothing but blanks after it;
// unclosed runs to the end. The text is latin1 so every byte round-trips and only ASCII is touched.

const NORMALIZED_ITEMS = Object.freeze(["crlf", "whitespace-only-line", "blank-line-run", "inline-code-backticks"]);

const FENCE_OPEN_RE = /^[ \t>]*(`{3,})/;
const FENCE_CLOSE_RE = /^[ \t>]*(`{3,})[ \t]*$/;
const INLINE_CODE_RE = /(?<!`)`([^`]+)`(?!`)/g;

function fenceLength(re, line) {
  const m = re.exec(line);
  return m ? m[1].length : 0;
}

function normalizePlanText(text) {
  const lf = text.replace(/\r\n/g, "\n");
  const endsWithNl = lf.endsWith("\n");
  const lines = lf.split("\n");
  if (endsWithNl) lines.pop();
  const out = [];
  let open = 0;
  let prevBlank = false;
  let para = [];
  // A code span never crosses a paragraph break, so one multi-backtick run anywhere in the paragraph
  // keeps the whole paragraph verbatim (a span opened on one line may close lines later).
  const flush = () => {
    const keep = para.some((l) => l.includes("``"));
    for (const l of para) out.push(keep || l.includes("\\`") ? l : l.replace(INLINE_CODE_RE, "$1"));
    para = [];
  };
  for (const line of lines) {
    const fence = fenceLength(open > 0 ? FENCE_CLOSE_RE : FENCE_OPEN_RE, line);
    if (open > 0 || fence > 0) {
      flush();
      if (open === 0) open = fence;
      else if (fence >= open) open = 0;
      out.push(line);
      prevBlank = false;
      continue;
    }
    const blank = /^[ \t]*$/.test(line);
    if (blank) {
      flush();
      if (!prevBlank) out.push("");
      prevBlank = true;
      continue;
    }
    prevBlank = false;
    para.push(line);
  }
  flush();
  return out.join("\n") + (endsWithNl ? "\n" : "");
}

// normalizePlanBytes(buf) -> Buffer of the normalized artifact.
function normalizePlanBytes(buf) {
  return Buffer.from(normalizePlanText(buf.toString("latin1")), "latin1");
}

module.exports = { NORMALIZED_ITEMS, normalizePlanText, normalizePlanBytes };
