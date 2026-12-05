"use strict";
// Private cases of tests/bin/fix-2748-orphan-progress-migration-failure.js: M5/M17/M18/M26/M27 (CAS, crash and
// I/O failure injected into index.js in-process through run(argv, hooks)). They run last.

const { caseBegin, caseEnd } = require("../../lib/harness");
const { test } = require("node:test");
const { noNewFailures } = require("../../lib/case-verdict");
const fs = require("fs");
const { M, planLines, samePath, failureCount } = require("../fix-2748-orphan-progress-migration/shared");
const { PLANS, check, show, cli, why, runIndex, progressOf, planOf, read, pinnedSid } = M;
const { section, count, setup } = M;

async function m5() {
  const { firstSid, downstreamSid } = setup("m5");
  const sidecarBefore = pinnedSid(downstreamSid);
  const edit = "- m5 concurrent edit\n";
  let hooked = false;
  const res = await runIndex(["--apply"], {
    beforeCommit: (info) => {
      if (!info || info.firstSid !== firstSid) return;
      hooked = true;
      fs.appendFileSync(info.firstPath, edit);
    },
  });
  const pre = () => res.unavailable || null;
  check("M5: the beforeCommit hook ran with { firstSid, firstPath }", () => pre() || (hooked ? undefined : `hook not called; error=${show(res.error && res.error.message)}`));
  check("M5: the session chain fails and run exits 1", () => pre() || (res.code === 1 && (res.written.includes(downstreamSid) || res.written.includes(firstSid)) ? undefined : `exit=${show(res.code)} out=${show(res.written)}`));
  check("M5: the first generation keeps the concurrent write", () => pre() || (read(progressOf(firstSid)) === M.firstText(firstSid) + edit ? undefined : `first=${show(read(progressOf(firstSid)))}`));
  check("M5: the orphan progress file and sidecar are unchanged", () => pre() || (read(progressOf(downstreamSid)) === M.downstreamText(downstreamSid) && pinnedSid(downstreamSid) === sidecarBefore
    ? undefined : `root_sid=${show(pinnedSid(downstreamSid))}`));
}

async function m17() {
  const { firstSid, downstreamSid } = setup("m17", { downstreamPlans: { detail: "m17 detail\n" } });
  let reached = 0;
  const res = await runIndex(["--apply"], { beforeRename: () => { reached += 1; throw new Error("m17 crash before rename"); } });
  const pre = () => res.unavailable || null;
  const mid = read(progressOf(firstSid));
  check("M17: the injected first run reached beforeRename and exits 1", () => pre() || (reached === 1 && res.code === 1 ? undefined : `reached=${reached} exit=${show(res.code)} error=${show(res.error && res.error.message)}`));
  check("M17: before the re-run the first_session_id progress file is already merged (facts and <first>-detail.md line)", () => pre()
    || ((section(mid, "### User decisions") || []).includes("- downstream decision") && planLines(mid).some((l) => l.startsWith("- detail:") && l.includes(`${firstSid}-detail.md`))
      ? undefined : `first=${show(mid)}`));
  check("M17: before the re-run the plan keeps its session-downstream name, the orphan is intact and the sidecar is still self-pinned", () => pre()
    || (read(planOf(downstreamSid, "detail")) === "m17 detail\n" && !fs.existsSync(planOf(firstSid, "detail"))
      && read(progressOf(downstreamSid)) === M.downstreamText(downstreamSid) && pinnedSid(downstreamSid) === downstreamSid
      ? undefined : `downstream detail=${fs.existsSync(planOf(downstreamSid, "detail"))} first detail=${fs.existsSync(planOf(firstSid, "detail"))} root_sid=${show(pinnedSid(downstreamSid))}`));
  const again = cli(["--apply", "--include-active"]);
  const out = read(progressOf(firstSid));
  check("M17: the re-run after a crash before rename exits 0", () => pre() || (again.status === 0 ? undefined : why(again)));
  check("M17: the first generation's detail line names <first>-detail.md", () => pre() || (planLines(out).some((l) => l.startsWith("- detail:") && l.includes(`${firstSid}-detail.md`))
    ? undefined : `Plan files=${show(planLines(out))}`));
  check("M17: the plan is renamed and the orphan progress file is gone", () => pre() || (read(planOf(firstSid, "detail")) === "m17 detail\n" && !fs.existsSync(planOf(downstreamSid, "detail"))
    && !fs.existsSync(progressOf(downstreamSid)) ? undefined : `first detail=${show(read(planOf(firstSid, "detail")))} orphan=${fs.existsSync(progressOf(downstreamSid))}`));
}

