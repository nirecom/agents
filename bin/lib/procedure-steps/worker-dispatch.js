"use strict";
// One dispatch of a plain-script worker (#3331): start -> publish -> payload -> result (foreground),
// or -> notice -> outcome (test-runner) / status (commit-push) in the background.
const { step, run, line, quoted, tool, q, sentinel, parseKv, need, isObject, isText } = require("./lib/core");

const FOREGROUND_MAX_SECONDS = 570;
const TAIL_LINES = 30;
const inBackground = (i) => i.worker === "commit-push" || (i.worker === "test-runner" && i.timeout_seconds > FOREGROUND_MAX_SECONDS);
const draftOf = (c, s) => `${s.plans}/${c.sid}-worker-${s.worker}${s.seq ? `-${s.seq}` : ""}.draft.json`;
const quotedPath = (p) => (/["$`!\\]/.test(p) ? q(p) : `"${p}"`);
const CONTRACT = [
  step("Read the rendered contract from stdout; it may say `status: failed`."),
  step("Never retry a `status: failed` by loosening the payload: surface the summary and stop."),
];
const rerun = "To re-run, begin again at --at start with a new seq.";

module.exports = { points: {
  start: {
    input: "json", inputNote: "JSON {\"worker\": name, \"dir\": sibling repository (optional), \"timeout_seconds\": N (test-runner), \"seq\": N when this skill already dispatched the same worker}",
    run(c) {
      const i = c.input;
      need(isObject(i) && typeof i.worker === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(i.worker), "worker must be a worker name of hooks/lib/worker-dispatch-registry.js");
      need(i.dir === undefined || isText(i.dir), "dir must be a path");
      need(i.timeout_seconds === undefined || (Number.isFinite(i.timeout_seconds) && i.timeout_seconds > 0), "timeout_seconds must be a positive number");
      need(i.seq === undefined || (Number.isInteger(i.seq) && i.seq > 0), "seq must be a positive integer");
      const kv = parseKv(c.ok("bin/worker-dispatch-paths", ...(i.dir ? [i.dir] : [])));
      need(kv.DISPATCH && kv.TARGET_MAIN_ROOT && kv.PLANS_DIR, "worker-dispatch-paths did not print DISPATCH, TARGET_MAIN_ROOT and PLANS_DIR");
      const state = { worker: i.worker, dispatch: kv.DISPATCH, root: kv.TARGET_MAIN_ROOT, plans: kv.PLANS_DIR, seq: i.seq || 0, background: inBackground(i) };
      c.save(state);
      return c.go("publish", [
        line("DRAFT", draftOf(c, state)), line("TARGET_MAIN_ROOT", state.root), line("PLANS_DIR", state.plans),
        step(`Write the payload JSON of the ${state.worker} worker to DRAFT with the Write tool; its fields and defaults are in hooks/lib/worker-dispatch-registry.js (SSOT).`),
        step("Never put a control path (state/outcome file) in the payload, and never write the payload itself."),
      ], "Dispatch once per repository; for a sibling repository begin again at --at start with its dir.");
    },
  },
  publish: {
    run(c) {
      const s = c.load();
      return c.go("payload", [run(tool("bin/worker-dispatch-payload", { "--session": c.sid, "--worker": s.worker, "--seq": s.seq || undefined, "--draft": draftOf(c, s) }))]);
    },
  },
  payload: {
    input: "text", inputNote: "stdout of worker-dispatch-payload",
    run(c) {
      const s = c.load();
      const { PAYLOAD } = parseKv(c.input);
      need(isText(PAYLOAD), "the output has no PAYLOAD= line, so nothing was published; read its error");
      const dispatch = run(`node ${quotedPath(s.dispatch)} ${s.worker} ${quotedPath(s.root)} ${quotedPath(PAYLOAD.trim())}`);
      if (!s.background) return c.go("result", [dispatch]);
      return c.go("notice", [
        run(sentinel("WORKFLOW_NEXT_STEP_PAUSE", `the ${s.worker} worker runs in the background`)),
        step("Run the next RUN line with run_in_background: true, and wait for its completion notice."),
        dispatch,
      ], "Never use the output file of a background test-runner as evidence of the result.");
    },
  },
  result: {
    results: ["0", "1", "2"], resultNote: "exit code of the dispatch: 0|1|2",
    run(c) {
      const s = c.load();
      if (c.result === "0") return c.done(CONTRACT, rerun);
      if (c.result === "2") return c.halt("stop", "no worker ran: wrong arity, unknown worker name, or TARGET_MAIN_ROOT is not a main worktree");
      const next = { ...s, seq: (s.seq || 1) + 1 };
      c.save(next);
      return c.go("publish", [line("DRAFT", draftOf(c, next)), step("The payload was already dispatched: write it again to the new DRAFT with the Write tool.")]);
    },
  },
  notice: {
    run(c) {
      const s = c.load();
      const resume = run(sentinel("WORKFLOW_NEXT_STEP_RESUME", `the ${s.worker} worker ended`));
      if (s.worker === "commit-push") return c.go("status", [resume, step("Read the output the completion notice points to.")]);
      return c.go("outcome", [resume, run(tool("skills/run-tests/scripts/show-dispatch-outcome.sh", { "--session": c.sid }))], "Run it once, in the foreground.");
    },
  },
  outcome: {
    input: "text", inputNote: "stdout of show-dispatch-outcome.sh",
    run(c) {
      c.load();
      const blocks = c.input.split(/^(?=OUTCOME=)/m).map(parseKv).filter((kv) => kv.OUTCOME);
      const bad = blocks.filter((kv) => kv.OUTCOME !== "present");
      if (blocks.length > 0 && bad.length === 0) {
        return c.done([step("Read every printed block (one per unconsumed dispatch); handle the YAML after its `---` as the contract."), ...CONTRACT], rerun);
      }
      const reasons = blocks.length === 0 ? ["show-dispatch-outcome.sh printed no OUTCOME"] : bad.map((kv) => `${kv.OUTCOME}: ${kv.OUTCOME_REASON || "no reason given"}`);
      return c.done([line("STATUS", "runner-error"), ...reasons.map((r) => line("OUTCOME_REASON", r)),
        step("Surface every OUTCOME_REASON and treat that run as `status: runner-error`."),
        ...(blocks.length > bad.length ? [step("Handle the YAML after the `---` of each block with OUTCOME=present as its contract.")] : [])], rerun);
    },
  },
  status: {
    input: "text", inputNote: "the output of the commit-push worker",
    run(c) {
      c.load();
      if (/^status:\s*\S/m.test(c.input)) return c.done([step("Handle the `status:` / `summary:` / `artifact_path:` lines as the contract."), ...CONTRACT.slice(1)], rerun);
      const tail = c.input.trimEnd().split(/\r?\n/).slice(-TAIL_LINES).join("\n");
      return c.halt("stop", "the commit-push worker printed no status: line", [...quoted(tail, "OUTPUT"), step("Show the OUTPUT lines, and record the outcome as blocked per skills/_shared/commit-push-dispatch.md.")]);
    },
  },
} };
