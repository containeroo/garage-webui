# Authentication

Sign in with a Garage admin token or S3 key. Garage manages both types of credentials.

## Admin tokens

Choose **Admin token** and enter a Garage Admin API token. The Web UI validates it with `GetCurrentAdminTokenInfo` and checks its scope and validity on each authenticated request. Every Admin API call uses your token.

In **Admin tokens**, you can create, rename and revoke tokens, edit scopes and set expiration dates if your token permits it. Save each new secret before closing the dialog. Garage shows it only once.

Treat `CreateAdminToken` and `UpdateAdminToken` as full admin privileges. Both let the holder grant new permissions.

To create a token with the Garage CLI, run

```sh
garage admin-token create --scope '*' alice
```

You can also create named tokens with Garage’s master admin token. Give each administrator a separate token so you can rotate or revoke it independently. A token name identifies a credential, not a verified person.

## S3 credentials

Choose **S3 credentials** and enter the access key ID and secret. The Web UI signs a `ListBuckets` request and shows only the buckets Garage returns. S3 keys cannot manage the cluster, access keys or admin tokens.

Object requests are signed with the supplied key. Garage enforces read/write permissions on every S3 operation, including short-lived signed URLs. A read-only key cannot upload or delete objects even if it requests an upload URL. Revoking a key or changing its permissions takes effect in Garage immediately.

Configure `--s3-url` for S3 sign-in, browsing, and streamed object transfers. It falls back to `--s3-public-url` when unset. Normal operations pass through the Go backend using the signed-in credentials and do not require browser CORS. Admin sessions provision bucket-scoped keys; S3 sessions use their supplied key and never expand permissions.

`--s3-public-url` enables the optional **Upload directly to S3** and **Download directly from S3** actions. Direct uploads bypass the Web UI and require bucket CORS allowing the Web UI origin, required methods and headers, and an exposed ETag for multipart uploads. Admin sessions prepare CORS only for these optional direct transfers; S3-key sessions require CORS to be configured by a bucket administrator.

## Sessions

The configured database stores encrypted credentials and session expiry. Generate a session encryption key:

```sh
openssl rand -base64 32
```

Set the same `GARAGE_WEBUI__SESSION_SECRET` on every replica. Protect both the key and the database. Changing the key invalidates existing sessions. If you used the old application-account schema, start with a fresh Web UI database. There is no migration from that schema.

Sessions expire after eight hours. Browser cookies contain only a random session identifier and use HttpOnly, SameSite=Lax, a deployment-relative path, and Secure on HTTPS deployments. Logout revokes the session across replicas. The credential is verified again for authenticated requests; expired or revoked Garage tokens lose access.

Control API changes require JSON and an Origin matching `--public-url`. Streamed file writes accept raw bodies and enforce the same origin check.

## Object access with scoped admin tokens

An admin token used for object operations needs `GetBucketInfo`, `GetKeyInfo`, `CreateKey`, `AllowBucketKey`, `DenyBucketKey`. Optional direct transfers additionally require `UpdateBucket` for CORS provisioning. The Web UI checks these scopes before using managed signing keys. Bucket deletion also needs `DeleteBucket` and `DeleteKey` so the Web UI can revoke its managed keys. Direct S3 sign-in uses the key's own Garage permissions instead.

## Sign-in rate limits

The Web UI stores sign-in counters in the database using a hash of the connecting peer’s address. PostgreSQL replicas share these counters. The Web UI ignores untrusted forwarded IP headers. If clients connect through the same proxy, they share its allowance. Configure per-client rate limits at the ingress.

## Persistent recursive deletion

When you delete a folder, the Web UI queues a job to remove its contents, including subfolders and zero-byte folder markers. Open **Background operations** and select **Refresh status** to check progress, even after restarting your browser or connecting to another replica. Only sessions using the same Garage credential can view or cancel the job.

The worker encrypts the job’s Garage credential with `--session-secret`. Closing the tab, signing out or reaching the eight-hour session limit leaves the job running. The worker checks the credential as it runs and stops if Garage revokes it or it expires. The Web UI erases the credential when the job finishes, fails or is cancelled. It keeps completed job metadata for seven days.

After a crash, a worker reclaims the job lease and scans for remaining keys. The count shows successful deletes. Cancellation stops further deletes once the worker sees the request. It cannot restore deleted objects.

Keep `--session-secret` stable across restarts and replicas so workers can decrypt pending jobs.
