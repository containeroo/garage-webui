import { Search } from "lucide-react";
import type { ReactNode } from "react";

/** ListSearch keeps filters and result counts together above a table. */
export function ListSearch({
  label,
  value,
  onChange,
  count,
  total,
  children,
  actions,
}: {
  /** Accessible search prompt. */
  label: string;
  /** Current search text. */
  value: string;
  /** Updates the list filter. */
  onChange: (value: string) => void;
  /** Rows matching the filters. */
  count: number;
  /** Rows before filtering. */
  total: number;
  /** Optional filters beside the search box. */
  children?: ReactNode;
  /** Status and controls aligned to the right. */
  actions?: ReactNode;
}) {
  return (
    <div className="list-search">
      <label>
        <Search size={16} />
        <input
          type="search"
          aria-label={label}
          placeholder={label + "…"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      {children}
      <span aria-live="polite">
        {count} of {total}
      </span>
      {actions}
    </div>
  );
}
