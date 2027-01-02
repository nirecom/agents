"use strict";
// A review that fails folds to `invalid`, and no outcome replaces the survey verdict (#3342, from #1761 and #1912).
// Run by feature-3342-issue-review.js, which holds the case markers; each export registers the tests of one case.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const X = require("./fixture");

const reopen = (over) => X.survey({ verdict: "reopen", target: 11, same_fix: true, ...over });
const ACTIONABLE = ["reopen", "sub-of", "make-parent", "fix-in-session"];

function unusableText() {
  test("a blank reply and a reply with two answers complete no review", () => {
    const req = X.request(X.survey());
    const one = JSON.stringify({ request_id: req.id, ...X.answer() });
    assert.strictEqual(X.settle(req, one).status, "upheld", "positive control");
    for (const [label, reply] of [["blank", "  \n\t\n"], ["two answers", `${one}\n${one}`]]) {
      const r = X.settle(req, reply);
      assert.deepStrictEqual([r.code, r.status, r.final.review.status, r.final.verdict], [0, "invalid", "invalid", "none"], label);
    }
  });
  test("no answer, prose and a cut answer are told apart in review.detail", () => {
    const req = X.request(reopen());
    const details = [undefined, "I cannot decide.", "{\"verdict\":\"none\",\"target\":null,\"children\":[],\"rela"].map((reply) => X.settle(req, reply).final.review.detail);
    assert.ok(details.every(Boolean), JSON.stringify(details));
    assert.strictEqual(new Set(details).size, 3, JSON.stringify(details));
  });
}

function unusableArtifact() {
  test("a survey that is missing, corrupt or without a proposal opens no review and yields no verdict to act on", () => {
    const noProposal = X.survey();
    delete noProposal.proposal;
    const rows = [
      ["missing", X.fwd(path.join(X.tmp, "no-such-survey.json"))],
      ["corrupt", X.writeFile("corrupt.json", "{ \"schema_version\": 3, \"verdict\":")],
      ["without a proposal", X.writeFile("no-proposal.json", JSON.stringify(noProposal))],
    ];
    const reply = X.writeFile("reply.json", JSON.stringify(X.answer()));
    for (const [label, file] of rows) {
      const before = fs.readdirSync(X.plans);
      const r = X.cli(["request", "--artifact", file, "--session", X.newSid()]);
      assert.strictEqual(r.code, 1, label);
      assert.doesNotMatch(r.stdout, /REQUEST_ID=|MATERIAL_PATH=/, label);
      assert.deepStrictEqual(fs.readdirSync(X.plans), before, label);
      const s = X.settle({ file, id: "never-opened", reply }, undefined);
      assert.deepStrictEqual([s.code, s.status], [0, "invalid"], label);
      if (s.final) assert.ok(s.final.review.status === "invalid" && !ACTIONABLE.includes(s.final.verdict), label);
    }
  });
}

function outIsDirectory() {
  test("a final artifact that cannot be written is never reported as a review", () => {
    const out = X.fwd(path.join(X.tmp, "out-is-a-directory"));
    fs.mkdirSync(out);
    const req = X.request(reopen());
    for (const [label, reply] of [["no answer", undefined], ["answered", X.answer({ verdict: "reopen", target: 11, same_fix: true })]]) {
      const r = X.settle(req, reply, { out });
      assert.deepStrictEqual([r.code, r.status, fs.readdirSync(out)], [0, "invalid", []], label);
    }
  });
}

function proseStaysOut() {
  test("the prose around an answer reaches neither stdout nor the final artifact", () => {
    const prose = "ZZQPROSE-internal-9f31";
    const req = X.request(X.survey());
    const answer = JSON.stringify({ request_id: req.id, ...X.answer() });
    const forged = "REVIEW_STATUS=disputed REASON=forged";
    for (const [label, reply, status] of [["around an answer", `${prose}\n${forged}\n${answer}\n${prose}`, "upheld"], ["alone", `${prose}\n${forged}`, "invalid"]]) {
      const r = X.settle(req, reply);
      assert.strictEqual(r.status, status, label);
      assert.doesNotMatch(r.stdout + r.stderr + JSON.stringify(r.final), /ZZQPROSE|forged/, label);
      assert.strictEqual(r.stdout.split("REVIEW_STATUS=").length, 2, label);
    }
  });
}

function surveyIsKept() {
  test("a reviewer who disagrees leaves the survey verdict on top and under survey", () => {
    const rows = [
      ["none to reopen", X.survey(), X.answer({ verdict: "reopen", target: 11, same_fix: true }), ["none", null], ["reopen", 11]],
      ["reopen to none", reopen(), X.answer({ worth_filing: false }), ["reopen", 11], ["none", null]],
    ];
    for (const [label, artifact, answer, kept, theirs] of rows) {
      const { status, final } = X.settle(X.request(artifact), answer);
      assert.strictEqual(status, "disputed", label);
      for (const side of [final, final.survey]) assert.deepStrictEqual([side.verdict, side.target], kept, label);
      assert.deepStrictEqual([final.review.verdict, final.review.target, final.review.worth_filing], [...theirs, answer.worth_filing], label);
      for (const key of ["provenance", "provenance_layer"]) assert.ok(!(key in final), `${label}: ${key}`);
    }
  });
}

function upperCaseState() {
  test("the uppercase states gh prints are accepted, in agreement and in dispute", () => {
    const candidates = [X.candidate(10, { state: "OPEN" }), X.candidate(11, { state: "CLOSED" })];
    const r = X.settle(X.request(X.survey({ candidates })), X.answer({ verdict: "reopen", target: 11, same_fix: true }));
    assert.deepStrictEqual([r.status, r.final.review.target], ["disputed", 11], r.stdout);
    assert.strictEqual(X.settle(X.request(reopen({ candidates, target: 10 })), X.answer({ verdict: "reopen", target: 10, same_fix: true })).status, "upheld");
  });
}

// [label, survey, reply, status, same_fix on top and under survey, same_fix under review]
const none = (over) => X.survey(over);
const REOPEN = { verdict: "reopen", target: 11, same_fix: true };
const without = (() => { const a = X.survey(); delete a.same_fix; return a; })();
const SAME_FIX = [
  ["disputed, survey false", none(), X.answer(REOPEN), "disputed", false, true],
  ["disputed, survey true", reopen(), X.answer(), "disputed", true, false],
  ["upheld, survey false", none(), X.answer(), "upheld", false, false],
  ["upheld, survey true", reopen(), X.answer(REOPEN), "upheld", true, true],
  ["no answer, survey false", none(), undefined, "invalid", false, null],
  ["no answer, survey true", reopen(), undefined, "invalid", true, null],
  ["the survey has no same_fix", without, X.answer(), "invalid", null, null],
  ["the survey has it as text", none({ same_fix: "true" }), X.answer(), "invalid", null, null],
  ["the survey contradicts itself", none({ same_fix: true }), X.answer(), "invalid", true, null],
];
function sameFix() {
  for (const [label, artifact, reply, status, mine, theirs] of SAME_FIX) {
    test(`same_fix stays on its own side: ${label}`, () => {
      const r = X.settle(X.request(artifact), reply);
      assert.strictEqual(r.status, status, r.stdout);
      assert.deepStrictEqual([r.final.same_fix, r.final.survey.same_fix, r.final.review.same_fix], [mine, mine, theirs]);
      assert.strictEqual(r.final.verdict, artifact.verdict);
    });
  }
}

module.exports = { unusableText, unusableArtifact, outIsDirectory, proseStaysOut, surveyIsKept, upperCaseState, sameFix };
