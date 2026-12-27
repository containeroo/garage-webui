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

The E2E target builds the application and starts isolated Garage and PostgreSQL containers. Playwright exercises admin-token creation, editing, revocation, scoped permissions, S3 bucket restrictions, read-only enforcement, and object operations. Cleanup removes only the disposable project and volumes. The suite uploads 257 MiB files through the backend and directly to S3, and verifies multipart cancellation.

PostgreSQL integration tests require `GARAGE_WEBUI_TEST_DATABASE_URL`. Set it to a test database and run `go test -count=1 ./...` to bypass the test cache. Tests use isolated schemas. CI provides the database automatically.

## Screenshots

```sh
make screenshots
```

This target starts the same isolated stack and captures the real UI with Playwright. Screenshots are written to `docs/assets/screenshots` and referenced by the README and documentation.

SQLite storage tests run without external services. Run the complete browser suite against SQLite with `E2E_DATABASE=sqlite make test-e2e`; this starts Garage without a PostgreSQL container and removes the disposable SQLite database on completion. CI runs the browser suite against both databases.

To measure recursive search against real Garage listings, run `E2E_DATABASE=sqlite make benchmark-search`. The opt-in benchmark seeds a disposable bucket incrementally with 10,000, 20,000, 50,000 and 100,000 small objects and reports time to first result, total scan time and batch count. Override the increasing sizes with `E2E_SEARCH_SIZES=10000,20000,50000,100000,500000,1000000`. Seeding and scanning large datasets can take considerable time and disk space; the E2E stack removes its disposable volumes afterward.

Recursive filename searches use 1,000-key Garage listing pages, stream NDJSON results, and scan independent directory-prefix partitions with at most eight concurrent S3 requests per search. Directory discovery and recursive scanning run concurrently: after a small sample of child prefixes, seven workers start scanning disjoint groups while discovery continues with the eighth listing slot. Single-child directory chains are descended before partitioning; flat prefixes remain sequential. The browser can cancel a running search. `make benchmark-search` measures this against an isolated Garage instance.

Run `E2E_DATABASE=sqlite E2E_SEARCH_MILLION=1 make benchmark-search` for the one-million-object end-to-end test. It seeds one million objects in a disposable bucket, measures a complete API scan, then searches through the browser for the last object and verifies the full scanned count and result. Seeding may take many hours and requires substantial disk space. For a quick smoke test of this workflow, set `E2E_SEARCH_SIZES` to a smaller single value, for example `E2E_SEARCH_SIZES=100`.

For manual testing, `make e2e-up` builds and starts a separate Garage and Web UI stack and seeds a new bucket with 1,000 nested objects. Open `http://localhost:18080` and sign in with `local-garage-admin-token`. Set `E2E_OBJECT_COUNT` to change the seed size (for example, `make e2e-up E2E_OBJECT_COUNT=10000`); large values take considerable time and disk space. Each `e2e-up` or `make e2e-seed` creates a new bucket, preserving earlier test data. Use `make e2e-logs` to follow logs and `make e2e-down` to stop the stack while keeping its volumes. `make e2e-reset` deletes this dedicated stack's volumes. Ports can be changed with `E2E_WEBUI_PORT` and `E2E_S3_PORT`; pass the same values to subsequent commands.

Use `make e2e-up-large` to start the manual stack and seed a new bucket with 1,000,000 objects across exactly 64,000 root-level virtual directories. It creates 15 or 16 objects per directory. Seeding can take many hours and requires substantial disk space. For a smaller trial, override both values, for example `make e2e-up-large E2E_SCALE_OBJECT_COUNT=1000 E2E_SCALE_DIRECTORY_COUNT=64`.

The manual stack retains buckets after an interrupted seed. To **resume the same bucket** without overwriting previously uploaded seed objects, find its `manual-e2e-...` alias in the Web UI and run:

```sh
make e2e-resume E2E_BUCKET=manual-e2e-1234567890123
```

The resume target scans the existing bucket through the Web UI's streaming search, then fills any missing seeded keys from index 0 through `E2E_SCALE_OBJECT_COUNT - 1` (1,000,000 by default). It uses `E2E_SCALE_DIRECTORY_COUNT` (64,000 by default); keep this the same as the original `e2e-up-large` run. This handles gaps caused by interrupted concurrent uploads. The initial scan can take time for very large buckets. A truncated or failed scan stops seeding rather than assuming the bucket is empty.

To **append** more keys after the highest existing seed index in the same bucket, preserving existing objects:

```sh
make e2e-append E2E_BUCKET=manual-e2e-1234567890123 E2E_OBJECT_COUNT=250000
```

`E2E_OBJECT_COUNT` on `e2e-append` is the number of _additional_ objects (default 1,000), rather than a target total. It does not fill earlier gaps; use resume first if the original run was interrupted. Both targets require an existing bucket alias and never create or delete a bucket. `make e2e-start` restarts the manual stack without creating another bucket; `make e2e-down` preserves volumes and `make e2e-reset` removes them. Resume and append operate against the already-running manual stack.

The new modes are intended for buckets created with `e2e-up-large` and the same deterministic directory layout. Change `E2E_SCALE_DIRECTORY_COUNT` when resuming a run that used a nondefault directory count.

Browser E2E tests live in `test/e2e` and are run from the `web` package by the existing Playwright configuration.

## Background deletion checks

The job worker is started during application bootstrap. Both PostgreSQL and SQLite apply a deletion-job schema migration automatically. SQLite job tests cover lease takeover and cancellation; the job integration test uses a fake Garage S3 API to verify nested deletion. Run `go test ./internal/application/jobs/... ./internal/auth/... ./internal/sqlite/...` and `make test-e2e` after applying these files. Large recursive deletions are destructive: use a disposable Garage bucket for manual verification.
