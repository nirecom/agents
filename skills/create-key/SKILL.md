---
name: create-key
description: Generate a URL-safe password or opaque secret key for connection URLs and config files
context: fork
---

## Connection URL Passwords

Use a URL-safe password in a connection URL (DATABASE_URL, REDIS_URL, etc.).
Never embed unencoded standard base64 (`+/=`).

- `hex` (recommended)
  - Linux/macOS: `openssl rand -hex 32`
  - PowerShell: `-join ((1..32)|%{'{0:x2}' -f (Get-Random -Max 256)})`
- `base64url`: standard base64 with `+` → `-`, `/` → `_`, every `=` dropped.
  - Give the user this as one command, never run it yourself.
- Any other string: percent-encode it before embedding.

Prefer providing separate `POSTGRES_PASSWORD` / `POSTGRES_USER` / `POSTGRES_HOST` variables alongside the composed URL.

## Opaque Secrets

For secrets not embedded in a URL (JWT secret, salt, etc.), use `openssl rand -base64 32` or `openssl rand -hex 32`.

## Handling and Storage

- Prefer presenting the generation command for the user to run.
  - A secret shown in chat persists in logs.
- Prefer a secret manager (1Password CLI, Docker secrets, etc.).
- If you must present the value: development secrets only, never production.
- Remind the user to store the value in a password manager.
- Warn that worktree deletion can silently destroy dotenv files holding the only copy.
