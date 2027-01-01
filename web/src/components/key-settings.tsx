import { AdminOperation } from "../admin-operation";
import { errorMessage } from "../api";
import { useCallback, useEffect, useState } from "react";
import { CredentialForm } from "./credential-form";
import { allows, get, post, type Session } from "../api";
import { localDateTime } from "../lib/format";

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
  const [details, setDetails] = useState<KeyDetails>();
  const [name, setName] = useState("");
  const [expiration, setExpiration] = useState("");
  const [never, setNever] = useState(true);
  const [createBucket, setCreateBucket] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"settings" | "permissions">("settings");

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
    [keyId],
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
            : { expiration: new Date(expiration).toISOString() }),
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

  return (
    <CredentialForm
      title="Edit access key"
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (details && !busy && tab === "settings" && allows(session, AdminOperation.UpdateKey))
          void save();
      }}
      actions={<>
        <button type="button" className="secondary" onClick={onClose}>
          {tab === "settings" ? "Cancel" : "Done"}
        </button>
        {tab === "settings" && allows(session, AdminOperation.UpdateKey) && (
          <button className="primary" disabled={busy || !details || !name.trim()}>
            {busy ? "Saving…" : "Save changes"}
          </button>
        )}
      </>}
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
        <>
          <div className="detail-top key-detail-top">
            <div>
              <h2>{details.name || "Unnamed key"}</h2>
              <code title={details.accessKeyId}>{details.accessKeyId}</code>
            </div>
            <span className={`badge ${details.expired ? "badge-expired" : ""}`}>
              {details.expired ? "Expired" : "Active"}
            </span>
          </div>
          <div
            className="bucket-tabs"
            role="tablist"
            aria-label="Access key views"
          >
            {(
              [
                ["settings", "Settings"],
                ["permissions", "Bucket permissions"],
              ] as const
            ).map(([id, label]) => (
              <button
                type="button"
                role="tab"
                key={id}
                aria-selected={tab === id}
                className={tab === id ? "active" : ""}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="key-editor">
            {tab === "settings" && (
              <div className="editor-section">
                <div className="form-grid">
                  <label>
                    Name
                    <input
                      value={name}
                      disabled={
                        busy || !allows(session, AdminOperation.UpdateKey)
                      }
                      onChange={(event) => setName(event.target.value)}
                    />
                  </label>
                  <div className="field-stack">
                    <span className="field-label">Expiration</span>
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={never}
                        disabled={
                          busy || !allows(session, AdminOperation.UpdateKey)
                        }
                        onChange={(event) => setNever(event.target.checked)}
                      />
                      Never expires
                    </label>
                    {!never && (
                      <input
                        aria-label="Expiration (local time)"
                        type="datetime-local"
                        value={expiration}
                        disabled={
                          busy || !allows(session, AdminOperation.UpdateKey)
                        }
                        onChange={(event) => setExpiration(event.target.value)}
                      />
                    )}
                  </div>
                </div>
                <label className="permission-toggle">
                  <input
                    type="checkbox"
                    checked={createBucket}
                    disabled={
                      busy || !allows(session, AdminOperation.UpdateKey)
                    }
                    onChange={(event) => setCreateBucket(event.target.checked)}
                  />
                  <span>
                    <strong>Allow creating buckets</strong>
                    <small>Permit this access key to create new buckets.</small>
                  </span>
                </label>
              </div>
            )}

            {tab === "permissions" && (
              <div className="editor-section">
                <div className="editor-section-heading">
                  <div>
                    <h4>Bucket permissions</h4>
                    <p>Changes to these permissions take effect immediately.</p>
                  </div>
                </div>
                {details.buckets?.length ? (
                  <div className="permission-table">
                    <div className="permission-header" aria-hidden="true">
                      <span>Bucket</span>
                      <span>Read</span>
                      <span>Write</span>
                      <span>Owner</span>
                    </div>
                    {details.buckets.map((bucket) => (
                      <div className="permission-row" key={bucket.id}>
                        <div
                          className="permission-bucket"
                          title={bucket.globalAliases?.[0] || bucket.id}
                        >
                          <strong>
                            {bucket.globalAliases?.[0] || bucket.id}
                          </strong>
                          <small>{bucket.id}</small>
                        </div>
                        {(["read", "write", "owner"] as const).map(
                          (permission) => (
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
                          ),
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="editor-empty">
                    No bucket permissions. Open a bucket’s Permissions tab to grant access.
                  </p>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </CredentialForm>
  );
}
