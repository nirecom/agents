"use strict";
// Private cases of tests/hooks/feature-2681-config-flag.js (#2508 S1): the value encoding, the
// spec grammar, the config block that runCli({mode:"block"}) writes, and the source field that
// classifyConfigFlag now returns. The parent owns the fixture trees, check() and the .env writer;
// run(ctx) receives them so both files count PASS/FAIL in one place.
// lang-check: ignore -- Unicode encoding samples are functional test data
const { caseBegin, caseEnd } = require("../../lib/harness");
const { test } = require("node:test");
const { noNewFailures } = require("../../lib/case-verdict");
const assert = require("node:assert");

// The ten values S14 names, plus a space and a plain word.
const SAMPLES = ["", "'", '"', ";", "=", "%", "\\", "\n", "$(x)", "日本語é", "a b", "plain-1.2_~"];
const ENC_ALPHABET = /^[A-Za-z0-9._~%-]*$/;

function run(ctx) {
  const { CF, F, check, failures, writeEnv } = ctx;
  const cf = () => CF("real");
  const block = (specs) => F.capture(() => F.need(cf(), "runCli")({ mode: "block", name: specs, repoRoot: "" }));
  const lines = (out) => String(out).replace(/\n+$/, "").split("\n");

caseBegin("value-encoding-round-trip", "hooks/lib/config-flag.js");
test("value-encoding-round-trip", () => noNewFailures(failures, () => {
  for (const v of SAMPLES) {
    check(`enc/dec round trip of ${JSON.stringify(v)}`, () => {
      const e = F.need(cf(), "encodeValue")(v);
      assert.match(e, ENC_ALPHABET);
      assert.doesNotMatch(e, /[\s'";=\\$]/);
      assert.strictEqual(F.need(cf(), "decodeValue")(e), v);
    });
  }
  check("enc of the empty value is the empty string", () => assert.strictEqual(F.need(cf(), "encodeValue")(""), ""));
  check("enc keeps the unreserved set and upper-cases every %XX", () => {
    assert.strictEqual(F.need(cf(), "encodeValue")("aZ0._~-"), "aZ0._~-");
    assert.strictEqual(F.need(cf(), "encodeValue")("a b;\n"), "a%20b%3B%0A");
    assert.strictEqual(F.need(cf(), "encodeValue")("é"), "%C3%A9");
  });
}));
caseEnd();

caseBegin("spec-grammar", "hooks/lib/config-flag.js");
test("spec-grammar", () => noNewFailures(failures, () => {
  const parse = (s) => F.need(cf(), "parseConfigSpecs")(s);
  check("valid spec list parses to one entry per spec", () => {
    const r = parse("SESSION_SYNC=off _A1 B=%27%22%3B%3D%25%5C%0A C=");
    assert.ok(Array.isArray(r), "parseConfigSpecs returns an array");
    assert.strictEqual(r.length, 4);
  });
  for (const bad of ["1ABC", "A-B", "A=%G1", "A=%4", "A=%", "A=x'y", "A=x;y", "A=x\"y", "=x", "A=\u00e9"]) {
    check(`invalid spec ${JSON.stringify(bad)} throws`, () => {
      const p = F.need(cf(), "parseConfigSpecs");
      assert.throws(() => p(bad));
    });
  }
}));
caseEnd();

caseBegin("config-block-format", "hooks/lib/config-flag.js");
test("config-block-format", () => noNewFailures(failures, () => {
  writeEnv("CF_X=on\n");
  F.withEnv({ CF_Y: "a b;c", CF_Z: undefined, CF_W: undefined }, () => {
    check("runCli block: begin, one var line per spec in order, end with the count", () => {
      const r = block("CF_X CF_Y CF_Z=%27x%0A CF_W");
      assert.deepStrictEqual(lines(r.out), [
        "@@config-block v1 begin",
        "var CF_X on =on",
        "var CF_Y unrecognized =a%20b%3Bc",
        "var CF_Z unrecognized =%27x%0A",
        "var CF_W unset =",
        "@@config-block v1 end 4",
      ]);
    });
    check("every default from S14 survives the block unchanged and the six names stay apart", () => {
      const enc = F.need(cf(), "encodeValue");
      const dec = F.need(cf(), "decodeValue");
      const names = SAMPLES.map((_v, i) => `CF_S${i}`);
      const r = block(names.map((n, i) => `${n}=${enc(SAMPLES[i])}`).join(" "));
      const got = lines(r.out).slice(1, -1).map((l) => /^var (\S+) (\S+) =(\S*)$/.exec(l));
      assert.ok(got.every(Boolean), r.out);
      assert.deepStrictEqual(got.map((m) => m[1]), names);
      assert.deepStrictEqual(got.map((m) => dec(m[3])), SAMPLES);
      assert.strictEqual(lines(r.out).pop(), `@@config-block v1 end ${SAMPLES.length}`);
    });
  });
  check("formatConfigBlock(parseConfigSpecs(...)) equals the runCli block", () => {
    const text = F.need(cf(), "formatConfigBlock")(F.need(cf(), "parseConfigSpecs")("CF_X CF_W=on"));
    assert.deepStrictEqual(lines(text), ["@@config-block v1 begin", "var CF_X on =on", "var CF_W on =on", "@@config-block v1 end 2"]);
  });
  writeEnv("");
}));
caseEnd();

caseBegin("classify-source-field", "hooks/lib/config-flag.js");
test("classify-source-field", () => noNewFailures(failures, () => {
  writeEnv("CF_FILE=off\n");
  const classify = F.need(cf(), "classifyConfigFlag");
  F.withEnv({ CF_EXP: "on", CF_FILE: undefined, CF_DEF: undefined }, () => {
    check("export -> source export", () => assert.strictEqual(classify("CF_EXP", "").source, "export"));
    check(".env -> source env-file", () => assert.strictEqual(classify("CF_FILE", "").source, "env-file"));
    check("default -> source default", () => assert.strictEqual(classify("CF_DEF", "on").source, "default"));
  });
  writeEnv("");
}));
caseEnd();

caseBegin("block-mode-stderr-quiet-with-env-file", "hooks/lib/config-flag.js");
test("block-mode-stderr-quiet-with-env-file", () => noNewFailures(failures, () => {
  writeEnv("");
  F.withEnv({ CF_DEF: undefined }, () => {
    check("AGENTS_MAIN_ROOT has a .env: block mode writes no provenance line (provenance default)", () => {
      const r = block("CF_DEF=on");
      assert.deepStrictEqual(lines(r.out), ["@@config-block v1 begin", "var CF_DEF on =on", "@@config-block v1 end 1"]);
      assert.strictEqual(r.err, "");
    });
    check("provenance:false is accepted and changes nothing on stdout", () => {
      const r = F.capture(() => F.need(cf(), "runCli")({ mode: "block", name: "CF_DEF=on", repoRoot: "", provenance: false }));
      assert.match(r.out, /^@@config-block v1 begin\n/);
      assert.strictEqual(r.out, block("CF_DEF=on").out);
      assert.strictEqual(r.err, "");
    });
  });
}));
caseEnd();
}

module.exports = { run };
