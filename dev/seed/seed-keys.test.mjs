import { strict as assert } from "node:assert";
import { test } from "node:test";
import { seedKey } from "./seed-keys.mjs";

test("distributes one million unique keys across exactly 64,000 directories", () => {
  const counts = new Map();
  for (let index = 0; index < 1_000_000; index++) {
    const key = seedKey(index, 64_000);
    const [directory, filename] = key.split("/");
    assert.equal(filename, `report-${String(index).padStart(8, "0")}.txt`);
    counts.set(directory, (counts.get(directory) || 0) + 1);
  }
  assert.equal(counts.size, 64_000);
  for (const count of counts.values()) assert.ok(count === 15 || count === 16);
});

test("preserves the default nested layout", () => {
  assert.equal(seedKey(100), "backups/1/report-00000100.txt");
});
