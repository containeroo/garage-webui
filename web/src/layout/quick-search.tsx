import { useEffect, useState } from "react";
import { Database, KeyRound, ShieldCheck } from "lucide-react";
import { AdminOperation } from "../api/admin-operation";
import {
  allows,
  errorMessage,
  get,
  type AccessKey,
  type Bucket,
  type Session,
} from "../api/client";
import type { Token } from "../credentials/admin-tokens";
import { DialogPanel } from "../ui/dialog";

/** QuickSearch loads token metadata only while the dialog is open. */
export function QuickSearch({
  session,
  buckets,
  keys,
  onClose,
  onBucket,
  onCredential,
}: {
  /** Limits search to the current user's resources. */
  session: Session;
  /** Visible buckets. */
  buckets: Bucket[];
  /** Visible access keys. */
  keys: AccessKey[];
  /** Dismisses the search dialog. */
  onClose: () => void;
  /** Opens a bucket's objects. */
  onBucket: (bucket: Bucket) => void;
  /** Opens the filtered credential list. */
  onCredential: (page: "keys" | "tokens", query: string) => void;
}) {
  const perGroup = 8;
  const [query, setQuery] = useState("");
  const [tokens, setTokens] = useState<Pick<Token, "name" | "id">[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!allows(session, AdminOperation.ListAdminTokens)) return;
    const controller = new AbortController();
    const { signal } = controller;
    get<Array<Pick<Token, "name" | "id">>>(AdminOperation.ListAdminTokens, "", {
      signal,
    })
      .then((result) => {
        if (!signal.aborted)
          setTokens(result.map(({ name, id }) => ({ name, id })));
      })
      .catch((cause) => {
        if (!signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [session]);
  const term = query.trim().toLowerCase();
  const results = [
    ...buckets
      .filter((b) =>
        [b.id, ...(b.globalAliases ?? [])].some((v) =>
          v.toLowerCase().includes(term),
        ),
      )
      .slice(0, perGroup)
      .map((b) => ({
        label: b.globalAliases?.[0] || b.id,
        icon: Database,
        kind: "Bucket",
        open: () => onBucket(b),
      })),
    ...keys
      .filter((k) =>
        [k.id, k.name || ""].some((v) => v.toLowerCase().includes(term)),
      )
      .slice(0, perGroup)
      .map((k) => ({
        label: k.name || k.id,
        icon: KeyRound,
        kind: "Access key",
        open: () => onCredential("keys", k.id),
      })),
    ...tokens
      .filter(
        ({ name, id }) =>
          name.toLowerCase().includes(term) || id?.toLowerCase().includes(term),
      )
      .slice(0, perGroup)
      .map(({ name, id }) => ({
        label: name,
        icon: ShieldCheck,
        kind: "Admin token",
        open: () => onCredential("tokens", id || name),
      })),
  ];
  return (
    <DialogPanel
      title="Quick search"
      onClose={onClose}
      className="quick-search"
    >
      <input
        type="search"
        autoFocus
        aria-label="Search resources"
        placeholder="Search by name or ID…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {error && <p role="alert">{error}</p>}
      {!results.length && <p>No matches</p>}
      {results.map(({ label, icon: Icon, kind, open }, i) => (
        <button
          key={i}
          onClick={() => {
            onClose();
            open();
          }}
        >
          <Icon size={16} />
          <span>{label}</span>
          <small>{kind}</small>
        </button>
      ))}
    </DialogPanel>
  );
}
