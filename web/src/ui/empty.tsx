import { Box } from "lucide-react";

/** Empty presents a consistent no-data state with optional recovery guidance. */
export function Empty({
  text,
  detail,
}: {
  /** Primary message for an empty or unavailable-data state. */
  text: string;
  /** Optional context or recovery guidance beneath the main text. */
  detail?: string;
}) {
  return (
    <div className="empty">
      <Box size={22} />
      <strong>{text}</strong>
      {detail && <span>{detail}</span>}
    </div>
  );
}
