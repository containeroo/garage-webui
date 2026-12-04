import type { ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import {
  Box,
  Database,
  FolderOpen,
  LayoutDashboard,
  LockKeyhole,
} from "lucide-react";
import { short, type Bucket } from "../api";
import { BucketTab } from "../domain";
import { type BucketUsageMap } from "../hooks/use-bucket-usage";
import { formatBytes } from "../lib/format";

/** Metric renders a labeled workspace summary with an optional health indicator. */
export function Metric({
  icon,
  label,
  value,
  detail,
  highlight = false,
  loading = false,
}: {
  /** Decorative icon associated with the displayed metric. */
  icon: ReactNode;
  /** Visible descriptive label for the value. */
  label: string;
  /** Formatted value displayed by the metric. */
  value: string;
  /** Optional context or recovery guidance beneath the main text. */
  detail?: string;
  /** Whether the metric should receive a positive health indicator. */
  highlight?: boolean;
  /** Whether the metric is waiting for its value. */
  loading?: boolean;
}) {
  return (
    <div className="metric">
      <div className="metric-top">
        <span>{label}</span>
        <div className="metric-icon">{icon}</div>
      </div>
      <div className={`metric-value ${highlight ? "green" : ""}`}>
        {loading ? (
          <span className="metric-loading" role="status" aria-label={`Loading ${label.toLowerCase()}`}>
            <LoaderCircle className="spin" size={20} aria-hidden="true" />
          </span>
        ) : (
          <>
            {highlight && <span className="dot" />}
            {value}
          </>
        )}
      </div>
      {detail && <small>{detail}</small>}
    </div>
  );
}
/** BucketRows renders loading, empty, and navigable bucket-list states. */
export function BucketRows({
  buckets,
  usage,
  onSelect,
  loaded,
  loading,
  browseOnly = false,
}: {
  /** Buckets accessible to the current credential. */
  buckets: Bucket[];
  /** Progressive per-bucket usage, unavailable for S3-only credentials. */
  usage: BucketUsageMap;
  /** Opens the chosen bucket and optional detail tab. */
  onSelect: (b: Bucket, tab?: BucketTab) => void;
  /** Whether the initial resource list loaded successfully. */
  loaded: boolean;
  /** Whether the list is currently awaiting a response. */
  loading: boolean;
  /** Whether bucket actions are restricted to object browsing. */
  browseOnly?: boolean;
}) {
  if (!loaded)
    return (
      <Empty
        text={loading ? "Loading buckets…" : "Buckets unavailable"}
        detail={loading ? "Please wait." : "Refresh to try again."}
      />
    );
  if (!buckets.length)
    return (
      <Empty text="No buckets yet" detail="Create a bucket to get started." />
    );
  return (
    <div className="table">
      <div className="table-head bucket-columns">
        <span>BUCKET NAME</span>
        <span>BUCKET ID</span>
        <span>SIZE</span>
        <span>OBJECTS</span>
        <span>CREATED</span>
        <span className="bucket-actions-heading">ACTIONS</span>
      </div>
      {buckets.map((bucket) => {
        const statistics = usage[bucket.id];
        const fallback = statistics?.status === "loading" ? "Loading…" : "—";
        return (
          <div className="table-row bucket-columns" key={bucket.id}>
            <button
              className="item-name bucket-name-button"
              onClick={() => onSelect(bucket, BucketTab.Browse)}
            >
              <div className="item-icon"><Database size={16} /></div>
              <strong>{bucket.globalAliases?.[0] || "Unnamed bucket"}</strong>
            </button>
            <code>{short(bucket.id)}</code>
            <span>{statistics?.status === "ready" ? formatBytes(statistics.bytes) : fallback}</span>
            <span>{statistics?.status === "ready" ? statistics.objects.toLocaleString() : fallback}</span>
            <span>{bucket.created ? new Date(bucket.created).toLocaleDateString() : "—"}</span>
            <div className="bucket-actions">
              {(
                [
                  ["Overview", BucketTab.Overview, LayoutDashboard],
                  ["Permissions", BucketTab.Permissions, LockKeyhole],
                  ["Manage objects", BucketTab.Browse, FolderOpen],
                ] as const
              )
                .filter(([, tab]) => !browseOnly || tab === BucketTab.Browse)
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
  );
}
/** Empty presents a consistent no-data state with optional recovery guidance. */
export function Empty({
  text,
  detail,
}: {
  /** Primary message for an empty or unavailable-data state. */
  text: string;
  /** Optional context or recovery guidance beneath the main text. */
  detail?: string;
}) {
  return (
    <div className="empty">
      <Box size={22} />
      <strong>{text}</strong>
      {detail && <span>{detail}</span>}
    </div>
  );
}

