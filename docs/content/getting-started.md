# Getting started

With Docker Compose, Go and npm installed, start the local development stack from the repository root:

```sh
make run
```

Open [http://localhost:8080](http://localhost:8080) and sign in with admin token `local-garage-admin-token`. These credentials are for local development only.

For a seeded, separate manual-test stack, use `make e2e-up`; see [Development](development.md) for options and cleanup. For deployment examples and production prerequisites, see [Deployment](deployment.md).
