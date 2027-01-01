import { Check, Copy, Search } from "lucide-react";
import { useEffect, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import { DialogPanel } from "../ui/dialog";

// CredentialForm keeps credential editors in the same scrollable dialog layout.
export function CredentialForm({
  title,
  expired,
  onClose,
  onSubmit,
  children,
  actions,
}: {
  /** Accessible dialog title. */
  title: string;
  /** Credential status shown next to the title. */
  expired?: boolean;
  /** Dismisses the editor. */
  onClose: () => void;
  /** Saves the editable credential settings. */
  onSubmit: NonNullable<ComponentProps<"form">["onSubmit"]>;
  /** Fields and permission controls. */
  children: ReactNode;
  /** Buttons shown below the scrollable fields. */
  actions: ReactNode;
}) {
  return (
    <DialogPanel
      title={title}
      status={
        expired !== undefined && (
          <span className="credential-status">
            <span className={expired ? "dot warning" : "dot"} />
            {expired ? "Expired" : "Active"}
          </span>
        )
      }
      onClose={onClose}
      className="token-dialog"
    >
      <form className="token-form" onSubmit={onSubmit}>
        <div className="token-form-scroll">{children}</div>
        <div className="modal-actions token-form-actions">{actions}</div>
      </form>
    </DialogPanel>
  );
}

/** CredentialID copies the public credential ID and leaves it selectable if clipboard access fails. */
function CredentialID({
  id,
  label,
}: {
  /** Tooltip and accessible name for the copy action. */
  label: string;
  /** Public identifier, never the credential secret. */
  id: string;
}) {
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timeout = window.setTimeout(() => setFeedback(""), 2000);
    return () => window.clearTimeout(timeout);
  }, [feedback]);

  /** copy writes only the identifier to the clipboard. */
  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      setFeedback("Copied");
    } catch {
      setFeedback("Select the ID to copy it manually.");
    }
  }

  return (
    <div className="credential-id">
      <code>{id}</code>
      <button
        type="button"
        className="icon-button"
        onClick={copy}
        title={label}
        aria-label={label}
      >
        {feedback === "Copied" ? <Check size={15} /> : <Copy size={15} />}
      </button>
      <small role="status">{feedback}</small>
    </div>
  );
}

/** useCredentialDraft keeps unsaved settings and filters across tab changes. */
export function useCredentialDraft() {
  const [name, setName] = useState("");
  const [expiration, setExpiration] = useState("");
  const [never, setNever] = useState(true);
  const [tab, setTab] = useState<"settings" | "permissions">("settings");
  const [filter, setFilter] = useState("");
  return {
    name,
    setName,
    expiration,
    setExpiration,
    never,
    setNever,
    tab,
    setTab,
    filter,
    setFilter,
  };
}

/** CredentialFields shares the settings and tab layout while each editor owns its permissions. */
export function CredentialFields({
  kind,
  id,
  draft,
  disabled,
  checked,
  onCheck,
  count,
  children,
}: {
  /** Credential type determines the labels used in the editor. */
  kind: "access key" | "admin token";
  /** Public ID, absent when creating a token. */
  id?: string | null;
  /** Editable values shared across both tabs. */
  draft: ReturnType<typeof useCredentialDraft>;
  /** Locks settings during requests or for read-only users. */
  disabled: boolean;
  /** Current value of the credential-wide permission. */
  checked: boolean;
  /** Updates the credential-wide permission. */
  onCheck: (checked: boolean) => void;
  /** Summary of all grants, independent of the filter. */
  count: string;
  /** Permission rows and save behavior for this credential. */
  children: ReactNode;
}) {
  const {
    name,
    setName,
    expiration,
    setExpiration,
    never,
    setNever,
    tab,
    setTab,
    filter,
    setFilter,
  } = draft;
  const key = kind === "access key";
  const permissions = key ? "Bucket permissions" : "Allowed operations";
  const search = key ? "Filter buckets" : "Filter operations";
  return (
    <>
      {id && <CredentialID id={id} label={`Copy ${kind} ID`} />}
      <div className="bucket-tabs" role="tablist" aria-label={`${kind} views`}>
        {(
          [
            ["settings", "Settings"],
            ["permissions", permissions],
          ] as const
        ).map(([value, label]) => (
          <button
            type="button"
            role="tab"
            key={value}
            aria-selected={tab === value}
            onClick={() => setTab(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "settings" ? (
        <div className="editor-section">
          <label className="field-stack">
            Name
            <textarea
              className="credential-name"
              rows={2}
              required
              spellCheck={false}
              value={name}
              disabled={disabled}
              onChange={(event) =>
                setName(event.target.value.replace(/[\r\n]/g, ""))
              }
            />
          </label>
          <div className="credential-expiration">
            <label className="field-stack">
              Expiration
              <select
                value={never ? "never" : "date"}
                disabled={disabled}
                onChange={(event) => setNever(event.target.value === "never")}
              >
                <option value="never">Never expires</option>
                <option value="date">Set date and time</option>
              </select>
            </label>
            {!never && (
              <input
                aria-label="Expiration (local time)"
                type="datetime-local"
                required
                value={expiration}
                disabled={disabled}
                onChange={(event) => setExpiration(event.target.value)}
              />
            )}
          </div>

          <label className="credential-toggle">
            <input
              type="checkbox"
              disabled={disabled}
              checked={checked}
              onChange={(event) => onCheck(event.target.checked)}
            />
            {key ? "Allow this key to create buckets" : "Allow all operations"}
          </label>
        </div>
      ) : (
        <fieldset className="scope-fieldset">
          <legend className="scope-heading">
            {permissions}
            <small aria-live="polite">{count}</small>
          </legend>
          <div className="scope-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label={search}
              placeholder={search + "…"}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          {children}
        </fieldset>
      )}
    </>
  );
}
