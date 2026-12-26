"use strict";
// Reads issue numbers out of prose and out of branch names (#2708). Pure functions.
// Issue text is written by anyone: every scan here stays linear in the length of the text.

const ISSUE_BRANCH_RE = /^(?:refs\/heads\/)?(?:feature|fix|refactor|docs|chore)\/(\d+)-.+/;
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

// Drops fenced code blocks; an unclosed fence runs to the end of the text.
function dropFences(text) {
  const kept = [];
  let fence = null;
  for (const line of text.split(/\r?\n/)) {
    if (fence !== null) {
      const close = FENCE_CLOSE_RE.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
      continue;
    }
    const open = FENCE_OPEN_RE.exec(line);
    // A backtick fence cannot hold a backtick in its info string: that is inline code.
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      fence = open[1];
      kept.push("");
    } else {
      kept.push(line);
    }
  }
  return kept.join("\n");
}

// Drops inline code: a backtick run closes at the next run of the same length in the paragraph.
function dropInlineCode(paragraph) {
  const runs = [...paragraph.matchAll(/`+/g)];
  const nextSame = new Array(runs.length);
  const latest = new Map();
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    nextSame[i] = latest.get(runs[i][0].length);
    latest.set(runs[i][0].length, i);
  }
  let out = "";
  let from = 0;
  for (let i = 0; i < runs.length; i += 1) {
    const close = nextSame[i];
    if (close === undefined) continue;
    out += `${paragraph.slice(from, runs[i].index)} `;
    from = runs[close].index + runs[close][0].length;
    i = close;
  }
  return out + paragraph.slice(from);
}

const prose = (text) => dropFences(text).split(/\n[ \t]*\n/).map(dropInlineCode).join("\n\n");

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// extractRefs(text, {repo}) -> ascending unique numbers written as #N, owner/repo#N or an issue
// URL of `repo`. Code blocks and inline code do not count.
function extractRefs(text, { repo }) {
  if (typeof text !== "string") return [];
  const name = escapeRegExp(repo);
  const refs = new RegExp([
    `(?<![\\w./-])${name}#(\\d+)(?![A-Za-z0-9_])`,
    `(?<![A-Za-z0-9])https://github\\.com/${name}/issues/(\\d+)(?![A-Za-z0-9_])`,
    "(?<![A-Za-z0-9_])#(\\d+)(?![A-Za-z0-9_])",
  ].join("|"), "gi");
  const found = new Set();
  for (const m of prose(text).matchAll(refs)) found.add(Number(m[1] || m[2] || m[3]));
  return [...found].sort((a, b) => a - b);
}

// branchIssue(branch) -> the issue number of a `<type>/<number>-<slug>` branch, or null.
function branchIssue(branch) {
  const m = ISSUE_BRANCH_RE.exec(branch);
  return m ? Number(m[1]) : null;
}

module.exports = { extractRefs, branchIssue };
