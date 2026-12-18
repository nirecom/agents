"use strict";
// Child driver for the #3275 golden test: loads next-step's emit.js and makes one emit() call.
// argv: <emit.js path> <JSON {args: [action, skill, hint, reason, skipHint, gateLine, wait], note}>
// emit() writes the directive to stdout and exits 0 itself.

const [modPath, json] = process.argv.slice(2);
const { emit, setNoteLine } = require(modPath);
const c = JSON.parse(json);
if (c.note) setNoteLine(c.note);
emit(...c.args);
