# Development

Run Garage and PostgreSQL with the Web UI locally:

```sh
make run
```

`make run` starts Garage and PostgreSQL, builds the frontend and opens the Web UI in your browser. If the services are already running, use `make serve` to rebuild and run the Web UI without opening a browser.

Both targets default to `--debug --access-log`. Set `RUN_ARGS` to replace those flags, for example `make serve RUN_ARGS="--debug"`.

Sign in with admin token `local-garage-admin-token`. Development credentials are only for the disposable local stack.

## Development data

Run `make seed` on its own or in a second terminal alongside `make run`. All seed targets reuse a running Web UI. Otherwise they start the development services, build the checkout and run a temporary Web UI until seeding finishes. The UI runs from your checkout at `http://localhost:8080`. Garage and PostgreSQL persist in Docker volumes. If you set `ROUTE_PREFIX` for the UI, pass it to the seed commands too.

- `make seed` creates documents, media, backups, logs and empty buckets. It uploads missing samples and leaves existing keys alone.
- `make dev-down` stops the services and preserves data. Stop the Go process with Ctrl+C first.
- `make dev-reset` deletes both development services’ volumes, including all local buckets and database records.

### Large buckets

`make seed-large` fills the scale bucket with one million objects across 64,000 directories. This can take hours. For a smaller trial, run each command with the same bucket and directory count.

```sh
make seed-large SEED_BUCKET=trial SEED_OBJECT_COUNT=1000 SEED_DIRECTORY_COUNT=64
make seed-resume SEED_BUCKET=trial SEED_OBJECT_COUNT=1000 SEED_DIRECTORY_COUNT=64
make seed-append SEED_BUCKET=trial SEED_OBJECT_COUNT=250 SEED_DIRECTORY_COUNT=64
```

Only `seed-large` creates a missing scale bucket. Resume fills gaps up to the requested count. Append adds objects after the highest index and defaults to 1,000 new objects. Run one seeder at a time. A failed or incomplete inventory stops uploads for that bucket.

## Checks

```sh
make test
make test-e2e
```

`make test-e2e` builds the Web UI, starts isolated Garage and PostgreSQL containers, then removes the stack and its volumes when the tests finish. Playwright runs the tests in `test/e2e` from the `web` package. They cover admin token management, scoped permissions, S3 bucket access, read-only keys and object operations. The multipart tests upload 257 MiB files through the backend and directly to S3, and check cancellation.

To run the PostgreSQL integration tests locally, set `GARAGE_WEBUI_TEST_DATABASE_URL` to a test database and run `go test -count=1 ./...` to bypass the test cache. Each test uses an isolated schema. CI supplies the database.

SQLite storage tests need no external services. Run `E2E_DATABASE=sqlite make test-e2e` to start Garage without PostgreSQL and discard the SQLite database after the browser tests. CI runs the suite against both databases.

## Screenshots

```sh
make screenshots
```

The target starts the isolated stack. Playwright saves the screenshots for the README and documentation in `docs/assets/screenshots`.

## Recursive search benchmark

Run `make benchmark-search` with PostgreSQL or `E2E_DATABASE=sqlite make benchmark-search` with SQLite. The benchmark grows a disposable bucket to 10,000, 20,000, 50,000 and 100,000 objects. At each size it reports time to first result, total scan time and batch count. Set `E2E_SEARCH_SIZES` to a comma-separated list of increasing sizes to change the sequence. The stack removes its volumes after the run.

Search reads up to 1,000 keys per page and streams results as NDJSON. After sampling child prefixes, seven workers scan separate groups while an eighth request continues discovery. Search follows single-child directory chains before splitting the work and scans flat prefixes sequentially. You can cancel a search in the browser.

Run `E2E_DATABASE=sqlite E2E_SEARCH_MILLION=1 make benchmark-search` to seed one million objects, time a full API scan and search for the last object in the browser. The test checks the result and scanned count. Seeding can take hours and requires substantial disk space. Add `E2E_SEARCH_SIZES=100` to try the same checks with 100 objects.

## Background deletion checks

The Web UI starts the deletion worker and applies the job schema migrations automatically on both databases. SQLite tests cover lease takeover and cancellation. The integration test uses a fake Garage S3 API to check nested deletions.

```sh
go test ./internal/application/jobs/... ./internal/auth/... ./internal/sqlite/...
make test-e2e
```

Use a disposable Garage bucket for manual tests. Recursive deletion permanently removes objects.
