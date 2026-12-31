"use strict";
// The security-scanner subagent's scan and report (#3331): start -> report -> end.
const { step } = require("./lib/core");

const SCAN = [
  "Fetch the review criteria block by the reviewer steps of skills/_shared/nfr-severity-calibration.md with `--format security-code`, apply it, and scope the three axes by its `## Threat boundary` section.",
  "Apply the axes Information Leakage, Third-Party Access and External Access in turn; record each finding's file/location, pattern category and recommended fix.",
  "Note context that suggests a false positive (test fixtures, comments, examples).",
  "Sibling sweep: enumerate functions or patterns of the same class, and flag untreated siblings as MUST / OPTIONAL / NA.",
  "Write a threat outside the boundary or without an input path as `[NOT-CONCERN] axis:A<n>/B<n> | <path>#<anchor> | <text>`, never as a finding.",
];
const ROWS = [
  "Compose a `## Concern Delta` section: one line per finding, `[<SEV>] <ref> | <repo-relative-path>#<anchor> | <category> | <text>`.",
  "<SEV> is `HIGH`, `MEDIUM`, or `LOW`; <anchor> is the enclosing function, heading, or symbol name; the category vocabulary is in skills/_shared/concern-ledger.md.",
  "<ref> is the `C<N>` of the finding in `prior_concerns`, or `-` when it is new; never report a still-valid prior concern as new.",
];
const REPLY = [
  "When the input has `boundary_version_echo`, end the reply with a `## Boundary Version` section whose last line is `BOUNDARY_VERSION: <v>`, the `Version:` value of the `## Threat boundary` section.",
  "Reply with first line `status: complete|partial|failed`, then the whole report with its `## Concern Delta`. No other output.",
];

module.exports = { points: {
  start: {
    results: ["readable", "unreadable"], resultNote: "unreadable when context is a file path that is missing or unreadable, else readable",
    run: (c) => (c.result === "unreadable"
      ? c.halt("stop", "context path unreadable", [step("Reply only `status: failed` and the line `context path unreadable: <path>`, then stop.")])
      : c.go("report", SCAN.map(step))),
  },
  report: {
    results: ["findings", "none"],
    run: (c) => c.done([...(c.result === "findings" ? ROWS : ["Write a `## Concern Delta` section with the single line `(none)`; never omit the section."]), ...REPLY].map(step)),
  },
} };
