"use strict";
// Fixture of tests/bin/feature-3342-dispatch-unreviewed.sh. Not a test on its own.
//   fixture.js final <out.json> <verdict> <target|-> <body file|-> <manifest file|->   (title on stdin)
//   fixture.js approve <sid> <final.json>
// `final` writes what `issue-review settle` writes when nobody answered; `approve` lets the three real
// approval hooks record the pick of the "file it without a review" dialog for exactly those bytes.
// The caller pins WORKFLOW_STATE_DIR and WORKFLOW_PLANS_DIR.
const crypto = require("node:crypto");
const fs = require("node:fs");

const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
const shaOfFile = (file) => sha(fs.readFileSync(file));

function final(out, verdict, target, body, manifest) {
  const title = fs.readFileSync(0, "utf8");
  const bulk = manifest !== "-";
  const rows = bulk ? fs.readFileSync(manifest, "utf8").split("\n").filter(Boolean).length : null;
  fs.writeFileSync(out, `${JSON.stringify({
    schema_version: 3, verdict, same_fix: false, target: target === "-" ? null : Number(target), children: [], related: [],
    reason: out, relations_mode: "unavailable", relation_errors: [], candidates: [], target_repo: "example-owner/example-repo",
    survey: { verdict }, review: { status: "invalid", detail: "no reviewer answered" },
    filing_content: {
      title_sha256: bulk ? null : sha(title), body_sha256: bulk ? null : shaOfFile(body),
      manifest_sha256: bulk ? shaOfFile(manifest) : null, manifest_rows: rows,
    },
  })}\n`);
}

function approve(sid, file) {
  const W = require("../../hooks/feature-3329-filing/world");
  try {
    W.ask(sid, { ...W.confirmGate("a finding"), unreviewed_sha256: shaOfFile(file) }, "File it");
  } finally {
    W.cleanup();
  }
}

const [command, ...args] = process.argv.slice(2);
({ final, approve })[command](...args);
