"use strict";
// The user's final approval before the release (#3331): start -> [tl4] -> echo.
const { line, quoted, cli, need, stop, isObject } = require("./lib/core");
const A = require("./user-verified/approval");

// present(c, s, before): the PR line the turn ends with.
function present(c, s, before = []) {
  const r = cli(A.PR_LINK, ["--session", c.sid]);
  const pr = A.prLineOf(r.out);
  if (!pr) return c.halt("stop", A.NO_PR_LINE, quoted(r.out || r.err, "GUIDANCE"), A.NO_PR_LINE_HINT);
  c.save({ ...s, ready: true });
  return c.go("echo", [...before, ...A.presentation(s, pr)]);
}

function askCategories(c, s, asked) {
  c.save({ ...s, asked });
  const { id, ...texts } = A.QUESTIONS[asked](s);
  if (asked !== "multi") return c.ask(id, "tl4", texts, [], "Pass yes or no.");
  return c.ask(id, "tl4", texts, s.cats.map((x, i) => line(`CATEGORY_${i + 1}`, x.token)),
    "It is one multi-select question; pass `selected` with the category tokens of the chosen options, none for Skip all.");
}

module.exports = { points: {
  start: {
    run(c) {
      const { kv, rc, cats, notes, open } = A.readPreflight(cli(A.PREFLIGHT, ["--session", c.sid]));
      const s = { rc, cats, notes, ready: false };
      c.save(s);
      if (/^web_merge_/.test(kv.PREFLIGHT)) {
        return c.done([line("PREFLIGHT", kv.PREFLIGHT), line("PREFLIGHT_REASON", kv.PREFLIGHT_REASON), line("PR_URL", kv.PR_URL), ...A.noteLines(s), ...A.logSteps(s.cats), A.WEB_MERGE_STEPS],
          "Follow the PREFLIGHT value as /get-release-approval says.");
      }
      if (kv.PREFLIGHT !== "ok" && kv.PREFLIGHT !== "merged_on_web") {
        return c.halt("stop", kv.PREFLIGHT_REASON || `PREFLIGHT=${kv.PREFLIGHT}`, quoted(open, "THIS_PR_OPEN"), "Show the reason and stop without the sentinel.");
      }
      const d = A.decide(kv.RUN_TL4, s);
      return d.ask ? askCategories(c, s, d.ask) : present(c, s, d.before);
    },
  },
  tl4: {
    results: ["yes", "no", "selected"], resultNote: "yes|no for one question, selected for the multi-select",
    input: "json?", inputNote: "JSON {\"selected\": [<category tokens>]}, selected only",
    run(c) {
      const s = c.load();
      need(s.asked, "no question is open; begin again at --at start");
      need((s.asked === "multi") === (c.result === "selected"), `the open question is ${s.asked}; ${c.result} does not answer it`);
      if (s.asked === "gate") {
        if (c.result === "no") stop("the verification gate could not run and the user did not go on");
        return present(c, s);
      }
      if (s.asked === "single") return present(c, s, c.result === "yes" ? [] : A.logSteps(s.cats));
      need(isObject(c.input) && Array.isArray(c.input.selected), "selected needs --input JSON {selected: [...]}");
      const known = new Set(s.cats.map((x) => x.token));
      need(c.input.selected.every((t) => known.has(t)), "selected names a category that was not asked");
      return present(c, s, A.logSteps(s.cats.filter((x) => !c.input.selected.includes(x.token))));
    },
  },
  echo: {
    input: "json", inputNote: "JSON {\"reason\"} in the form /get-release-approval GA-3 gives",
    run(c) {
      const s = c.load();
      need(s.ready === true, "the PR was not presented for approval in this procedure");
      return c.done(A.echoBody(A.reasonOf(c.input)));
    },
  },
} };
