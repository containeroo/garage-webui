import { ListSearch } from "../ui/list-search";
import { credentialExpiration, localDateTime } from "../lib/format";
import {
  CredentialForm,
  CredentialFields,
  useCredentialDraft,
} from "./credential-form";
import { AdminOperation } from "../api/admin-operation";
import type { SubmitEvent } from "react";
import { useCallback, useEffect, useState } from "react";
import {
  Plus,
  Copy,
  Trash2,
  Pencil,
  ShieldCheck,
  RefreshCw,
} from "lucide-react";
import { allows, errorMessage, get, post, type Session } from "../api/client";
import { DialogPanel } from "../ui/dialog";
import { useQuestions } from "../ui/questions";
/** A named or deployment-managed Garage admin token without its secret. */
export type Token = {
  /** Admin token ID. */
  id: string | null;
  /** Token name. */
  name: string;
  /** Credential expiration timestamp; absent or null means no expiration. */
  expiration: string | null;
  /** Whether Garage considers this credential expired. */
  expired: boolean;
  /** Garage operations permitted by the admin token. */
  scope: string[];
};
const highPrivilegeScopes: readonly string[] = [
  AdminOperation.CreateAdminToken,
  AdminOperation.UpdateAdminToken,
];

// grantsAdministration identifies scopes that can delegate full administrative access.
function grantsAdministration(scope: string[]): boolean {
  return (
    scope.includes("*") ||
    scope.some((operation) => highPrivilegeScopes.includes(operation))
  );
}

