---
title: Installation
description: Run PosterPilot as a single Docker container using the official GHCR image, with Docker Compose examples for macOS and Unraid.
---

PosterPilot runs as a single Docker container. The same multi-arch image
(`amd64` + `arm64`) runs on a Mac, an Unraid server, or anywhere else Docker
runs.

## The official image

The official prebuilt image is published to the GitHub Container Registry:

```sh
docker pull ghcr.io/diegopeixoto/posterpilot:latest
```

Tags follow the releases; `:latest` tracks the most recent release. You can pin a
specific version tag instead if you prefer reproducible upgrades.

## Volumes and ports

One volume matters:

- **`/data`** — persistent app state: the SQLite database, saved settings,
  encrypted-credential key, artwork snapshots/revisions, application backups,
  thumbnail cache, and rotating log file (`/data/logs/posterpilot.log`).
  Keep this on a mounted volume so state survives container updates; the log file
  lives inside `/data`, so no extra volume is needed for it.

The container listens on port **3000** by default (configurable via the `PORT`
environment variable). Publish it to a host port to reach the UI.

## Encryption key for stored secrets

PosterPilot encrypts secret settings (media-server tokens and provider API keys)
at rest. By default it auto-generates an instance key at `data/.app-key` on first
run — **zero setup required**. Because that key lives inside the `/data` volume,
keeping `/data` on persistent, backed-up storage keeps your secrets decryptable
across container updates.

Optionally set the **`APP_SECRET`** environment variable to derive the key from a
value you control instead. Use it when you want secrets to stay portable if the
container (and its `data/.app-key`) is recreated. If you do not set `APP_SECRET`, treat `data/.app-key`
as part of your backups — losing it means re-entering every saved credential. See
[Configuration → Secrets and encryption](/posterpilot/configuration/#secrets-and-encryption)
for the full behavior.

## Back up before upgrading

Before changing image versions, let mutating jobs finish and back up the complete
`/data` volume. If the installed version includes **Settings → Backup & restore**,
create and validate a manual application backup too. Keep the same `APP_SECRET` or
the copied `.app-key` available after the upgrade.

Upgrades run additive database migrations at startup. Existing one-server
installations are migrated in place to a protected named **Default server** without
discarding cached items or history. Follow the
[multi-server migration checklist](../multi-server-migration/) for post-upgrade
validation and rollback guidance.

## Docker Compose (macOS)

Create a `docker-compose.yml`:

```yaml
services:
  posterpilot:
    image: ghcr.io/diegopeixoto/posterpilot:latest
    container_name: posterpilot
    ports:
      - '3000:3000'
    healthcheck:
      test:
        [
          'CMD',
          'bun',
          '-e',
          "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
        ]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 20s
    environment:
      PORT: '3000'
      DATABASE_URL: file:/data/posterpilot.db
      # Optional — you can also set these in the in-app Settings page instead:
      JELLYFIN_URL: ${JELLYFIN_URL:-}
      JELLYFIN_API_KEY: ${JELLYFIN_API_KEY:-}
      TMDB_KEY: ${TMDB_KEY:-}
      # Optional — derive the secrets encryption key (else auto-generated at data/.app-key):
      # APP_SECRET: ${APP_SECRET:-}
    volumes:
      # Persistent app state (SQLite db + settings + history).
      - ./data:/data
    restart: unless-stopped
```

Then start it:

```sh
docker compose up -d
# UI at http://localhost:3000
```

The bundled `docker-compose.yml` in the repository is the same shape and includes
a `build: .` option if you would rather build the image locally instead of
pulling it:

```sh
docker compose up -d --build
```

## Unraid (Community Apps)

PosterPilot is listed on the **Unraid Community Apps** store. Open the **Apps** tab,
search for **PosterPilot**, and click _Install_.

Prefer to add it by hand? The repository also ships the template at
`unraid/posterpilot.xml`. In the Unraid UI go to **Docker → Add Container** and paste
this into the _Template_ field:

```
https://raw.githubusercontent.com/diegopeixoto/posterpilot/main/unraid/posterpilot.xml
```

It pre-fills the GHCR image, the WebUI port, the `/data` volume, and
optional credential fields (Jellyfin, TMDB, Fanart.tv, language) —
all of which you can also configure later in the Settings page.

## Docker Compose (Unraid)

Prefer Compose? Point the volume at your `appdata` share:

```yaml
services:
  posterpilot:
    image: ghcr.io/diegopeixoto/posterpilot:latest
    container_name: posterpilot
    ports:
      - '3000:3000'
    environment:
      PORT: '3000'
      DATABASE_URL: file:/data/posterpilot.db
      # Optional — or configure these in the Settings page:
      JELLYFIN_URL: ${JELLYFIN_URL:-}
      JELLYFIN_API_KEY: ${JELLYFIN_API_KEY:-}
      TMDB_KEY: ${TMDB_KEY:-}
      # Optional — derive the secrets encryption key (else auto-generated at data/.app-key):
      # APP_SECRET: ${APP_SECRET:-}
    volumes:
      - /mnt/user/appdata/posterpilot:/data
    restart: unless-stopped
```

Set `JELLYFIN_URL` / `JELLYFIN_API_KEY` / `TMDB_KEY` in the container's environment, or leave them
blank and configure everything via the Settings page, then browse to the
container on port 3000.

## First run

1. Start the container and open `http://<host>:3000` (e.g.
   `http://localhost:3000`).
2. On first run nothing is synced yet. A banner points you at the **first-install
   wizard** at `/setup`, which walks you through six steps: choose a language,
   connect a media server, add a TMDB key, enable artwork providers, pick which
   libraries to sync, and run the first sync. The
   wizard is skippable — you can configure everything in **Settings** instead.
   Each step advances only after the server accepts it; an inline error keeps the
   current step. The final step follows the first sync until a terminal result and
   offers failure detail/retry instead of reporting completion early.
3. If you set credentials via environment variables, they appear already
   configured and locked from editing in both the wizard and Settings (see
   [Configuration](/posterpilot/configuration/)).
4. Once synced, start finding and applying covers (see
   [Usage](/posterpilot/usage/)).

![PosterPilot first-run wizard showing the language step and six-step progress indicator](/posterpilot/screenshots/setup-wizard.webp)

## Restoring an application backup

Use **Settings → Backup & restore** rather than replacing a live SQLite file. The
restore preview validates checksums, database integrity, schema, disk space, paths,
and encryption-key compatibility. Confirmation blocks new mutations, drains active
work, creates a protected safety backup, and prepares a restart marker. Restart the
container for replacement to occur before libsql opens; then inspect the readiness
report. See [Automation and recovery](../automation-recovery/#restore-workflow).

## Health check

The app exposes an unauthenticated `GET /api/health` that returns
`{ "status": "ok", "version": "x.y.z" }` with HTTP 200 — use it as a container
health probe (the bundled `docker-compose.yml` already does):

```sh
curl -s http://localhost:3000/api/health
```

`/api/health` is a lightweight **liveness** probe and intentionally performs no
database I/O. Use `GET /api/ready` as a **readiness** probe when the orchestrator
must confirm that SQLite can serve a bounded query. It returns HTTP 503 with a
stable, sanitized reason when the database query fails or times out:

```sh
curl -fsS http://localhost:3000/api/ready
```
