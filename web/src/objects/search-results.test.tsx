import { expect, test } from "vitest";
import { searchPageItems } from "./search-results";
import type { ObjectItem } from "../s3/client";

// item constructs an object result for page-boundary testing.
function item(index: number): ObjectItem {
  return { key: `folder/file-${index}.txt`, size: index, modified: "" };
}

test("search page selection crosses streamed batch boundaries", () => {
  const batches = [
    Array.from({ length: 80 }, (_, index) => item(index)),
    Array.from({ length: 70 }, (_, index) => item(index + 80)),
    Array.from({ length: 50 }, (_, index) => item(index + 150)),
  ];
  expect(searchPageItems(batches, 0)).toHaveLength(100);
  expect(searchPageItems(batches, 0)[99].key).toBe(item(99).key);
  expect(searchPageItems(batches, 1)).toHaveLength(100);
  expect(searchPageItems(batches, 1)[0].key).toBe(item(100).key);
  expect(searchPageItems(batches, 1)[99].key).toBe(item(199).key);
  expect(searchPageItems(batches, 2)).toEqual([]);
  expect(batches.map((batch) => batch.length)).toEqual([80, 70, 50]);
});

test("search page selection does not copy objects from nonvisible pages", () => {
  const batches = Array.from({ length: 100 }, (_, index) => [item(index)]);
  const visible = searchPageItems(batches, 0, 10);
  expect(visible).toHaveLength(10);
  expect(visible[0].key).toBe(item(0).key);
  expect(visible[9].key).toBe(item(9).key);
  expect(searchPageItems(batches, 9, 10)).toHaveLength(10);
});
