"use strict";
// Child driver for the #3275 golden test: loads workflow-init's directive.js and makes one call.
// argv: <directive.js path> <JSON {fn: "emitDone" | "emitAskUser" | "emitBlocked", args: [...]}>

const [modPath, json] = process.argv.slice(2);
const m = require(modPath);
const c = JSON.parse(json);
m[c.fn](...c.args);