async function m18() {
  const { firstSid, downstreamSid } = setup("m18");
  const late = "- m18 late note\n";
  let hooked = false;
  const res = await runIndex(["--apply"], {
    beforeDelete: () => {
      if (hooked) return;
      hooked = true;
      fs.appendFileSync(progressOf(downstreamSid), late);
    },
  });
  const pre = () => res.unavailable || null;
  check("M18: an orphan written after the merge is not deleted and run exits 1", () => pre() || (hooked && res.code === 1 && read(progressOf(downstreamSid)) === M.downstreamText(downstreamSid) + late
    ? undefined : `hooked=${hooked} exit=${show(res.code)} error=${show(res.error && res.error.message)}`));
  const again = cli(["--apply", "--include-active"]);
  check("M18: the re-run merges the late record and deletes the orphan", () => pre() || (again.status === 0 && (section(read(progressOf(firstSid)), "### Extra notes") || []).includes("- m18 late note")
    && !fs.existsSync(progressOf(downstreamSid)) ? undefined : `${why(again)} first=${show(read(progressOf(firstSid)))}`));
}

// M26: an I/O failure injected at each write point exits 1, keeps the orphan progress file intact, and a re-run finishes.
async function m26() {
  for (const hook of ["beforeCommit", "beforeRename", "beforeDelete"]) {
    const sids = setup(`m26-${hook.toLowerCase()}`);
    const orphanBefore = read(progressOf(sids.downstreamSid));
    const firstBefore = read(progressOf(sids.firstSid));
    const fail = () => { throw Object.assign(new Error(`m26 injected EIO at ${hook}`), { code: "EIO" }); };
    const res = await runIndex(["--apply"], { [hook]: fail });
    const pre = () => res.unavailable || null;
    check(`M26 ${hook}: the I/O failure makes run exit 1`, () => pre() || (res.code === 1 ? undefined : `exit=${show(res.code)} error=${show(res.error && res.error.message)} out=${show(res.written)}`));
    check(`M26 ${hook}: the orphan progress file is preserved intact`, () => pre() || (read(progressOf(sids.downstreamSid)) === orphanBefore ? undefined : `orphan=${show(read(progressOf(sids.downstreamSid)))}`));
    if (hook === "beforeCommit") {
      check(`M26 ${hook}: the first_session_id progress file is unchanged`, () => pre() || (read(progressOf(sids.firstSid)) === firstBefore ? undefined : `first=${show(read(progressOf(sids.firstSid)))}`));
    }
    const again = cli(["--apply", "--include-active"]);
    const out = read(progressOf(sids.firstSid));
    check(`M26 ${hook}: the re-run exits 0, merges each downstream bullet once and deletes the orphan progress file`, () => pre() || (again.status === 0
      && ["- downstream decision\n", "- downstream deviation\n", "- downstream extra\n"].every((b) => count(out, b) === 1) && !fs.existsSync(progressOf(sids.downstreamSid))
      && pinnedSid(sids.downstreamSid) === sids.firstSid ? undefined : `${why(again)} first=${show(out)}`));
  }
}

