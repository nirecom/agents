> Notation file of `skills/_shared/test-design/case-markers.md` (common rules there). Read it when writing or editing a `test_*.py` test.

# Case markers in pytest tests

## Helper library

- Path line: `sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))`.
- Load line: `import harness  # noqa: E402` (or `from harness import <name>`), on a line of its own after the path line.
- Place both at module top, before the first `@pytest.mark.target`.
- Call `harness.require_tl3()` as the first statement of a test that needs the real environment.
- Write a known failure as `@pytest.mark.xfail(strict=True)`.

## Notation

- A case is a module-level `test_*` function (sync or async) or a module-level `Test*` class; its name is the case name.
- Decorate every case with `@pytest.mark.target("<path>")`, spelled with the `pytest.` prefix.
- Pass exactly one positional string literal and no keyword argument.
- Never put the mark on a method, a nested function, a fixture, or a helper.
- Never use a `pytestmark` variable or add the mark at run time; the reader does not see it.
- The range runs from the first decorator line to the last body line.

## Malformed reasons

| Reason | Cause |
|---|---|
| `grammar` | The file does not parse |
| `constant` | A mark that is not a call with one string literal |
| `duplicate-target` | Two target marks on one case |
| `target` | A target that breaks the common path rule |
| `missing-target` | A module-level case without the mark beside one that has it |
| `nested-target` | The mark below module level or on a definition that is not a case |

## Example

`@pytest.mark.target("bin/normalize-harness-position.py")` at column 0, `def test_missing_header_blocks():` on the next line.
