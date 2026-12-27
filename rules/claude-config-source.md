---
paths:
  - "**/docker-compose.yml"
  - "**/docker-compose.yaml"
  - "**/docker-compose.*.yml"
  - "**/docker-compose.*.yaml"
  - "**/compose.yml"
  - "**/compose.yaml"
  - "**/Dockerfile"
  - "**/Dockerfile.*"
  - "**/.env"
  - "**/.env.*"
---

# Docker Compose: Applying Changes

After changing a Docker-managed service, always tell the user the exact command to apply it.

## Command selection

| What changed | Command |
|---|---|
| Source code, Dockerfile, or files copied at build time | `docker compose up -d --build <service>` |
| `docker-compose.yml` or config mounted through the service's `volumes:` | `docker compose up -d <service>` |
| `.env` values referenced by `environment:` | `docker compose up -d --force-recreate <service>` |

When in doubt, use `--build`.
When only `.env` changed, always use `--force-recreate`, because plain `up -d` may keep the old environment.

**Never use `docker restart`** — it does not reload `.env`, config, or compose changes.
