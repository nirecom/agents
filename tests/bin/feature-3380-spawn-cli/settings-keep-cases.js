"use strict";
// Cases of ../feature-3380-spawn-cli.js (#3334): an open handover ticket keeps the settings file its upstream is
// restarted with. Registered through the entry only.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { assertStarted, P } = require("./fixture");

const HOUR = 3600e3;
const ATTACH = "a0a0a0a0";

// ended(W) -> a launch whose session has ended, a later start per at(hours), and the ticket that names the launch.
function ended(W) {
  const c = W.fresh();
  let issue = 100;
  c.control({ id: ATTACH });
  assertStarted(c.wf(["1"]));
  const file = c.only().settingsPath;
  const launchId = path.basename(file, ".settings.json");
  c.backgroundRecord(ATTACH, "stopped");
  const dir = path.join(c.home, ".agents", "session-handover");
  const id = P.uuid(0x3334);
  const ticket = path.join(dir, `${id}.json`);
  const marker = path.join(dir, `${id}.open`);
  fs.mkdirSync(dir, { recursive: true });
  const write = (launch) => {
    const until = new Date(Date.now() + 300e3).toISOString();
    fs.writeFileSync(marker, "");
    fs.writeFileSync(ticket, JSON.stringify({ schema: 1, ticket_id: id, signal: "compactions", session_type: "workflow", status: "issued", stage: "issued",
      upstream: { sid: P.uuid(1), launch_id: launch, attach_id: ATTACH, cwd: W.proj, checkout: W.proj, next_step: "docs" }, downstream: {},
      deadlines: { ready: until, stopped: until, established: until }, stop: {}, restore: {}, restart: { count: 0, copies: [] }, post: {} }));
  };
  const at = (hours) => { c.control({}); assertStarted(c.wf([String(issue += 1)], { clockMs: hours * HOUR }), `at ${hours} h`); return fs.existsSync(file); };
  return { c, launchId, ticket, marker, write, at };
}

function keep(W) {
  test("the file of an open ticket's upstream is kept, and its 120 h begin when the marker goes", () => {
    const e = ended(W);
    e.write(e.launchId);
    for (const h of [1, 130, 300]) assert.ok(e.at(h), `removed at ${h} h`);
    assert.ok(!fs.existsSync(path.join(e.c.spawnDir, `${e.launchId}.ended`)), "the end is still being measured");
    fs.rmSync(e.marker);
    assert.ok(e.at(301), "removed at once");
    assert.ok(e.at(420), "removed within 120 h of the marker");
    assert.ok(!e.at(422), "never removed");
  });
  test("the file of another launch goes as before", () => {
    const e = ended(W);
    e.write(P.uuid(2));
    assert.ok(e.at(1));
    assert.ok(!e.at(122));
  });
  test("a marked ticket that cannot be read holds every file", () => {
    const e = ended(W);
    e.write(e.launchId);
    fs.writeFileSync(e.ticket, "{");
    assert.ok(e.at(1) && e.at(130));
    fs.rmSync(e.marker);
    e.at(131);
    assert.ok(!e.at(260), "never removed");
  });
}

module.exports = { keep };
