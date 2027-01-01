"use strict";
// The uninstall mark, unreadable requests and their order, for tests/hooks/feature-3383-pm-requests.js (#3383).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./fixture");
const R = require("./shared-record");
const { setup, inCharge, untouched, iso, PML2 } = require("./process-cases");

function guardCases() {
  test("a request older than the uninstall mark is dropped and the mark stays", async () => {
    const { w, h, at } = setup();
    F.writeJson(w.uninstalled, { v: 1, at: iso(at + 1000) });
    await h.reconcile();
    untouched(h, null);
    assert.strictEqual(h.count("register"), 0);
    assert.ok(fs.existsSync(w.uninstalled));
    assert.deepStrictEqual(F.files(w), []);
  });

  test("a request newer than the uninstall mark lifts it and takes the charge", async () => {
    const { w, pm, h, at } = setup();
    F.writeJson(w.uninstalled, { v: 1, at: iso(at - 1000) });
    await h.reconcile();
    inCharge(h, pm, "pml1");
    assert.strictEqual(fs.existsSync(w.uninstalled), false);
  });

  test("remove does not lift the uninstall mark", async () => {
    const { w, h, at } = setup({ pm: { archived: iso(Date.now()) }, req: { op: "remove" }, host: { record: R.mine() } });
    F.writeJson(w.uninstalled, { v: 1, at: iso(at - 1000) });
    await h.reconcile();
    assert.strictEqual(h.record, null);
    assert.ok(fs.existsSync(w.uninstalled));
  });

  for (const [name, text] of [
    ["a file that is not JSON", "{ broken"],
    ["an empty file", ""],
    ["an unknown version", JSON.stringify({ v: 2, op: "init" })],
    ["a request without its op", JSON.stringify({ v: 1, repo: "o/r", pm_id: "pm-a", level: "pml1", at: iso(Date.now()), attempts: 0, last_error: null })],
  ]) {
    test(`${name} is skipped, logged and left as it is, and the next request is handled`, async () => {
      const { w, pm, h } = setup();
      const bad = `${R.T0}-bad.json`;
      F.writeJson(path.join(w.requests, bad), text);
      await h.reconcile();
      inCharge(h, pm, "pml1");
      assert.deepStrictEqual(F.files(w).map((f) => [f.name, f.text]), [[bad, text]]);
      assert.ok(fs.readFileSync(w.log, "utf8").includes(bad), "the log names the skipped file");
    });
  }

  test("requests are handled oldest first: init then promote ends as the promote", async () => {
    const { w, pm, h, at } = setup({ pm: PML2, req: { level: "pml1" } });
    F.putRequest(w, { op: "promote", level: "pml2", pm_id: pm.id, at: iso(at + 1000) });
    await h.reconcile();
    inCharge(h, pm, "pml2");
    assert.strictEqual(h.record.at, iso(at + 1000));
    assert.deepStrictEqual(F.files(w), []);
  });
}

module.exports = { guardCases };
