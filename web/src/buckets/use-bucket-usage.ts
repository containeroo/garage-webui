import { AdminOperation } from "../api/admin-operation";
import { useEffect, useMemo, useState } from "react";
import { get, type Bucket, type BucketDetails } from "../api/client";

/** Loading state for Garage’s per-bucket usage counters. */
export type BucketUsage =
  | {
      /** The bucket is queued or its request is in flight. */
      status: "loading";
    }
  | {
      /** The request failed or Garage returned invalid counters. */
      status: "unavailable";
    }
  | {
      /** Both counters passed validation. */
      status: "ready";
      /** Total object size in bytes. */
      bytes: number;
      /** Keys with grants on this bucket, when Garage includes them. */
      keyCount?: number;
      /** Number of objects in the bucket. */
      objects: number;
    };

/** Usage is shared across the overview, bucket table, and bucket root. */
export type BucketUsageMap = Record<string, BucketUsage>;

// validUsage accepts real zeroes but rejects missing or malformed Garage counters.
function validUsage(
  bucket: BucketDetails,
  id: string,
): bucket is BucketDetails & {
  /** Nonnegative byte count from Garage. */
  bytes: number;
  /** Nonnegative object count from Garage. */
  objects: number;
} {
  return (
    !!bucket &&
    bucket.id === id &&
    typeof bucket.bytes === "number" &&
    Number.isSafeInteger(bucket.bytes) &&
    bucket.bytes >= 0 &&
    typeof bucket.objects === "number" &&
    Number.isSafeInteger(bucket.objects) &&
    bucket.objects >= 0
  );
}

// useBucketUsage limits concurrent requests and shares bucket totals across tabs.
export function useBucketUsage(
  buckets: Bucket[],
  loaded: boolean,
  allowed: boolean,
) {
  const [usage, setUsage] = useState<BucketUsageMap>({});

  useEffect(() => {
    if (!loaded || !allowed) {
      setUsage((current) => (Object.keys(current).length === 0 ? current : {}));
      return;
    }
    const controller = new AbortController();
    const pending: BucketUsageMap = Object.fromEntries(
      buckets.map((bucket) => [bucket.id, { status: "loading" as const }]),
    );
    setUsage(pending);

    let next = 0;
    // worker claims the next bucket before awaiting its metadata.
    async function worker() {
      while (!controller.signal.aborted) {
        const index = next++;
        if (index >= buckets.length) return;
        const id = buckets[index].id;
        let result: BucketUsage;
        try {
          const response = await get<BucketDetails>(
            AdminOperation.GetBucketInfo,
            `?id=${encodeURIComponent(id)}`,
            { signal: controller.signal },
          );
          result = validUsage(response, id)
            ? {
                status: "ready",
                bytes: response.bytes,
                objects: response.objects,
                keyCount: response.keys?.length,
              }
            : { status: "unavailable" };
        } catch {
          result = { status: "unavailable" };
        }
        if (controller.signal.aborted) return;
        setUsage((current) => ({ ...current, [id]: result }));
      }
    }

    void Promise.all(
      Array.from({ length: Math.min(6, buckets.length) }, () => worker()),
    );
    return () => controller.abort();
  }, [buckets, loaded, allowed]);

  // Aggregate only when every bucket has a valid result; partial sums are misleading.
  const totals = useMemo(() => {
    if (!loaded || !allowed) return undefined;
    let bytes = 0;
    let objects = 0;
    for (const bucket of buckets) {
      const entry = usage[bucket.id];
      if (entry?.status !== "ready") return undefined;
      bytes += entry.bytes;
      objects += entry.objects;
    }
    return { bytes, objects };
  }, [usage, buckets, loaded, allowed]);

  return { usage, totals };
}
