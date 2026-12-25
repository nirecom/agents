"use strict";
// Used by tests/bin/feature-2929-mcp-fs-codegraph.js: a fake codegraph command in npm shim shape and a
// minimal index that bin/codegraph-lifecycle/index-health.js classifies as valid.
const fs = require("node:fs");
const path = require("node:path");

// The target replays behavior.json ({ stdout, stderr, exit, sleepMs }) and appends each launch to calls.jsonl.
const TARGET = `
const fs = require("fs"), path = require("path");
const b = JSON.parse(fs.readFileSync(path.join(__dirname, "behavior.json"), "utf8"));
const env = {};
for (const k of ["CODEGRAPH_TELEMETRY", "DO_NOT_TRACK"]) env[k] = process.env[k];
fs.appendFileSync(path.join(__dirname, "calls.jsonl"), JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), env }) + "\\n");
setTimeout(() => {
  fs.writeSync(2, b.stderr || "");
  process.exitCode = b.exit || 0;
  process.stdout.write(b.stdout || "");
}, b.sleepMs || 0);
`;

// installFake(dir) — { env, behave(b), calls(), reset() }; env holds the PATH that finds only the fake.
function installFake(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "codegraph-target.js"), TARGET);
  fs.writeFileSync(path.join(dir, "codegraph.cmd"), '@ECHO off\r\nSETLOCAL\r\nSET dp0=%~dp0\r\n"node" "%dp0%\\codegraph-target.js" %*\r\n');
  const basedir = process.platform === "win32" ? 'basedir=$(dirname "$0")' : "basedir=${0%/*}";
  const node = process.platform === "win32" ? "node" : process.execPath;
  fs.writeFileSync(path.join(dir, "codegraph"), `#!/bin/sh\n${basedir}\nexec "${node}" "$basedir/codegraph-target.js" "$@"\n`, { mode: 0o755 });
  const log = path.join(dir, "calls.jsonl");
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  return {
    env: { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" },
    behave: (b) => fs.writeFileSync(path.join(dir, "behavior.json"), JSON.stringify(b)),
    calls,
    reset: () => fs.rmSync(log, { force: true }),
  };
}

// makeIndex(root, state) — <root>/.codegraph/codegraph.db with the tables and rows of a finished index.
function makeIndex(root, state = "complete") {
  const { DatabaseSync } = require("node:sqlite");
  fs.mkdirSync(path.join(root, ".codegraph"), { recursive: true });
  const db = new DatabaseSync(path.join(root, ".codegraph", "codegraph.db"));
  db.exec(`create table nodes(id text); create table edges(id text); create table files(id text);
    create table project_metadata(key text, value text); create table schema_versions(version int);
    insert into nodes values('n'); insert into schema_versions values(1);
    insert into project_metadata values('index_state', '${state}');`);
  db.close();
}

module.exports = { installFake, makeIndex };
