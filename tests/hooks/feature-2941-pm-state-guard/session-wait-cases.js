"use strict";
// #3228: a tool write whose new text carries a session wait event ("session_wait_) into a state
// file is blocked; the same text into a non-state source file passes. Markers live in the dispatcher.
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function sessionWaitCases({ hook, expect, unchanged, writeT, editT, uFile, tmp }) {
  const SET = '{"kind": "session_wait_set", "refs": [{"repo": "o/r", "number": 1}], "by": "user"}';
  const CLEAR = '{"kind": "session_wait_clear", "by": "user"}';
  const multi = (file, s) => ({ tool_name: "MultiEdit", tool_input: { file_path: file, edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: s }] } });
  const shapes = (file) => [
    ["Write carrying session_wait_set", writeT(file, `{"events": [${SET}]}`)],
    ["Edit carrying session_wait_set", editT(file, SET)],
    ["Edit carrying session_wait_clear", editT(file, CLEAR)],
    ["MultiEdit with one edit carrying session_wait_clear", multi(file, CLEAR)],
  ];
  const src = path.join(tmp, "src", "session-wait.js");
  fs.mkdirSync(path.dirname(src), { recursive: true });

  return {
    blocksStateFile() {
      for (const [what, input] of shapes(uFile)) {
        test(`SW1 ${what} into a state file is blocked and leaves it byte-identical`, () => expect(unchanged(uFile, () => hook(input)), "block"));
      }
    },
    passesSourceFile() {
      for (const [what, input] of shapes(src)) {
        test(`SW2 ${what} into a non-state source file passes`, () => expect(hook(input), "approve"));
      }
    },
  };
};
