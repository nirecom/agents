"use strict";
// Child driver of launch-cases.js: one launch through the helper against the fake claude at $TL3_FAKE_JS.
// argv: <spawnSyncTl3|spawnTl3>. A refusal is left uncaught, as in a real test, so node exits non-zero.
const cp = require("node:child_process");
require("./fake-claude").redirectClaude(cp, process.env.TL3_FAKE_JS, []);
require("../../lib/tl3-claude.js")[process.argv[2]](["-p", "hi"], { stdio: "ignore" });
