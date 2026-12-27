> Notation file of `skills/_shared/test-design/case-markers.md` (common rules there). Read it when writing or editing a `.Tests.ps1` test.

# Case markers in Pester tests

## Helper library

- Load line: `. (Join-Path $PSScriptRoot '..' 'lib' 'harness.ps1')`.
- Place it inside a top-level `BeforeAll`, never at file top level, on a line of its own that starts with the dot.
- Call a helper function only at run time, inside `It` or `BeforeAll`.
- Call `Skip-HarnessUnlessTL3` as the first statement of an `It`, never in an `It`'s `-Skip:` argument.
- Wrap a known failure in `Invoke-HarnessKnownFailure -Because '<why>' -ScriptBlock { ... }`.

## Notation

- A case is a top-level `Describe`, not one inside `if`, a function, or another block; its name is the case name.
- Give every top-level `Describe` one tag `-Tag 'target:<path>'`; other tags may sit beside it.
- Write the `Describe` name and every tag as a string constant, never a variable or an expression.
- Never put a `target:` tag on a nested `Describe` or a `Context`.
- The range runs from the `Describe` line to its closing brace.

## Malformed reasons

| Reason | Cause |
|---|---|
| `grammar` | The file does not parse |
| `constant` | A `Describe` name or a tag that is not a string constant |
| `duplicate-target` | Two `target:` tags on one `Describe` |
| `target` | A target that breaks the common path rule |
| `missing-target` | A top-level `Describe` without a target beside one that has it |
| `nested-target` | A `target:` tag below the top level, or on any `Context` |

## Example

`Describe 'missing header blocks' -Tag 'target:install/win/setup.ps1' { ... }` at top level.
