---
paths:
  - "**/*.js"
  - "**/*.ts"
  - "**/*.mjs"
  - "**/*.cjs"
  - "**/package.json"
  - "**/.nvmrc"
  - "**/.node-version"
---

## Node.js

- Never install Node.js directly.
  Use a version manager:
  - Windows: `fnm` (`.node-version`)
  - WSL2 / macOS / Linux: `nvm` (`.nvmrc`)

### Review-relevant invariants

- Match the surrounding module system; never mix CommonJS and ESM within one package.
- `const` by default; `let` only for reassignment; never `var`.
- `===`/`!==`; never `==`/`!=` except the deliberate `x == null`.
- Prefer small, focused modules.

#### Windows: POSIX path normalization

- Normalize paths from `toolInput.cwd`, env vars, and CLI args with `toWindowsPath` before every file or process API call: the Git Bash form `/<drive>/...` fails there with ENOENT.
- Apply it at every call site that accepts the same path input class.

#### TypeScript-specific

- Enable `strict` mode in `tsconfig.json`.
- Use `unknown` instead of `any`; narrow with type guards.
