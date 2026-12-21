"use strict";
// Tests: hooks/workflow-run-tests.js
// Tags: TL2, hooks, run-tests, state-lock, fixture, scope:issue-specific
// `node -r` preload of lock-hook.js (#3113): on the hook's first StateLockTimeoutError it has the
// lock-child.js holder release the lock, waits until it is free, then rethrows the same error.
// The later withStateLock calls therefore succeed, whatever the machine's speed.

const fs = require("fs");
const path = require("path");

const dir = process.env.F3113_LOCK_SIGNAL_DIR;
const RELEASE_WAIT_MS = 30000;
const sig = (name) => path.join(dir, name);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Patched before the hook loads: dispatch-outcome.js destructures withStateLock at require time.
const lock = require("../../../hooks/workflow-state/state-io/state-lock.js");
const original = lock.withStateLock;
let timeouts = 0;

lock.withStateLock = function (...args) {
  try {
    return original(...args);
  } catch (e) {
    if (e instanceof lock.StateLockTimeoutError) {
      timeouts += 1;
      fs.writeFileSync(sig("hook-timeouts"), String(timeouts));
      if (timeouts === 1) {
        fs.writeFileSync(sig("go"), "");
        fs.writeFileSync(sig("release"), "");
        const deadline = Date.now() + RELEASE_WAIT_MS;
        while (!fs.existsSync(sig("released")) && Date.now() < deadline) sleep(10);
      }
    }
    throw e;
  }
};
