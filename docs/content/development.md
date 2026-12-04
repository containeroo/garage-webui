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

The E2E target builds the application and starts isolated Garage and PostgreSQL containers. Playwright exercises admin-token creation, editing, revocation, scoped permissions, S3 bucket restrictions, read-only enforcement, and object operations. Cleanup removes only the disposable project and volumes. To include large multipart transfers, use `E2E_LARGE_UPLOAD=1 make test-e2e`.

PostgreSQL integration tests require `GARAGE_WEBUI_TEST_DATABASE_URL`. Set it to a test database and run `go test -count=1 ./...` to bypass the test cache. Tests use isolated schemas. CI provides the database automatically.

## Screenshots

```sh
make screenshots
```

This target starts the same isolated stack and captures the real UI with Playwright. Screenshots are written to `docs/assets/screenshots` and referenced by the README and documentation.

SQLite storage tests run without external services. Run the complete browser suite against SQLite with `E2E_DATABASE=sqlite make test-e2e`; this starts Garage without a PostgreSQL container and removes the disposable SQLite database on completion. CI runs the browser suite against both databases.

To measure recursive search against real Garage listings, run `E2E_DATABASE=sqlite E2E_SEARCH_BENCHMARK=1 make test-e2e`. The opt-in benchmark seeds a disposable bucket incrementally with 10,000, 20,000, 50,000 and 100,000 small objects and reports time to first result, total scan time and batch count. Override the increasing sizes with `E2E_SEARCH_SIZES=10000,20000,50000,100000,500000,1000000`. Seeding and scanning large datasets can take considerable time and disk space; the E2E stack removes its disposable volumes afterward.

Recursive filename searches use 1,000-key Garage listing pages, stream NDJSON results, and scan independent directory-prefix partitions with at most eight concurrent S3 requests per search. Directory discovery and recursive scanning run concurrently: after a small sample of child prefixes, seven workers start scanning disjoint groups while discovery continues with the eighth listing slot. Single-child directory chains are descended before partitioning; flat prefixes remain sequential. The browser can cancel a running search. `E2E_SEARCH_BENCHMARK=1` measures this against an isolated Garage instance.

Run `E2E_DATABASE=sqlite E2E_SEARCH_MILLION=1 make test-e2e` for the one-million-object end-to-end test. It seeds one million objects in a disposable bucket, measures a complete API scan, then searches through the browser for the last object and verifies the full scanned count and result. Seeding may take many hours and requires substantial disk space. For a quick smoke test of this workflow, set `E2E_SEARCH_SIZES` to a smaller single value, for example `E2E_SEARCH_SIZES=100`.

For manual testing, `make e2e-up` builds and starts a separate Garage and Web UI stack and seeds a new bucket with 1,000 nested objects. Open `http://localhost:18080` and sign in with `local-garage-admin-token`. Set `E2E_OBJECT_COUNT` to change the seed size (for example, `make e2e-up E2E_OBJECT_COUNT=10000`); large values take considerable time and disk space. Each `e2e-up` or `make e2e-seed` creates a new bucket, preserving earlier test data. Use `make e2e-logs` to follow logs and `make e2e-down` to stop the stack while keeping its volumes. `make e2e-reset` deletes this dedicated stack's volumes. Ports can be changed with `E2E_WEBUI_PORT` and `E2E_S3_PORT`; pass the same values to subsequent commands.

Browser E2E tests live in `test/e2e` and are run from the `web` package by the existing Playwright configuration.

## Background deletion checks

The job worker is started during application bootstrap. Both PostgreSQL and SQLite apply a deletion-job schema migration automatically. SQLite job tests cover lease takeover and cancellation; the job integration test uses a fake Garage S3 API to verify nested deletion. Run `go test ./internal/application/jobs/... ./internal/auth/... ./internal/sqlite/...` and `make test-e2e` after applying these files. Large recursive deletions are destructive: use a disposable Garage bucket for manual verification.
