import { short, type Bucket } from "../api/client";
import { LoaderCircle } from "lucide-react";
import { type BucketUsageMap } from "./use-bucket-usage";
import { formatBytes } from "../lib/format";

/** Usage presents already-fetched workspace bucket metadata without additional requests. */
export function Usage({
  buckets,
  loaded,
  usage,
  onSelect,
  onViewAll,
}: {
  /** Buckets accessible to the current credential. */
  buckets: Bucket[];
  /** Whether the initial bucket list loaded successfully. */
  loaded: boolean;
  /** Progressive, credential-scoped usage loaded by the workspace. */
  usage: BucketUsageMap;
  /** Opens the chosen bucket and optional detail tab. */
  onSelect: (bucket: Bucket) => void;
  /** Navigates from the summary to the full bucket list. */
  onViewAll: () => void;
}) {
  const sorted = [...buckets].sort((a, b) => {
    const left = usage[a.id];
    const right = usage[b.id];
    return (
      (right?.status === "ready" ? right.bytes : -1) -
      (left?.status === "ready" ? left.bytes : -1)
    );
  });
  const max = sorted.reduce((largest, bucket) => {
    const entry = usage[bucket.id];
    return entry?.status === "ready" ? Math.max(largest, entry.bytes) : largest;
  }, 0);
  return (
    <section className="panel usage-panel">
      <div className="panel-head">
        <h2>Storage by bucket</h2>
        <button className="text-button" onClick={onViewAll}>
          View all
        </button>
      </div>
      {!loaded ? (
        <p
          className="usage-message usage-loading"
          role="status"
          aria-label="Loading buckets"
        >
          <LoaderCircle className="spin" size={14} aria-hidden="true" />
          Loading buckets…
        </p>
      ) : !buckets.length ? (
        <p className="usage-message">No buckets yet.</p>
      ) : (
        <div className="usage-list">
          {sorted.map((bucket) => {
            const entry = usage[bucket.id];
            const bytes = entry?.status === "ready" ? entry.bytes : 0;
            return (
              <button
                key={bucket.id}
                className="usage-row"
                onClick={() => onSelect(bucket)}
              >
                <span
                  className="usage-name"
                  title={bucket.globalAliases?.[0] || bucket.id}
                >
                  {bucket.globalAliases?.[0] || short(bucket.id)}
                </span>
                <span className="usage-track">
                  <span
                    style={{
                      width: `${max ? Math.max(1, (bytes / max) * 100) : 0}%`,
                    }}
                  />
                </span>
                <span className="usage-values">
                  {entry?.status === "ready" ? (
                    <>
                      <strong>{formatBytes(entry.bytes)}</strong>
                      <span>{entry.objects.toLocaleString()} objects</span>
                    </>
                  ) : entry?.status === "unavailable" ? (
                    <span>Unavailable</span>
                  ) : (
                    <span
                      className="usage-loading"
                      role="status"
                      aria-label={`Loading usage for ${bucket.globalAliases?.[0] || short(bucket.id)}`}
                    >
                      <LoaderCircle
                        className="spin"
                        size={14}
                        aria-hidden="true"
                      />
                      Loading…
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
