"use strict";
// C-TCR: the median, over PRs merged in the window, of test lines added / code lines added. A test line is an
// addition to a file isTestFilePath accepts (the write_tests evidence predicate); a code line, to any other file
// with a CODE_FILE_EXTENSIONS extension, so a prompt .md counts as neither. A PR with no code line is not counted.
// gh pr list --json files returns at most 100 files per PR, so a larger PR reads low.
const { mergedPrs, inWindow } = require("./gh-issues");
const { isTestFilePath } = require("../../../../hooks/lib/test-file-path");
const { parseExtensions, hasScannableExtension } = require("../../../../hooks/lib/comment-block-scan");

const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// prRatio(pr, extensions) -> test/code added lines of one PR, or null when it adds no code line.
function prRatio(pr, extensions) {
  let test = 0;
  let code = 0;
  for (const f of pr.files || []) {
    const n = Number(f.additions) || 0;
    if (isTestFilePath(f.path)) test += n;
    else if (hasScannableExtension(f.path, extensions)) code += n;
  }
  return code > 0 ? test / code : null;
}

async function measure(ctx) {
  let prs;
  try {
    prs = await mergedPrs(ctx, "number,mergedAt,files");
  } catch (e) {
    return { unmeasured: `gh failed: ${String((e && e.message) || e).split("\n")[0]}` };
  }
  const extensions = parseExtensions((ctx.env || {}).CODE_FILE_EXTENSIONS);
  const ratios = prs.filter((p) => inWindow(ctx, p.mergedAt)).map((p) => prRatio(p, extensions)).filter((r) => r !== null);
  return ratios.length ? { value: median(ratios) } : { empty: "no PR with code lines added merged in the window" };
}

module.exports = { measure, prRatio };
