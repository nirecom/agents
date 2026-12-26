"use strict";
// The `ACTION=` block that ends begin, ingest, present and decide (#2708): what SKILL.md does next.
// NEXT= and COMMAND= hold one standalone command that works from any directory.

const path = require("node:path");
const { print, slashed } = require("./context");

const PIPELINE = slashed(path.resolve(__dirname, "../pipeline.js"));
const CLOSE_BATCH = slashed(path.resolve(__dirname, "../close-batch.sh"));

const shellWord = (word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`);

function command({ repo, repoRoot, session, storeDir }, words) {
  const shared = ["--repo", repo, "--repo-root", repoRoot, "--session", session, ...(storeDir ? ["--store-dir", storeDir] : [])];
  return [...words, ...shared].map(shellWord).join(" ");
}

function dispatch(ctx, { id, batches }) {
  print("ACTION=dispatch");
  print(`SURVEY=${id}`);
  for (const { k, batch, result } of batches) print(`DISPATCH=${k}\t${batch}\t${result}`);
  print(`NEXT=${command(ctx, ["node", PIPELINE, "ingest", "--survey", id])}`);
}

function ask(ctx, { token, questions }) {
  print("ACTION=ask");
  print(`TOKEN=${token}`);
  for (const { category, numbers } of questions) print(`QUESTION: category=${category} numbers=${numbers.join(" ")}`);
  print(`NEXT=${command(ctx, ["node", PIPELINE, "decide", "--token", token])}`);
}

function execute(ctx) {
  print("ACTION=execute");
  print(`COMMAND=${command(ctx, ["bash", CLOSE_BATCH])}`);
}

function done(reason) {
  print("ACTION=done");
  print(`REASON=${reason}`);
}

module.exports = { dispatch, ask, execute, done };
