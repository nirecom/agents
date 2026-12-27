"use strict";
// standin.js <case dir> <token> <seconds> — a gh that does not answer: it notes its OS process id in
// <case dir>/started and lives for <seconds>. The token in its command line is how the test finds it.

const fs = require("node:fs");
const path = require("node:path");

const [dir, , seconds] = process.argv.slice(2);
fs.appendFileSync(path.join(dir, "started"), `${process.pid}\n`);
setTimeout(() => {}, Number(seconds) * 1000);
