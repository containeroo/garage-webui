import type { ObjectItem } from "../s3/client";

/** searchPageItems selects one visible page without flattening or sorting all received matches. */
export function searchPageItems(
  batches: readonly (readonly ObjectItem[])[],
  page: number,
  pageSize = 100,
): ObjectItem[] {
  const start = page * pageSize;
  const end = start + pageSize;
  const result: ObjectItem[] = [];
  let offset = 0;

  for (const batch of batches) {
    const next = offset + batch.length;
    if (next > start && offset < end) {
      result.push(
        ...batch.slice(
          Math.max(0, start - offset),
          Math.min(batch.length, end - offset),
        ),
      );
    }
    offset = next;
    if (offset >= end) break;
  }

  return result;
}