const operations = [
  AdminOperation.AddBucketAlias,
  AdminOperation.AllowBucketKey,
  AdminOperation.ApplyClusterLayout,
  "CheckDomain",
  "CleanupIncompleteUploads",
  "ClusterLayoutSkipDeadNodes",
  AdminOperation.ConnectClusterNodes,
  AdminOperation.CreateAdminToken,
  AdminOperation.CreateBucket,
  AdminOperation.CreateKey,
  "CreateMetadataSnapshot",
  AdminOperation.DeleteAdminToken,
  AdminOperation.DeleteBucket,
  AdminOperation.DeleteKey,
  AdminOperation.DenyBucketKey,
  AdminOperation.GetAdminTokenInfo,
  "GetBlockInfo",
  AdminOperation.GetBucketInfo,
  AdminOperation.GetClusterHealth,
  AdminOperation.GetClusterLayout,
  "GetClusterLayoutHistory",
  AdminOperation.GetClusterStatistics,
  AdminOperation.GetClusterStatus,
  AdminOperation.GetCurrentAdminTokenInfo,
  AdminOperation.GetKeyInfo,
  "GetNodeInfo",
  "GetNodeStatistics",
  "GetWorkerInfo",
  "GetWorkerVariable",
  "Health",
  "ImportKey",
  "InspectObject",
  "LaunchRepairOperation",
  AdminOperation.ListAdminTokens,
  "ListBlockErrors",
  AdminOperation.ListBuckets,
  "ListBucketsInfo",
  AdminOperation.ListKeys,
  "ListKeysInfo",
  "ListWorkers",
  "Metrics",
  AdminOperation.PreviewClusterLayoutChanges,
  "PurgeBlocks",
  AdminOperation.RemoveBucketAlias,
  "RetryBlockResync",
  AdminOperation.RevertClusterLayout,
  "SetWorkerVariable",
  AdminOperation.UpdateAdminToken,
  AdminOperation.UpdateBucket,
  AdminOperation.UpdateClusterLayout,
  AdminOperation.UpdateKey,
];
/** AdminTokens lists, creates, edits, and revokes Garage administrative credentials. */
export function AdminTokens({
  session,
  query,
  onQuery,
}: {
  /** Token name or ID from the search box. */
  query: string;
  /** Updates the filter when the user types. */
  onQuery: (query: string) => void;
  /** Authenticated credential metadata and administrative scopes. */
  session: Session;
}) {
  const draft = useCredentialDraft();
  const {
    name,
    setName,
    expiration,
    setExpiration,
    never,
    setNever,
    setTab,
    filter: scopeFilter,
    setFilter: setScopeFilter,
  } = draft;
  const [tokens, setTokens] = useState<Token[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Token | null | undefined>();
  const [all, setAll] = useState(false);
  const [scope, setScope] = useState<string[]>([]);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const { confirm } = useQuestions();
  /** load retrieves the current view's data and reports unavailable results. */
  const load = useCallback(
    (signal?: AbortSignal) =>
      get<Token[]>(AdminOperation.ListAdminTokens, "", { signal })
        .then((result) => {
          if (signal?.aborted) return;
          setTokens(result);
          setError("");
        })
        .catch((e) => {
          if (!signal?.aborted) setError(errorMessage(e));
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false);
        }),
    [],
  );
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  /** open initializes the admin-token editor from an existing token or empty defaults. */
  function open(token: Token | null) {
    setEditing(token);
    setName(token?.name || "");
    setTab("settings");
    setNever(!token?.expiration);
    setExpiration(token?.expiration ? localDateTime(token.expiration) : "");
    setAll(token?.scope.includes("*") ?? false);
    setScope(token?.scope.filter((op) => op !== "*") ?? []);
    setScopeFilter("");
    setError("");
  }
  const selectedScope = all ? ["*"] : scope;
  const visibleOperations = operations.filter((operation) =>
    operation.toLowerCase().includes(scopeFilter.toLowerCase().trim()),
  );

  // revokeToken confirms token revocation and refreshes the administrative credential list.
  async function revokeToken(token: Token) {
    if (!token.id) return;
    if (
      !(await confirm(
        `Revoke token “${token.name}”? Its sessions will lose access.`,
      ))
    )
      return;

    try {
      await post(
        AdminOperation.DeleteAdminToken,
        {},
        `?id=${encodeURIComponent(token.id)}`,
      );
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  // submitToken validates privileged scopes before saving the admin token and revealing any new secret.
  async function submitToken(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editing === undefined || (editing && !editing.id) || busy) return;
    if (!name.trim() || (!never && !expiration)) {
      setTab("settings");
      setError(
        !name.trim() ? "Enter a name." : "Select an expiration date and time.",
      );
      return;
    }
    if (!selectedScope.length) {
      setTab("permissions");
      setError("Select at least one operation.");
      return;
    }
    setBusy(true);
    setError("");

    try {
      if (grantsAdministration(selectedScope)) {
        const accepted = await confirm(
          "This token can grant full Garage administration permissions. Continue?",
        );
        if (!accepted) return;
      }

      const result = await post<
        Token & {
          /** New admin token returned only when Garage provides its secret. */
          secretToken?: string;
        }
      >(
        editing
          ? AdminOperation.UpdateAdminToken
          : AdminOperation.CreateAdminToken,
        {
          name: name.trim(),
          scope: selectedScope,
          neverExpires: never,
          ...(!never
            ? {
                expiration: credentialExpiration(
                  expiration,
                  editing?.expiration,
                ),
              }
            : {}),
        },
        editing?.id ? `?id=${encodeURIComponent(editing.id)}` : "",
      );
      setSecret(result.secretToken || "");
      setEditing(undefined);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const term = query.trim().toLowerCase();
  const visible = tokens.filter(
    (token) =>
      !term ||
      token.name.toLowerCase().includes(term) ||
      token.id?.toLowerCase().includes(term),
  );
  return (
    <>
      <section>
        <div className="page-heading">
          <h1>Admin tokens</h1>
          {allows(session, AdminOperation.CreateAdminToken) && (
            <button className="primary" onClick={() => open(null)}>
              <Plus size={16} /> Create token
            </button>
          )}
        </div>
        <ListSearch
          label="Search admin tokens"
          value={query}
          onChange={onQuery}
          count={visible.length}
          total={tokens.length}
          actions={
            <div className="list-actions">
              <button
                className="icon-button"
                title="Refresh"
                disabled={loading || busy}
                onClick={() => {
                  setLoading(true);
                  void load();
                }}
              >
                <RefreshCw size={16} />
              </button>
            </div>
          }
        />
        {error && editing === undefined && (
          <p role="alert" className="alert inline-alert">
            {error}
          </p>
        )}
        {loading ? (
          <div className="empty" role="status">
            Loading admin tokens…
          </div>
        ) : error && !tokens.length ? null : tokens.length === 0 ? (
          <div className="empty">
            <ShieldCheck size={24} />
            <strong>No admin tokens found</strong>
            <span>Create a named token to delegate administrative access.</span>
          </div>
        ) : (
          <div className="table token-table">
            <div className="table-head token-columns">
              <span>Name</span>
              <span>Allowed operations</span>
              <span>Expiration</span>
              <span className="actions-heading">Actions</span>
            </div>
            {visible.map((token) => (
              <div
                className="table-row token-columns"
                key={token.id || token.name}
              >
                <div className="token-identity">
                  <div className="token-identity-text">
                    <strong title={token.name}>{token.name}</strong>
                    <small title={token.id || undefined}>
                      {token.id || "Deployment token"}
                    </small>
                  </div>
                </div>
                <div className="token-summary" title={token.scope.join(", ")}>
                  {token.scope.includes("*") ? (
                    <span className="status-pill">All operations</span>
                  ) : (
                    <>
                      <span className="status-pill">
                        {token.scope.length} operations
                      </span>
                      <span className="token-scope-preview">
                        {token.scope.slice(0, 2).join(", ")}
                        {token.scope.length > 2 ? "…" : ""}
                      </span>
                    </>
                  )}
                </div>
                <span
                  className={
                    token.expired
                      ? "status-pill is-expired"
                      : "token-expiration"
                  }
                >
                  {token.expired
                    ? "Expired"
                    : token.expiration
                      ? new Date(token.expiration).toLocaleDateString()
                      : "Never"}
                </span>
                <div className="key-actions">
                  {token.id &&
                    allows(session, AdminOperation.UpdateAdminToken) && (
                      <button
                        title="Edit token"
                        aria-label={`Edit ${token.name}`}
                        className="icon-button"
                        onClick={() => open(token)}
                      >
                        <Pencil size={16} />
                      </button>
                    )}
                  {token.id &&
                    allows(session, AdminOperation.DeleteAdminToken) && (
                      <button
                        title="Revoke token"
                        aria-label={`Revoke ${token.name}`}
                        className="icon-button danger"
                        onClick={() => void revokeToken(token)}
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  {!token.id && (
                    <span
                      className="muted"
                      title="Managed by Garage configuration"
                    >
                      —
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {editing !== undefined && (
        <CredentialForm
          expired={editing?.expired}
          title={editing ? "Edit admin token" : "Create admin token"}
          onClose={() => setEditing(undefined)}
          onSubmit={submitToken}
          actions={
            <>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => setEditing(undefined)}
              >
                Cancel
              </button>
              <button className="primary" disabled={busy}>
                {busy ? "Saving…" : editing ? "Save changes" : "Create token"}
              </button>
            </>
          }
        >
          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          <CredentialFields
            kind="admin token"
            id={editing?.id}
            draft={draft}
            disabled={busy}
            checked={all}
            onCheck={setAll}

            count={all ? "All selected" : `${scope.length} selected`}
          >
            <div
              className="token-scopes"
              role="group"
              aria-label="Individual operations"
            >
              {visibleOperations.map((operation) => (
                <label className="scope-option" key={operation}>
                  <input
                    type="checkbox"
                    checked={all || scope.includes(operation)}
                    disabled={busy || all}
                    onChange={(event) =>
                      setScope((current) =>
                        event.target.checked
                          ? [...current, operation]
                          : current.filter((value) => value !== operation),
                      )
                    }
                  />
                  <span title={operation}>{operation}</span>
                </label>
              ))}
              {visibleOperations.length === 0 && (
                <p className="scope-empty">No matching operations</p>
              )}
            </div>
            <p className="scope-warning">
              {grantsAdministration(selectedScope)
                ? "This token can grant full Garage administration access."
                : "Save changes to apply the selected operations."}
            </p>
          </CredentialFields>
        </CredentialForm>
      )}

      {secret && (
        <DialogPanel
          title="Save your admin token"
          onClose={() => setSecret("")}
        >
          <div className="secret-panel">
            {error && (
              <p role="alert" className="object-error">
                {error}
              </p>
            )}
            <p className="form-intro">
              Save this token securely before closing the dialog. You won’t see
              it again.
            </p>
            <label>
              Secret token
              <textarea
                readOnly
                value={secret}
                onFocus={(event) => event.target.select()}
              />
            </label>
            <button
              className="secondary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(secret);
                } catch {
                  setError("copy failed. Select and copy the token manually.");
                }
              }}
            >
              <Copy size={16} /> Copy token
            </button>
            <div className="modal-actions">
              <button className="primary" onClick={() => setSecret("")}>
                Done
              </button>
            </div>
          </div>
        </DialogPanel>
      )}
    </>
  );
}
