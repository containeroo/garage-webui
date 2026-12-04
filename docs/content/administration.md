# Administration

Use the sidebar to inspect cluster health, browse buckets and manage access keys and admin tokens. Available operations depend on the signed-in Garage credentials and their scopes; see [Authentication](authentication.md).

The bucket browser supports object uploads, downloads, previews, copies, moves and deletion. Recursive deletion runs as a background operation; check its progress on the Background operations page.

## Storage statistics

The bucket list and bucket root show Garage's authoritative total bytes and object counts. Names and creation dates appear immediately; for Garage admin credentials with `GetBucketInfo` permission, individual totals load asynchronously with at most six concurrent metadata requests. The same in-memory results are reused by the Overview and Browse views. S3-only credentials cannot access the Admin API and see `—` for unavailable bucket totals.

S3 folders are virtual key prefixes and have no native size or last-modified timestamp. Select the **Folder details and statistics** icon beside a folder and choose **Calculate statistics** to scan its contents recursively. The details panel streams cumulative object count, total bytes, and latest object modification date. The calculation can be cancelled, and the completed values appear on that folder's row until the listing is refreshed. **Recalculate** gets current values again. Nothing is indexed or persisted: folders containing many objects require a full Garage listing scan, and concurrent S3 writes may change totals during calculation.
