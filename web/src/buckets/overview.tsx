import { Metric } from "../ui/metric";
import { AdminOperation } from "../api/admin-operation";
import { Empty } from "../ui/empty";
import { useState, type ReactNode } from "react";
import { ListSearch } from "../ui/list-search";
import { FolderOpen, LayoutDashboard, LockKeyhole } from "lucide-react";
import {
  allows,
  short,
  type Session,
  type Health,
  type Bucket,
} from "../api/client";
import { BucketTab, CredentialKind } from "../api/domain";
import { type BucketUsageMap } from "./use-bucket-usage";
import { formatBytes } from "../lib/format";

/** Columns available for sorting the bucket list. */
const bucketColumns = [
  "Bucket",
  "Storage",
  "Objects",
  "Access keys",
  "Created",
] as const;

/** Sort order selected in the bucket table header. */
type BucketSort = {
  /** Column used for comparison. */
  column: (typeof bucketColumns)[number];
  /** Whether larger values come first. */
  descending: boolean;
};

/** bucketValue returns the raw value so sizes and dates sort independently of display units. */
function bucketValue(
  bucket: Bucket,
  usage: BucketUsageMap,
  column: BucketSort["column"],
) {
  switch (column) {
    case "Bucket":
      return bucket.globalAliases?.[0] || short(bucket.id);
    case "Created":
      return bucket.created ? Date.parse(bucket.created) : undefined;
    default: {
      const stats = usage[bucket.id];
      if (stats?.status !== "ready") return undefined;
      if (column === "Access keys") return stats.keyCount;
      return column === "Storage" ? stats.bytes : stats.objects;
    }
  }
}

/** compareBuckets keeps missing counters last in either direction. */
function compareBuckets(
  a: Bucket,
  b: Bucket,
  usage: BucketUsageMap,
  sort: BucketSort,
) {
  const left = bucketValue(a, usage, sort.column);
  const right = bucketValue(b, usage, sort.column);
  if (left === undefined || right === undefined)
    return Number(left === undefined) - Number(right === undefined);
  const result =
    typeof left === "number" && typeof right === "number"
      ? left - right
      : String(left).localeCompare(String(right));
  return sort.descending ? -result : result;
}

