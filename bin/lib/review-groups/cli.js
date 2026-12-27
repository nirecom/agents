"use strict";
// bin/lib/review-groups/cli.js — what the command lines of this directory share (#3337).
const fs = require("node:fs");
const { toWindowsPath } = require("../review-baseline/git");

class CliError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const usage = (message) => new CliError(2, message);

// parseArgs(argv, required, optional) -> { name: value }; exits 2 through CliError on anything else.
function parseArgs(argv, required, optional = []) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, "");
    if (!argv[i].startsWith("--") || ![...required, ...optional].includes(name)) throw usage(`unknown argument: ${printable(argv[i])}`);
    if (!argv[i + 1]) throw usage(`--${name} requires a value`);
    args[name] = argv[i + 1];
  }
  for (const name of required) if (!(name in args)) throw usage(`--${name} is required`);
  return args;
}

function positive(value, name) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw usage(`--${name} is not a positive number: ${printable(value)}`);
  return Number(value);
}

function readText(file, code) {
  try {
    return fs.readFileSync(toWindowsPath(file), "utf8");
  } catch (e) {
    throw new CliError(code, `cannot read ${printable(file)} (${e.code})`);
  }
}

function readJson(file, code) {
  const text = readText(file, code);
  try {
    return JSON.parse(text);
  } catch {
    throw new CliError(code, `not a JSON file: ${printable(file)}`);
  }
}

function readManifest(file, code) {
  const manifest = readJson(file, code);
  if (!manifest || !Array.isArray(manifest.files) || !Array.isArray(manifest.groups)) throw new CliError(code, `not a manifest: ${printable(file)}`);
  return manifest;
}

function groupOf(manifest, id) {
  const group = manifest.groups.find((g) => g.id === id);
  if (!group) throw usage(`the manifest has no group ${id}`);
  return group;
}

const writeText = (file, text) => fs.writeFileSync(toWindowsPath(file), text);

// printable(text) — a path cannot start a line of its own or turn the direction of the text.
const printable = (text) => String(text).replace(/[\p{Cc}\u2028-\u202e\u2066-\u2069]/gu,
  (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

function runCli(name, main) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${name}: ${e.message}\n`);
    process.exitCode = e.code === 2 ? 2 : 1;
  }
}

module.exports = { CliError, parseArgs, positive, readText, readJson, readManifest, groupOf, writeText, printable, runCli };
