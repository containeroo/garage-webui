# Configuration

Flags are also available as environment variables prefixed with `GARAGE_WEBUI__`, with hyphens replaced by underscores. For example, `--route-prefix` becomes `GARAGE_WEBUI__ROUTE_PREFIX`. Run `garage-webui --help` for the complete list.

| Flag                           | Description                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------- |
| `--database-url`               | PostgreSQL connection URL or SQLite file URL (required)                                            |
| `--session-secret`             | Base64-encoded 32-byte key encrypting credential sessions (required)                               |
| `--garage-url`                 | Garage Admin API URL (required)                                                                    |
| `--listen-address`             | Web UI listen address (default `127.0.0.1:8080`)                                                   |
| `--management-listen-address`  | Health endpoint listen address (default `127.0.0.1:8081`)                                          |
| `--public-url`                 | Public origin (default `http://localhost:8080`)                                                    |
| `--route-prefix`               | Optional URL path prefix                                                                           |
| `--s3-url`                     | Server-side Garage S3 endpoint for browsing and streamed transfers (defaults to `--s3-public-url`) |
| `--s3-public-url`              | Optional browser-accessible S3 endpoint for direct transfers                                       |
| `--s3-response-header-timeout` | Maximum S3 response-header wait after sending the body (default `45s`; `0` disables)               |
| `--s3-region`                  | S3 region (default `garage`)                                                                       |
| `--log-format`                 | `json` or `text`                                                                                   |
| `--debug`                      | Enable debug logging                                                                               |
| `--access-log`                 | Enable HTTP access logging                                                                         |

## Authentication

Sign in using a Garage admin token or S3 access key and secret. Configure `--session-secret` using `openssl rand -base64 32` and keep the same key on all replicas. The Web UI has no shared Garage admin token or local account database. See the [authentication guide](authentication.md).

## Object access

`--s3-public-url` is the browser-accessible S3 API endpoint, not the Garage Admin API. With PostgreSQL, object operations use session advisory locks to coordinate signing keys across replicas. Connect directly to PostgreSQL or use session pooling; transaction and statement pooling are not supported.

## SQLite

Set `--database-url sqlite:///data/garage-webui.db` or `GARAGE_WEBUI__DATABASE_URL=sqlite:///data/garage-webui.db`. Relative paths such as `sqlite:./data/garage-webui.db` also work. The Web UI creates the database and schema automatically.

SQLite supports one Web UI process per database on a local filesystem. The application holds a process lock and refuses a second instance using the same file. Mount the containing directory as persistent storage, writable by the container user (UID 65532). Keep the directory private: it contains encrypted sessions and signing-key references. The session encryption secret remains required and must stay stable across restarts.

Use PostgreSQL for multiple replicas. SQLite rejects connection pool settings. Switching database URLs leaves sessions and signing-key references in the original database.

SQLite uses WAL mode. Persist the entire directory, including WAL files. Copying only the main file while the Web UI runs can lose pending writes. Stop the Web UI before copying the database or use a SQLite-aware online backup tool. Do not share the directory between pods or put it on a network filesystem.

## Separate server and browser S3 endpoints

Set `GARAGE_WEBUI__S3_URL=http://garage-backup:3900` for S3 credential validation, browsing, and streamed object operations. Keep `GARAGE_WEBUI__S3_PUBLIC_URL=https://garage-s3.example.com` for optional browser-direct uploads and downloads. The internal endpoint may use HTTP even when the Web UI uses HTTPS. Both settings must be origins without paths, credentials, queries, or fragments.

If you omit `--s3-url`, the server uses `--s3-public-url`. It never uses the Web UI’s `--public-url` for S3 requests. Browsers must be able to reach the public S3 endpoint over HTTPS when the Web UI uses HTTPS. A separate internal endpoint lets the Web UI pod reach Garage on port 3900 without going through the public gateway.

### Transfer behavior

By default, the Go backend streams uploads and downloads without buffering entire files. It uses `--s3-url` and your session’s Garage credentials. Cancelling a multipart upload aborts it and cleans up the parts. Downloads support range requests.

The upload dialog offers a separate **Upload directly to S3** button. Selected object details offer **Download directly from S3**. These buttons are shown only when `--s3-public-url` is configured. Direct uploads require bucket CORS and do not silently fall back to backend uploads on failure. Normal transfers need no public S3 endpoint when `--s3-url` is provided.

`GARAGE_WEBUI__S3_RESPONSE_HEADER_TIMEOUT` limits how long the server waits for response headers. It does not limit streaming time. Transfer metadata is limited to 16 KiB and multipart control XML to 8 MiB. S3 limits still apply to single requests and individual parts.
