#!/usr/bin/env node
"use strict";
// tests/feature-1643-worker-dispatch-lib/argv-measure.js — measurement script, not a test (#2687 C5-3).
// Tests: bin/worker-dispatch/capability.js, bin/worker-dispatch/workers/test-runner.js
// Tags: TL2, bin, worker-dispatch, measurement, scope:issue-specific
// Finds T, the largest upper-bound sum of test_args (L+1 plain, 2L+3 with a blank, tab or '"') that
// still launches, by calling the same spawn the test-runner worker uses — bash <run-all.sh> plus the
// lead args, shell:false — directly, below the dispatcher's own budget check. Prints T and the
// budget B it implies. Run once by hand on Windows: node tests/feature-1643-worker-dispatch-lib/argv-measure.js
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const LEAD = ["--deadline", "21595", "--lanes", "1024"];
const QUOTED_LEN = 40;
const cost = (s) => (/[ \t"]/.test(s) ? 2 * s.length + 3 : s.length + 1);
const QUOTED = `q "${'"'.repeat(QUOTED_LEN - 3)}`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "argv-measure-"));
const countFile = path.join(tmp, "argc.txt").replace(/\\/g, "/");
const runAll = path.join(tmp, "run-all.sh").replace(/\\/g, "/");
fs.writeFileSync(runAll, `#!/usr/bin/env bash\nprintf '%s\\n' "$#" > '${countFile}'\nexit 0\n`);

// launches(args) — true when bash started and the script saw every argument.
function launches(args) {
  fs.rmSync(countFile, { force: true });
  const r = spawnSync("bash", [runAll, ...LEAD, ...args], { shell: false, windowsHide: true, timeout: 60000 });
  if (r.error || r.status !== 0 || !fs.existsSync(countFile)) return false;
  return fs.readFileSync(countFile, "utf8").trim() === String(args.length + LEAD.length);
}

// largest(lo, hi, ok) — the largest x in [lo, hi] with ok(x), given ok(lo) and monotonic ok.
function largest(lo, hi, ok) {
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ok(mid)) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

try {
  const quoted = (n) => Array(n).fill(QUOTED);
  // 600 quoted elements are ~50k upper-bound characters, past the 32,767 Windows limit.
  const n = largest(0, 600, (x) => launches(quoted(x)));
  // One plain tail element refines T below the quoted element's step.
  const tail = largest(0, cost(QUOTED), (len) => len === 0 || launches([...quoted(n), "t".repeat(len)]));
  const T = n * cost(QUOTED) + (tail === 0 ? 0 : tail + 1);
  const B = T >= 31297 ? 30000 : Math.floor((T - 1297) / 1000) * 1000;
  process.stdout.write(`platform=${process.platform} quoted_elements=${n} tail_len=${tail}\nT=${T}\nB=${B}\n`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
