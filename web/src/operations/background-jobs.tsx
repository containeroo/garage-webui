import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { cancelDeletion, listDeletions, type DeletionJob } from "./jobs";
import { errorMessage } from "../api/client";
import { Empty } from "../ui/empty";

/** BackgroundJobs shows persisted job state when the user asks to refresh it. */
export function BackgroundJobs() {
  const [jobs, setJobs] = useState<DeletionJob[]>([]);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  // refresh reloads deletion jobs for the signed-in credential.
  const refresh = useCallback(async () => {
    setRefreshing(true);
    setError("");
    try {
      const next = await listDeletions();
      if (!Array.isArray(next)) {
        return;
      }
      setJobs(next);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const recent = jobs.slice(0, 10);
  return (
    <section
      className="panel background-jobs"
      aria-label="Background operations"
    >
      <div className="panel-head">
        <div>
          <h2>Recent deletion jobs</h2>
        </div>
        <button
          className="icon-button"
          title="Refresh status"
          aria-label="Refresh status"
          onClick={() => void refresh()}
          disabled={refreshing}
        >
          <RefreshCw size={16} className={refreshing ? "spin" : ""} />
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!recent.length && !error && (
        <Empty
          text="No recent deletion jobs"
          detail="Completed and cancelled jobs remain available here for seven days."
        />
      )}
      {recent.map((job) => (
        <div
          key={job.id}
          className="explorer-message"
          aria-label={`Deletion job ${job.id}`}
        >
          <strong>
            {job.bucket}/{job.target || "(selection)"}
          </strong>
          : {job.status}
          {job.cancelRequested ? " (cancelling…)" : ""} · {job.deleted} objects
          deleted
          {job.error && <p role="alert">{job.error}</p>}
          {(job.status === "pending" || job.status === "running") &&
            !job.cancelRequested && (
              <button
                className="text-button"
                onClick={() =>
                  void cancelDeletion(job.id)
                    .then(refresh)
                    .catch((cause) => setError(errorMessage(cause)))
                }
              >
                Cancel
              </button>
            )}
        </div>
      ))}
    </section>
  );
}
