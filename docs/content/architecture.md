# Architecture

Garage Web UI consists of a browser frontend and a Go backend. The backend authenticates users with their Garage credentials, calls the Garage Admin API and prepares authorized S3 operations. Object transfers normally pass through the backend; direct S3 transfers are optional.

The Web UI uses SQLite or PostgreSQL for its own session and operational state. Garage stores object data separately. See [Authentication](authentication.md), [Configuration](configuration.md) and [Deployment](deployment.md) for security and deployment details.
