import { AdminOperation } from "../api/admin-operation";
import { CredentialKind } from "../api/domain";
import type { SubmitEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CircleAlert, Plus, RefreshCw, X } from "lucide-react";
import "../styles/base.css";
import "../styles/theme.css";
import { WorkspaceOverview } from "./overview";
import { BucketOverview } from "../buckets/overview";
import { BucketView } from "../buckets/details";
import { useBucketDetails } from "../buckets/use-bucket-details";
import { AccessKeys } from "../credentials/access-keys";
import { AdminTokens } from "../credentials/admin-tokens";
import { ProfileSettings } from "../auth/profile";
import { useLocalTheme, useTheme } from "../layout/theme-picker";
import { QuestionProvider, useQuestions } from "../ui/questions";
import { DialogPanel } from "../ui/dialog";
import { Button } from "../ui/button";
import { BackgroundJobs } from "../operations/background-jobs";
import { Cluster } from "../cluster/cluster";

import {
  allows,
  errorMessage,
  request,
  get,
  post,
  short,
  type Session,
  type BucketDetails,
  type WorkspacePage,
} from "../api/client";
import { Login } from "../auth/login";
import { QuickSearch } from "../layout/quick-search";
import { Sidebar } from "../layout/sidebar";
import { useWorkspaceData } from "./use-workspace-data";
import { pageTitle } from "./navigation";
import { useBucketUsage } from "../buckets/use-bucket-usage";

/** App supplies the shared dialog context around the authenticated console. */
export function App() {
  return (
    <QuestionProvider>
      <AppContent />
    </QuestionProvider>
  );
}

