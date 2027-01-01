# Administration

Use the sidebar to check cluster health, browse buckets and manage access keys and admin tokens. Your [Garage credentials](authentication.md) determine which actions you can take.

If you can list buckets, **Buckets** opens after sign-in. Search by bucket ID or alias, filter by contents, or select a column heading to sort. **Quick search** in the sidebar finds buckets, access keys and admin tokens visible to your account.

In the bucket browser, you can upload, download, preview, copy, move and delete objects. Track recursive deletions under **Background operations**.

## Storage statistics

The bucket list and bucket root show names and creation dates first. If your admin token has `GetBucketInfo`, the Web UI fetches storage, object and access key counts from Garage for up to six buckets at a time. Overview and Browse share the cached totals. S3 keys cannot call the Admin API, so their totals appear as `—`.

S3 folders are key prefixes. To see a folder’s size, object count and latest modification date, select **Folder details and statistics**, then **Calculate statistics**.

The panel updates as Garage lists the objects in the folder and its subfolders. You can cancel the scan at any time. Completed totals stay on the folder row until you refresh the listing. **Recalculate** scans the entire prefix again. Large folders can take time to scan, and writes during a scan can change the totals.
