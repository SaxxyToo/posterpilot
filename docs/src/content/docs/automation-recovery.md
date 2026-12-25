---
title: Jobs, diagnostics, backup, and recovery
description: Follow durable jobs, diagnose failures, and safely back up or restore PosterPilot.
---

PosterPilot keeps routine work durable and review-first. Sync, discovery, retry, and
confirmed apply operations run as persisted jobs.

## Durable jobs

The Dashboard shows queued, running, retry-scheduled, and terminal jobs with live
progress. A page reload or navigation does not cancel work. Equivalent active jobs
are reused, while overlapping mutations are rejected with a link or identifier for
the conflicting job.

Each job retains its server and library scope, immutable inputs, attempts, result
summary, and sanitized per-target failures. On process restart, safe queued work is
resumed. A non-idempotent artwork mutation interrupted mid-write is left for review
rather than replayed blindly.

Use **Cancel** to request cancellation. Work already committed remains recorded.
For a partial failure, **Retry failed** creates linked work for retryable failures
only. Permanent validation, credentials, or stale-plan failures require correction
and a new preview.

## Diagnose before retrying

Open **Settings → Diagnostics** to run independent, non-mutating checks for every
named server, TMDB, artwork providers, the data directory, and backup
storage. Results distinguish unavailable services, missing or rejected credentials,
timeouts, and read/write path problems; server capability checks show which artwork
operations are supported.

The latest result and last success survive restart. A provider outage may leave
last-known-good candidates marked stale; a successful empty response later clears
that provider's old candidates.

You can explicitly export a redacted support bundle. Titles are omitted unless you
opt in. If an optional entry cannot be proven safe, it is omitted and noted in the
manifest.

## Application backups

Open **Settings → Backup & restore** and select **Create backup**. PosterPilot makes
a consistent SQLite snapshot and stores an application-managed bundle under the
data directory. The manifest includes checksums, schema/app versions, key mode, and
external path references. It does not copy your media server.

Backups using the generated `.app-key` include that key. In `APP_SECRET` mode, the
secret is never included; restore requires the same effective `APP_SECRET`.

You can validate, export, or delete a bundle. Export requires a separate warning
acknowledgement because a bundle can contain credentials and key material. Retention
by maximum count and/or age applies only to unprotected valid bundles; manual and
pre-restore safety backups are protected by default.

![PosterPilot Backup and restore settings with retention limits and a verified, protected backup offering verify, export, and restore preview](/posterpilot/screenshots/settings-backup.webp)

## Restore workflow

1. Select **Preview restore** for a validated bundle.
2. Review checksum, SQLite integrity, schema compatibility, required migrations,
   disk space, key compatibility, and external-path warnings.
3. Acknowledge the replacement scope and confirm the unchanged plan.
4. PosterPilot enters maintenance mode, blocks new mutations, drains active
   mutating jobs, creates a protected safety backup, and prepares a restart marker.
5. Restart the container. The database/key replacement happens before libsql opens.
6. Review the readiness report. If replacement or migration fails, PosterPilot
   rolls back to the safety backup.

External server/provider unavailability is a warning when local integrity is sound;
checksum, database, newer-schema, path, or key incompatibility is blocking.

:::caution
Do not replace the live SQLite file manually. Use the previewed restore flow, and
keep the pre-restore safety backup until libraries, credentials,
and server scopes have been checked.
:::

See [Safety, verification, and undo](../safety/) for mutation guarantees and
[Multi-server migration](../multi-server-migration/) for upgrade checks.
