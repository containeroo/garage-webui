import { Pencil, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { CredentialKind } from "../api/domain";
import { ListSearch } from "../ui/list-search";
import { Empty } from "../ui/empty";
import { AdminOperation } from "../api/admin-operation";
import { useCallback, useEffect, useState } from "react";
import {
  CredentialForm,
  CredentialFields,
  useCredentialDraft,
} from "./credential-form";
import {
  allows,
  errorMessage,
  get,
  post,
  short,
  type AccessKey,
  type Session,
} from "../api/client";
import { credentialExpiration, localDateTime } from "../lib/format";

/** A bucket and its effective permissions for the selected access key. */
type KeyGrants = {
  /** Bucket ID. */
  id: string;
  /** Global bucket aliases. */
  globalAliases: string[];
  /** Permissions on this bucket. */
  permissions: {
    /** Allows the key to read objects. */
    read: boolean;
    /** Allows the key to write objects. */
    write: boolean;
    /** Grants bucket owner permissions. */
    owner: boolean;
  };
};
/** An access key's editable metadata and per-bucket grants. */
type KeyDetails = {
  /** S3 access key ID. */
  accessKeyId: string;
  /** Access key name. */
  name: string;
  /** Credential expiration timestamp; absent or null means no expiration. */
  expiration?: string | null;
  /** Whether Garage considers this credential expired. */
  expired: boolean;
  /** Permissions that apply across buckets. */
  permissions: {
    /** Whether the access key may create buckets. */
    createBucket: boolean;
  };
  /** Buckets accessible to the current credential. */
  buckets: KeyGrants[];
};

// KeySettings edits a Garage access key without requesting its secret.
export function KeySettings({
  keyId,
  session,
  onChanged,
  onClose,
}: {
  /** Identifier of the access key being edited. */
  keyId: string;
  /** Session scopes determine which settings and grants can be changed. */
  session: Session;
  /** Called after saving changes to the key or its bucket permissions. */
  onChanged: () => void;
  /** Closes the dialog. */
  onClose: () => void;
}) {
  const draft = useCredentialDraft();
  const {
    name,
    setName,
    expiration,
    setExpiration,
    never,
    setNever,
    tab,
    filter,
  } = draft;
  const [details, setDetails] = useState<KeyDetails>();
  const [createBucket, setCreateBucket] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** refresh reloads the key settings and bucket permissions. */
  const refresh = useCallback(
    async (signal?: AbortSignal, preserveDraft = false) => {
      const result = await get<KeyDetails>(
        AdminOperation.GetKeyInfo,
        `?id=${encodeURIComponent(keyId)}`,
        { signal },
      );
      if (signal?.aborted) return;
      setDetails(result);
      if (!preserveDraft) {
        setName(result.name);
        setNever(!result.expiration);
        setExpiration(
          result.expiration ? localDateTime(result.expiration) : "",
        );
        setCreateBucket(result.permissions?.createBucket || false);
      }
    },
    [keyId, setName, setNever, setExpiration],
  );

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal).catch((cause) => {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    });
    return () => controller.abort();
  }, [refresh]);

  /** save validates and persists access-key metadata before refreshing the editor. */
  async function save() {
    setBusy(true);
    setError("");
    try {
      if (!name.trim()) throw new Error("name is required");
      if (
        !never &&
        (!expiration || Number.isNaN(new Date(expiration).getTime()))
      )
        throw new Error("select a valid expiration date");
      const current = details?.permissions.createBucket || false;
      await post(
        AdminOperation.UpdateKey,
        {
          name: name.trim(),
          ...(never
            ? { neverExpires: true }
            : {
                expiration: credentialExpiration(
                  expiration,
                  details?.expiration,
                ),
              }),
          ...(current === createBucket
            ? {}
            : { [createBucket ? "allow" : "deny"]: { createBucket: true } }),
        },
        `?id=${encodeURIComponent(keyId)}`,
      );
      onChanged();
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  /** updatePermissions changes a single bucket permission for the selected access key. */
  async function updatePermissions(
    bucket: KeyGrants,
    permission: "read" | "write" | "owner",
    enabled: boolean,
  ) {
    setBusy(true);
    setError("");
    try {
      await post(
        enabled ? AdminOperation.AllowBucketKey : AdminOperation.DenyBucketKey,
        {
          bucketId: bucket.id,
          accessKeyId: keyId,
          permissions: {
            read: permission === "read",
            write: permission === "write",
            owner: permission === "owner",
          },
        },
      );
      await refresh(undefined, true);
      onChanged();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const term = filter.trim().toLowerCase();
  const visibleBuckets = (details?.buckets ?? []).filter((bucket) =>
    [bucket.id, ...(bucket.globalAliases ?? [])].some((value) =>
      value.toLowerCase().includes(term),
    ),
  );
  const editable = allows(session, AdminOperation.UpdateKey);
  return (
    <CredentialForm
      title="Edit access key"
      expired={details?.expired}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (details && !busy && tab === "settings" && editable) void save();
      }}
      actions={
        <>
          <button type="button" className="secondary" onClick={onClose}>
            {tab === "settings" ? "Cancel" : "Done"}
          </button>
          {tab === "settings" && editable && (
            <button
              className="primary"
              disabled={busy || !details || !name.trim()}
            >
              {busy ? "Saving…" : "Save changes"}
            </button>
          )}
        </>
      }
    >
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {!details ? (
        <p className="editor-loading" role="status">
          Loading key details…
        </p>
      ) : (
        <CredentialFields
          kind="access key"
          id={details.accessKeyId}
          draft={draft}
          disabled={busy || !editable}
          checked={createBucket}
          onCheck={setCreateBucket}

          count={
            details.buckets?.length === 1
              ? "1 bucket with access"
              : `${details.buckets?.length || 0} buckets with access`
          }
        >
          {details.buckets?.length ? (
            <div className="permission-table">
              {!visibleBuckets.length && (
                <p className="scope-empty">No matching buckets</p>
              )}
              <div className="permission-header" aria-hidden="true">
                <span>Bucket</span>
                <span>Read</span>
                <span>Write</span>
                <span>Owner</span>
              </div>
              {visibleBuckets.map((bucket) => (
                <div className="permission-row" key={bucket.id}>
                  <div
                    className="permission-bucket"
                    title={bucket.globalAliases?.[0] || bucket.id}
                  >
                    <strong>{bucket.globalAliases?.[0] || bucket.id}</strong>
                    <small>{bucket.id}</small>
                  </div>
                  {(["read", "write", "owner"] as const).map((permission) => (
                    <label className="permission-cell" key={permission}>
                      <input
                        type="checkbox"
                        checked={bucket.permissions[permission]}
                        disabled={
                          busy ||
                          !allows(
                            session,
                            bucket.permissions[permission]
                              ? AdminOperation.DenyBucketKey
                              : AdminOperation.AllowBucketKey,
                          )
                        }
                        aria-label={`${permission} ${bucket.globalAliases?.[0] || bucket.id}`}
                        onChange={(event) =>
                          void updatePermissions(
                            bucket,
                            permission,
                            event.target.checked,
                          )
                        }
                      />
                      <span className="mobile-permission-label">
                        {permission}
                      </span>
                    </label>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <p className="editor-empty">
              No bucket permissions. Open a bucket’s Permissions tab to grant
              access.
            </p>
          )}
          <p className="field-hint">
            Permission changes take effect immediately.
          </p>
        </CredentialFields>
      )}
    </CredentialForm>
  );
}

/** AccessKeys filters the key list and opens the selected key for editing. */
export function AccessKeys({
  session,
  keys,
  keysLoaded,
  loading,
  query,
  onQuery,
  refresh,
  onChanged,
  onDelete,
}: {
  /** Current permissions. */
  session: Session;
  /** Keys returned by Garage. */
  keys: AccessKey[];
  /** Whether the last key request succeeded. */
  keysLoaded: boolean;
  /** Whether workspace data is pending. */
  loading: boolean;
  /** Search text shared with quick search. */
  query: string;
  /** Updates the search text. */
  onQuery: (value: string) => void;
  /** Workspace refresh button. */
  refresh: ReactNode;
  /** Reloads keys after an edit. */
  onChanged: () => void;
  /** Requests confirmation before deleting a key. */
  onDelete: (id: string, name: string) => void;
}) {
  const term = query.trim().toLowerCase();
  const visibleKeys = term
    ? keys.filter(
        (key) =>
          key.id.toLowerCase().includes(term) ||
          key.name?.toLowerCase().includes(term),
      )
    : keys;
  const [editingKey, setEditingKey] = useState<string>();

  return (
    <section>
      <ListSearch
        label="Search access keys"
        value={query}
        onChange={onQuery}
        count={visibleKeys.length}
        total={keys.length}
        actions={<div className="list-actions">{refresh}</div>}
      />
      {!keysLoaded ? (
        <Empty
          text={loading ? "Loading access keys…" : "Access keys unavailable"}
          detail={loading ? undefined : "Refresh to try again."}
        />
      ) : keys.length === 0 ? (
        <Empty
          text="No access keys yet"
          detail="Create an access key to grant access to your buckets."
        />
      ) : (
        <div className="table">
          <div className="table-head key-columns">
            <span>Name</span>
            <span>Access key ID</span>
            <span>Status</span>
            <span className="actions-heading">Actions</span>
          </div>
          {visibleKeys.map((key) => (
            <div className="table-row key-columns" key={key.id}>
              <div className="item-name">
                <strong>{key.name || "Unnamed key"}</strong>
              </div>
              <code>{short(key.id)}</code>
              <span className={`badge ${key.expired ? "badge-expired" : ""}`}>
                {key.expired ? "Expired" : "Active"}
              </span>
              {session.mode === CredentialKind.Admin && (
                <div className="key-actions">
                  <button
                    type="button"
                    className="icon-button"
                    title="Edit key"
                    aria-label={`Edit ${key.name || key.id}`}
                    disabled={!allows(session, AdminOperation.GetKeyInfo)}
                    onClick={() => setEditingKey(key.id)}
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    className="icon-button danger"
                    disabled={!allows(session, AdminOperation.DeleteKey)}
                    title="Delete key"
                    onClick={() => onDelete(key.id, key.name)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {editingKey && (
        <KeySettings
          key={editingKey}
          keyId={editingKey}
          session={session}
          onChanged={onChanged}
          onClose={() => setEditingKey(undefined)}
        />
      )}
    </section>
  );
}
