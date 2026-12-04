# Operations

The management listener exposes `/healthz` and `/readyz` for health and readiness checks. Configure its address with `--management-listen-address`; see [Configuration](configuration.md).

Keep the session secret stable and back up the configured database. SQLite requires a persistent local directory and a SQLite-aware backup or a stopped application; see [SQLite configuration](configuration.md#sqlite).

Use **Background operations** to check queued deletions and refresh their status. For deployment-specific networking and storage considerations, see [Deployment](deployment.md).
