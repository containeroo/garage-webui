import { LoaderCircle } from "lucide-react";

/** Metric renders a labeled workspace summary with an optional health indicator. */
export function Metric({
  label,
  value,
  highlight = false,
  loading = false,
}: {
  /** Visible descriptive label for the value. */
  label: string;
  /** Formatted value displayed by the metric. */
  value: string;
  /** Whether the metric should receive a positive health indicator. */
  highlight?: boolean;
  /** Whether the metric is waiting for its value. */
  loading?: boolean;
}) {
  return (
    <div className="metric">
      <div className="metric-top">
        <span>{label}</span>
      </div>
      <div className="metric-value">
        {loading ? (
          <span
            className="metric-loading"
            role="status"
            aria-label={`Loading ${label.toLowerCase()}`}
          >
            <LoaderCircle className="spin" size={20} aria-hidden="true" />
          </span>
        ) : (
          <>
            {highlight && <span className="dot" />}
            {value}
          </>
        )}
      </div>
    </div>
  );
}