/** BucketRows renders loading, empty, and navigable bucket-list states. */
function BucketRows({
  buckets,
  usage,
  onSelect,
  loaded,
  loading,
  browseOnly = false,
  canReadUsage,
  actions,
}: {
  /** Whether Garage allows reading per-bucket counters. */
  canReadUsage: boolean;
  /** Cluster health and refresh controls. */
  actions: ReactNode;
  /** Buckets accessible to the current credential. */
  buckets: Bucket[];
  /** Progressive per-bucket usage, unavailable for S3-only credentials. */
  usage: BucketUsageMap;
  /** Opens the chosen bucket and optional detail tab. */
  onSelect: (b: Bucket, tab?: BucketTab) => void;
  /** Whether the initial resource list loaded successfully. */
  loaded: boolean;
  /** Whether a list request is in progress. */
  loading: boolean;
  /** Whether bucket actions are restricted to object browsing. */
  browseOnly?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState<BucketSort>();
  const term = query.trim().toLowerCase();
  const visible = buckets.filter((bucket) => {
    if (
      term &&
      ![bucket.id, ...(bucket.globalAliases ?? [])].some((value) =>
        value.toLowerCase().includes(term),
      )
    )
      return false;
    const counters = usage[bucket.id];
    if (!canReadUsage || filter === "all") return true;
    return (
      counters?.status === "ready" &&
      (filter === "empty" ? counters.objects === 0 : counters.objects > 0)
    );
  });
  if (sort) visible.sort((a, b) => compareBuckets(a, b, usage, sort));
  return (
    <>
      <ListSearch
        label="Search buckets"
        value={query}
        onChange={setQuery}
        count={visible.length}
        total={buckets.length}
        actions={actions}
      >
        {canReadUsage && (
          <select
            aria-label="Bucket contents"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="all">All buckets</option>
            <option value="used">With objects</option>
            <option value="empty">Empty</option>
          </select>
        )}
      </ListSearch>
      {!loaded ? (
        <Empty text={loading ? "Loading buckets…" : "Buckets unavailable"} />
      ) : !visible.length ? (
        <Empty
          text={buckets.length ? "No matching buckets" : "No buckets yet"}
        />
      ) : (
        <div className="table">
          <div className="table-head bucket-columns">
            {bucketColumns.map((column) => (
              <span key={column}>
                <button
                  aria-label={`Sort by ${column.toLowerCase()}`}
                  onClick={() =>
                    setSort({
                      column,
                      descending: sort?.column === column && !sort.descending,
                    })
                  }
                >
                  {column}
                  {sort?.column === column && (sort.descending ? " ↓" : " ↑")}
                </button>
              </span>
            ))}
            <span className="bucket-actions-heading">Actions</span>
          </div>
          {visible.map((bucket) => {
            const statistics = usage[bucket.id];
            const fallback =
              statistics?.status === "loading" ? "Loading…" : "—";
            return (
              <div className="table-row bucket-columns" key={bucket.id}>
                <button
                  title={bucket.id}
                  className="item-name bucket-name-button"
                  onClick={() => onSelect(bucket, BucketTab.Browse)}
                >
                  <strong>
                    {bucket.globalAliases?.[0] || short(bucket.id)}
                  </strong>
                </button>
                <span>
                  {statistics?.status === "ready"
                    ? formatBytes(statistics.bytes)
                    : fallback}
                </span>
                <span>
                  {statistics?.status === "ready"
                    ? statistics.objects.toLocaleString()
                    : fallback}
                </span>
                <span>
                  {statistics?.status === "ready"
                    ? (statistics.keyCount ?? "—")
                    : fallback}
                </span>
                <span>
                  {bucket.created
                    ? new Date(bucket.created).toLocaleDateString()
                    : "—"}
                </span>
                <div className="bucket-actions">
                  {(
                    [
                      ["Overview", BucketTab.Overview, LayoutDashboard],
                      ["Permissions", BucketTab.Permissions, LockKeyhole],
                      ["Manage objects", BucketTab.Browse, FolderOpen],
                    ] as const
                  )
                    .filter(
                      ([, tab]) => !browseOnly || tab === BucketTab.Browse,
                    )
                    .map(([label, tab, Icon]) => (
                      <button
                        key={tab}
                        className="icon-button"
                        title={label}
                        aria-label={`${label}: ${bucket.globalAliases?.[0] || bucket.id}`}
                        onClick={() => onSelect(bucket, tab)}
                      >
                        <Icon size={16} />
                      </button>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Bucket and cluster data shared by the overview and bucket list. */
export type BucketSummary = {
  /** Latest cluster health, if available. */
  health?: Health;
  /** Buckets visible to the current session. */
  buckets: Bucket[];
  /** Whether the bucket list loaded successfully. */
  bucketsLoaded: boolean;
  /** Number of keys, if the session can list them. */
  keyCount?: number;
  /** Usage by bucket ID. */
  usage: BucketUsageMap;
  /** Totals when all counters are available. */
  usageTotals?: {
    /** Total stored bytes. */
    bytes: number;
    /** Total stored objects. */
    objects: number;
  };
  /** Whether counters are still loading. */
  usageLoading: boolean;
  /** Opens a bucket at the requested tab. */
  onSelect: (bucket: Bucket, tab?: BucketTab) => void;
};

/** BucketOverview shows storage totals and the searchable bucket list. */
export function BucketOverview({
  health,
  buckets,
  bucketsLoaded,
  keyCount,
  usage,
  usageTotals,
  usageLoading,
  onSelect,
  session,
  loading,
  refresh,
  canReadBucketUsage,
}: BucketSummary & {
  /** Current permissions. */
  session: Session;
  /** Whether the workspace is loading. */
  loading: boolean;
  /** Workspace refresh button. */
  refresh: ReactNode;
  /** Whether bucket counters are available to this session. */
  canReadBucketUsage: boolean;
}) {
  return (
    <section>
      <div className="metrics overview-metrics bucket-summary">
        <Metric
          label="Total buckets"
          value={bucketsLoaded ? String(buckets.length) : "—"}
        />
        {canReadBucketUsage && (
          <>
            <Metric
              label="Storage used"
              value={usageTotals ? formatBytes(usageTotals.bytes) : "—"}
              loading={usageLoading}
            />
            <Metric
              label="Objects"
              value={usageTotals ? usageTotals.objects.toLocaleString() : "—"}
              loading={usageLoading}
            />
          </>
        )}
        {allows(session, AdminOperation.ListKeys) && (
          <Metric
            label="Access keys"
            value={keyCount === undefined ? "—" : String(keyCount)}
          />
        )}
        {health && (
          <Metric
            label="Nodes online"
            value={`${health.connectedNodes ?? "—"} / ${health.knownNodes ?? "—"}`}
          />
        )}
      </div>
      <BucketRows
        canReadUsage={canReadBucketUsage}
        actions={
          <div className="list-actions">
            {health && (
              <span className="health-label">
                <span
                  className={
                    health.status === "healthy" ? "dot" : "dot warning"
                  }
                />{" "}
                Cluster {health.status}
              </span>
            )}
            {refresh}
          </div>
        }
        browseOnly={session.mode === CredentialKind.S3}
        buckets={buckets}
        usage={usage}
        onSelect={onSelect}
        loaded={bucketsLoaded}
        loading={loading}
      />
    </section>
  );
}
