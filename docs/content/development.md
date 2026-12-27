# Development

Run Garage and PostgreSQL with the Web UI locally:

```sh
make run
```

Sign in with admin token `local-garage-admin-token`. Development credentials are only for the disposable local stack.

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

## Manual testing

Run `make e2e-up` to start a separate Garage and Web UI stack. Open `http://localhost:18080` and sign in with `local-garage-admin-token`. If you override `E2E_WEBUI_PORT` or `E2E_S3_PORT`, pass the same values to subsequent commands.

Each `make e2e-up` or `make e2e-seed` creates a new bucket with 1,000 nested objects by default. To change the count, run `make e2e-up E2E_OBJECT_COUNT=10000`.

- Follow the logs with `make e2e-logs`.
- Stop the stack with `make e2e-down` and restart it with `make e2e-start` to keep existing buckets without creating another.
- **`make e2e-reset` deletes the manual stack’s volumes.**

Use `make e2e-up-large` to start the manual stack and seed a new bucket with 1,000,000 objects across exactly 64,000 root-level virtual directories. It creates 15 or 16 objects per directory. Seeding can take many hours and requires substantial disk space. For a smaller trial, override both values, for example `make e2e-up-large E2E_SCALE_OBJECT_COUNT=1000 E2E_SCALE_DIRECTORY_COUNT=64`.

### Resume or extend a large seed

Start the manual stack and find the existing bucket’s `manual-e2e-...` alias in the Web UI. Both commands use the layout from `e2e-up-large`. Match the original `E2E_SCALE_DIRECTORY_COUNT` (default 64,000). Neither command creates or deletes buckets.

To fill gaps after an interrupted upload, run

```sh
make e2e-resume E2E_BUCKET=manual-e2e-1234567890123
```

Resume scans the bucket through the Web UI’s streaming search and uploads only missing keys from index 0 through `E2E_SCALE_OBJECT_COUNT - 1` (one million objects by default). If the scan fails or ends early, the upload stops before writing any objects.

To add objects after the highest existing seed index, run

```sh
make e2e-append E2E_BUCKET=manual-e2e-1234567890123 E2E_OBJECT_COUNT=250000
```

For `e2e-append`, `E2E_OBJECT_COUNT` sets how many objects to add (default 1,000). Run `e2e-resume` first if you need to fill earlier gaps.

## Background deletion checks

The Web UI starts the deletion worker and applies the job schema migrations automatically on both databases. SQLite tests cover lease takeover and cancellation. The integration test uses a fake Garage S3 API to check nested deletions.

```sh
go test ./internal/application/jobs/... ./internal/auth/... ./internal/sqlite/...
make test-e2e
```

Use a disposable Garage bucket for manual tests. Recursive deletion permanently removes objects.
