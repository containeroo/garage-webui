# Operations

The management listener exposes `/healthz` and `/readyz` for health and readiness checks. Set the listener address with [`--management-listen-address`](configuration.md).

Keep the same session secret across restarts and back up the database. For [SQLite](configuration.md#sqlite), use a persistent local directory. Use a SQLite backup tool or stop the application before copying the database files.

Use **Background operations** to check queued deletions and refresh their status. For network and storage requirements, see [Deployment](deployment.md).
