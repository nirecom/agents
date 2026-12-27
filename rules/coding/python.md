---
paths:
  - "**/*.py"
  - "**/pyproject.toml"
  - "**/uv.lock"
  - "**/requirements.txt"
  - "**/setup.py"
  - "**/setup.cfg"
---

## Python

- Never run bare `python`, `python3`, or `pip`; use `uv`.
- One-off scripts: `uv run script.py`
- Dependencies: `uv pip install` or `uv add`

### Review-relevant invariants

- PEP 8 naming: `snake_case` functions/variables, `PascalCase` classes, `UPPER_SNAKE_CASE` module-level constants.
- Name a specific exception type in `except`.
  - Bare `except:` is discouraged except in top-level boundary handlers.
- Type hints: `list[int]`, `X | None` — not `List[int]`, `Optional[X]`.
- No mutable default arguments; use `None` and assign inside the function body.
- No star imports.
- Prefer f-strings over `%-format` / `.format()`.
- Use `pathlib.Path` over `os.path`.
- Docstrings on public callables: encouraged, not mandatory.