/** AppContent loads the session and chooses sign-in or the authenticated workspace. */
function AppContent() {
  useLocalTheme();
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState("");
  /** loadSession retrieves the current credential metadata and exposes connection failures. */
  const loadSession = useCallback(() => {
    setError("");
    request<Session>("api/session")
      .then(setSession)
      .catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(() => {
    loadSession();
  }, [loadSession]);

  if (!session)
    return (
      <div className="splash">
        <div>
          <p role={error ? "alert" : undefined}>
            {error || "Connecting to Garage…"}
          </p>
          {error && (
            <button className="secondary" onClick={loadSession}>
              Try again
            </button>
          )}
        </div>
      </div>
    );
  if (!session.user) return <Login onLogin={setSession} />;
  return (
    <Workspace
      key={session.user}
      session={session}
      onSignedOut={() => setSession({ ...session, user: "" })}
    />
  );
}

// Workspace owns state that must not survive a change of authenticated user.
function Workspace({
  session,
  onSignedOut,
}: {
  /** Authenticated credential metadata and administrative scopes. */
  session: Session;
  /** Clears authenticated workspace state after session revocation. */
  onSignedOut: () => void;
}) {
  const { confirm } = useQuestions();
  const theme = useTheme();
  const [page, setPage] = useState<WorkspacePage>(
    session.mode === CredentialKind.S3 ||
      allows(session, AdminOperation.ListBuckets)
      ? "buckets"
      : "overview",
  );
  const {
    health,
    buckets,
    keys,
    bucketsLoaded,
    keysLoaded,
    loaded,
    busy: loading,
    error,
    setError,
    load,
  } = useWorkspaceData(session);
  const canReadBucketUsage = allows(session, AdminOperation.GetBucketInfo);
  const { usage, totals: usageTotals } = useBucketUsage(
    buckets,
    bucketsLoaded,
    canReadBucketUsage,
  );
  const usageLoading =
    !loaded ||
    (bucketsLoaded &&
      canReadBucketUsage &&
      buckets.some(
        (bucket) => !usage[bucket.id] || usage[bucket.id].status === "loading",
      ));
  const [mutating, setMutating] = useState(false);
  const mutationPending = useRef(false);
  const busy = loading || mutating;
  const [modal, setModal] = useState<"bucket" | "key" | "grant" | null>(null);
  const { details, setDetails, initialTab, showBucket, closeBucket } =
    useBucketDetails(session, setError);
  const [createdKey, setCreatedKey] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [credentialQuery, setCredentialQuery] = useState("");
  /** run executes a mutation and presents its failure in the owning view. */
  async function run(action: () => Promise<unknown>) {
    if (mutationPending.current) return false;
    mutationPending.current = true;
    setMutating(true);
    try {
      setError("");
      await action();
      setModal(null);
      await load();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      mutationPending.current = false;
      setMutating(false);
    }
  }
  /** remove confirms deletion and reports failures before refreshing the affected view. */
  async function remove(kind: "Bucket" | "Key", id: string, name: string) {
    const message =
      kind === "Bucket"
        ? `Delete bucket “${name}”? The bucket must be empty, with no incomplete uploads or running deletions. This cannot be undone.`
        : `Delete key “${name}”? This cannot be undone.`;
    if (!(await confirm(message))) return;
    const deleted = await run(() =>
      post(
        kind === "Bucket"
          ? AdminOperation.DeleteBucket
          : AdminOperation.DeleteKey,
        {},
        `?id=${encodeURIComponent(id)}`,
      ),
    );
    if (deleted && kind === "Bucket") setDetails(undefined);
  }
  // submitResource creates a bucket or key, or grants bucket access, using the active workspace dialog.
  async function submitResource(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    if (modal === "bucket")
      await run(() =>
        post(AdminOperation.CreateBucket, { globalAlias: data.get("name") }),
      );
    if (modal === "key")
      await run(async () => {
        const result = await post<unknown>(AdminOperation.CreateKey, {
          name: data.get("name"),
        });
        setCreatedKey(JSON.stringify(result, null, 2));
      });
    if (modal === "grant" && details) {
      await run(async () => {
        await post(AdminOperation.AllowBucketKey, {
          bucketId: details.id,
          accessKeyId: data.get("key"),
          permissions: {
            read: data.has("read"),
            write: data.has("write"),
            owner: data.has("owner"),
          },
        });
        setDetails(
          await get<BucketDetails>(
            AdminOperation.GetBucketInfo,
            `?id=${encodeURIComponent(details.id)}`,
          ),
        );
      });
    }
  }

  const summary = {
    health,
    buckets,
    bucketsLoaded,
    keyCount: keysLoaded ? keys.length : undefined,
    usage,
    usageTotals,
    usageLoading,
    onSelect: showBucket,
  };
  const refresh = (
    <button
      className="icon-button"
      onClick={load}
      title="Refresh"
      aria-label="Refresh"
      disabled={busy}
    >
      <RefreshCw size={17} className={busy ? "spin" : ""} />
    </button>
  );

  return (
    <div className="shell">
      <Sidebar
        session={session}
        page={page}
        onSearch={() => setSearchOpen(true)}
        onNavigate={(next) => {
          setCredentialQuery("");
          setPage(next);
          closeBucket();
        }}
        onSignOut={async () => {
          try {
            await request("api/logout", { method: "POST", body: "{}" });
            onSignedOut();
          } catch (cause) {
            setError(errorMessage(cause));
          }
        }}
      />
      <main>
        <div className="content">
          {!details && page !== "tokens" && (
            <div className="page-heading">
              <div>
                <h1>{pageTitle(page)}</h1>
              </div>
              {page === "overview" && refresh}
              {(page === "buckets" || page === "keys") &&
                allows(
                  session,
                  page === "keys"
                    ? AdminOperation.CreateKey
                    : AdminOperation.CreateBucket,
                ) && (
                  <Button
                    onClick={() =>
                      setModal(page === "buckets" ? "bucket" : "key")
                    }
                  >
                    <Plus size={17} /> Create{" "}
                    {page === "buckets" ? "bucket" : "key"}
                  </Button>
                )}
            </div>
          )}
          {error && !modal && (
            <div className="alert" role="alert">
              <CircleAlert size={18} />
              <span>{error}</span>
              <button
                title="Dismiss error"
                aria-label="Dismiss error"
                onClick={() => setError("")}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {!details && (
            <>
              {page === "cluster" && (
                <Cluster session={session} health={health} />
              )}
              {page === "overview" && (
                <WorkspaceOverview
                  {...summary}
                  onViewAll={() => setPage("buckets")}
                />
              )}
              {page === "buckets" && (
                <BucketOverview
                  {...summary}
                  session={session}
                  loading={!loaded || busy}
                  refresh={refresh}
                  canReadBucketUsage={canReadBucketUsage}
                />
              )}
              {page === "jobs" && <BackgroundJobs />}
              {page === "keys" && (
                <AccessKeys
                  session={session}
                  keys={keys}
                  keysLoaded={keysLoaded}
                  loading={!loaded || busy}
                  query={credentialQuery}
                  onQuery={setCredentialQuery}
                  refresh={refresh}
                  onChanged={load}
                  onDelete={(id, name) => remove("Key", id, name)}
                />
              )}
              {page === "tokens" && (
                <AdminTokens
                  session={session}
                  query={credentialQuery}
                  onQuery={setCredentialQuery}
                />
              )}
              {page === "profile" && (
                <ProfileSettings session={session} theme={theme} />
              )}
            </>
          )}
          {details && (
            <BucketView
              key={details.id}
              details={details}
              session={session}
              keys={keys}
              initialTab={initialTab}
              usage={usage[details.id]}
              backTo={page === "overview" ? "overview" : "buckets"}
              onBack={closeBucket}
              onUpdate={setDetails}
              onReload={load}
              onGrant={() => setModal("grant")}
              onDelete={() =>
                remove(
                  "Bucket",
                  details.id,
                  details.globalAliases?.[0] || details.id,
                )
              }
              onOperations={() => {
                setPage("jobs");
                closeBucket();
              }}
            />
          )}
        </div>
        <footer className="workspace-footer">Garage Web UI</footer>
      </main>
      {searchOpen && (
        <QuickSearch
          session={session}
          buckets={buckets}
          keys={keys}
          onClose={() => setSearchOpen(false)}
          onBucket={(bucket) => {
            setPage("buckets");
            closeBucket();
            void showBucket(bucket);
          }}
          onCredential={(next, query) => {
            closeBucket();
            setPage(next);
            setCredentialQuery(query);
          }}
        />
      )}
      {modal && (
        <DialogPanel
          title={
            modal === "bucket"
              ? "Create bucket"
              : modal === "key"
                ? "Create access key"
                : "Grant bucket access"
          }
          onClose={() => setModal(null)}
        >
          {error && (
            <div className="alert" role="alert">
              {error}
            </div>
          )}
          <form onSubmit={submitResource}>
            {modal !== "grant" ? (
              <label>
                Name
                <input
                  name="name"
                  required
                  autoFocus
                  placeholder={
                    modal === "bucket"
                      ? "e.g. project-backups"
                      : "e.g. application-backup"
                  }
                />
              </label>
            ) : (
              <>
                <label>
                  Access key
                  <select name="key" required>
                    {keys.map((key) => (
                      <option key={key.id} value={key.id}>
                        {key.name} · {short(key.id)}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="checks">
                  {["read", "write", "owner"].map((p) => (
                    <label key={p}>
                      <input
                        type="checkbox"
                        name={p}
                        defaultChecked={p !== "owner"}
                      />{" "}
                      {p.charAt(0).toUpperCase() + p.slice(1)}
                    </label>
                  ))}
                </div>
              </>
            )}
            <div className="modal-actions">
              <Button
                type="button"
                variant="outline"
                onClick={() => setModal(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {modal === "grant" ? "Grant access" : "Create"}
              </Button>
            </div>
          </form>
        </DialogPanel>
      )}
      {createdKey && (
        <DialogPanel
          title="Save your new credentials"
          onClose={() => setCreatedKey("")}
        >
          <p className="modal-note">
            Store the secret securely. It may not be shown again.
          </p>
          <pre>{createdKey}</pre>
          <div className="modal-actions">
            <button className="primary" onClick={() => setCreatedKey("")}>
              Done
            </button>
          </div>
        </DialogPanel>
      )}
    </div>
  );
}