// M27: the same failure at the real fs layer — the fs call of each phase is stubbed to throw for its one target path.
async function m27() {
  const rows = [
    { name: "commit-tmp-write", fn: "writeFileSync", code: "EPERM", target: () => (p) => String(p).endsWith(".migrating.tmp"), firstKept: true },
    { name: "commit-rename", fn: "renameSync", code: "EACCES", target: (s) => (from, to) => samePath(to, progressOf(s.firstSid)), firstKept: true },
    { name: "plan-rename", fn: "renameSync", code: "EACCES", target: (s) => (from) => samePath(from, planOf(s.downstreamSid, "detail")), firstKept: false },
    { name: "orphan-unlink", fn: "unlinkSync", code: "EPERM", target: (s) => (p) => samePath(p, progressOf(s.downstreamSid)), firstKept: false },
  ];
  for (const { name, fn, code, target, firstKept } of rows) {
    const sids = setup(`m27-${name}`, { downstreamPlans: { detail: `m27 ${name} detail\n` } });
    const orphanBefore = read(progressOf(sids.downstreamSid));
    const firstBefore = read(progressOf(sids.firstSid));
    const hits = target(sids);
    const real = fs[fn];
    let thrown = 0;
    fs[fn] = function stubbed(...args) {
      if (hits(...args)) {
        thrown += 1;
        throw Object.assign(new Error(`${code}: m27 injected at ${fn}`), { code });
      }
      return real.apply(fs, args);
    };
    let res;
    try {
      res = await runIndex(["--apply"]);
    } finally {
      fs[fn] = real;
    }
    const pre = () => res.unavailable || null;
    check(`M27 ${name}: a ${code} from fs.${fn} makes run exit 1`, () => pre() || (thrown > 0 && res.code === 1 ? undefined : `thrown=${thrown} exit=${show(res.code)} error=${show(res.error && res.error.message)}`));
    check(`M27 ${name}: the orphan progress file is preserved intact`, () => pre() || (read(progressOf(sids.downstreamSid)) === orphanBefore ? undefined : `orphan=${show(read(progressOf(sids.downstreamSid)))}`));
    if (firstKept) {
      check(`M27 ${name}: the first_session_id progress file is unchanged and no .migrating.tmp file is left`, () => pre() || (read(progressOf(sids.firstSid)) === firstBefore
        && !fs.readdirSync(PLANS).some((n) => n.endsWith(".migrating.tmp")) ? undefined : `first=${show(read(progressOf(sids.firstSid)))} plans=${show(fs.readdirSync(PLANS))}`));
    }
    const again = cli(["--apply", "--include-active"]);
    const out = read(progressOf(sids.firstSid));
    check(`M27 ${name}: the clean re-run exits 0, merges each downstream bullet once, renames the plan and deletes the orphan progress file`, () => pre() || (again.status === 0
      && ["- downstream decision\n", "- downstream deviation\n", "- downstream extra\n"].every((b) => count(out, b) === 1)
      && read(planOf(sids.firstSid, "detail")) === `m27 ${name} detail\n` && !fs.existsSync(planOf(sids.downstreamSid, "detail"))
      && !fs.existsSync(progressOf(sids.downstreamSid)) && pinnedSid(sids.downstreamSid) === sids.firstSid ? undefined : `${why(again)} first=${show(out)}`));
  }
}

caseBegin("cas-aborts-on-concurrent-first-write", "hooks/lib/temporary-migrations/orphan-progress-file/merge.js");
test("cas-aborts-on-concurrent-first-write", () => noNewFailures(failureCount, () => m5().catch((e) => check("M5: harness", () => String(e && e.message)))));
caseEnd();

caseBegin("resume-after-crash-before-rename", "hooks/lib/temporary-migrations/orphan-progress-file/index.js");
test("resume-after-crash-before-rename", () => noNewFailures(failureCount, () => m17().catch((e) => check("M17: harness", () => String(e && e.message)))));
caseEnd();

caseBegin("orphan-written-after-merge-is-kept", "hooks/lib/temporary-migrations/orphan-progress-file/index.js");
test("orphan-written-after-merge-is-kept", () => noNewFailures(failureCount, () => m18().catch((e) => check("M18: harness", () => String(e && e.message)))));
caseEnd();

caseBegin("io-failure-during-merge-keeps-orphan", "hooks/lib/temporary-migrations/orphan-progress-file/index.js");
test("io-failure-during-merge-keeps-orphan", () => noNewFailures(failureCount, () => m26().catch((e) => check("M26: harness", () => String(e && e.message)))));
caseEnd();

caseBegin("fs-layer-failure-during-merge-keeps-orphan", "hooks/lib/temporary-migrations/orphan-progress-file/index.js");
test("fs-layer-failure-during-merge-keeps-orphan", () => noNewFailures(failureCount, () => m27().catch((e) => check("M27: harness", () => String(e && e.message)))));
caseEnd();
