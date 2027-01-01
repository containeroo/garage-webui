import { Activity, ShieldCheck } from "lucide-react";
import { Usage } from "../buckets/usage";
import { Metric } from "../ui/metric";
import { formatBytes } from "../lib/format";
import type { BucketSummary } from "../buckets/overview";

/** WorkspaceOverview shows cluster health and the largest buckets. */
export function WorkspaceOverview({
  health,
  buckets,
  bucketsLoaded,
  keyCount,
  usage,
  usageTotals,
  usageLoading,
  onSelect,
  onViewAll,
}: BucketSummary & {
  /** Opens the full bucket list. */
  onViewAll: () => void;
}) {
  return (
    <>
      <div className="metrics overview-metrics">
        <Metric
          label="Cluster health"
          value={health?.status || "Unknown"}
          highlight={health?.status === "healthy"}
        />
        <Metric
          label="Total usage"
          value={usageTotals ? formatBytes(usageTotals.bytes) : "—"}
          loading={usageLoading}
        />
        <Metric
          label="Total objects"
          value={usageTotals ? usageTotals.objects.toLocaleString() : "—"}
          loading={usageLoading}
        />
        <Metric
          label="Total buckets"
          value={bucketsLoaded ? String(buckets.length) : "—"}
        />
        <Metric
          label="Access keys"
          value={keyCount === undefined ? "—" : String(keyCount)}
        />
      </div>
      <div className="overview-grid">
        <Usage
          buckets={buckets}
          loaded={bucketsLoaded}
          usage={usage}
          onSelect={onSelect}
          onViewAll={onViewAll}
        />
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Cluster health</h2>
            </div>
            <Activity size={18} className="muted" />
          </div>
          <div className="health-body">
            <div className="health-summary">
              <div className="health-icon">
                <ShieldCheck size={23} />
              </div>
              <div>
                <strong>
                  {health?.status === "healthy"
                    ? "All systems healthy"
                    : health?.status || "Status unavailable"}
                </strong>
              </div>
            </div>
            <div className="health-line">
              <span>Storage nodes online</span>
              <strong>
                {health
                  ? `${health.storageNodesUp} / ${health.storageNodes}`
                  : "—"}
              </strong>
            </div>
            <div className="health-line">
              <span>Healthy partitions</span>
              <strong>
                {health
                  ? `${health.partitionsAllOk} / ${health.partitions}`
                  : "—"}
              </strong>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
