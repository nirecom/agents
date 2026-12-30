# Displaying a CLI Body

Applies to every CLI whose first stdout line is `RESULT=`.
Run the same command again as each result directs, until it prints `RESULT=BODY` or `RESULT=NONE`.

- `RESULT=TRANSLATE` or `RESULT=MISSING`:
  1. Translate every listed item, and only those.
  2. Write them to `<PLANS_DIR>/<session-id>-display-translations-<name>.draft.json` with the Write tool.
     - Form: `{"draft": "<DRAFT value>", "items": {"<number>": "<translation>"}}`.
  3. Run the same command again with `--translations <that path>`.
- `RESULT=BODY`: take the text after `---` as the body.
  - `STATUS` tells whether the user has seen it.
- `RESULT=NONE`: there is nothing to display.

When told to show a body:
- Write it into your last assistant message as-is: no summary, reordering, rewrapping or omission.
- Never leave it only in the tool result.
- Call no tool after it; end the turn.
