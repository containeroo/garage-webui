import { strict as assert } from "node:assert";
import { test } from "node:test";
import { scanSeedIndices, seedIndex } from "./seed-state.mjs";

function stream(...chunks) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks)
        controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
}

test("recognizes keys in the large seed layout", () => {
  assert.equal(seedIndex("folder-0/report-00000000.txt", 64_000), 0);
  assert.equal(seedIndex("folder-58000/report-00250000.txt", 64_000), 250_000);
  assert.equal(seedIndex("folder-999/report-00000001.txt", 64_000), null);
  assert.equal(seedIndex("folder-0/report-00000000.txt", undefined), null);
});

test("recognizes keys in the nested seed layout", () => {
  assert.equal(seedIndex("backups/1/report-00000100.txt"), 100);
  assert.equal(seedIndex("backups/0/report-00000100.txt"), null);
  assert.equal(seedIndex("unrelated/report-00000100.txt"), null);
});

test("reads partial NDJSON chunks and ignores unrelated filenames", async () => {
  const indices = [];
  const body = stream(
    '{"type":"batch","scanned":1000,"items":[{"key":"folder-0/report-00000000.txt"},',
    '{"key":"unrelated/report-00000001.txt"},',
    '{"key":"folder-1/report-00000001.txt"}]}\n{"type":"do',
    'ne"}\n',
  );
  const result = await scanSeedIndices(body, 64_000, (index) =>
    indices.push(index),
  );
  assert.deepEqual(indices, [0, 1]);
  assert.deepEqual(result, { scanned: 1000, found: 2 });
});

test("rejects a truncated listing instead of assuming all keys were read", async () => {
  const body = stream('{"type":"batch","scanned":1,"items":[]}\n');
  await assert.rejects(
    () => scanSeedIndices(body, 64_000, () => {}),
    /before completion/,
  );
});

test("rejects a streamed search error", async () => {
  const body = stream('{"type":"error","message":"cannot search objects"}\n');
  await assert.rejects(
    () => scanSeedIndices(body, 64_000, () => {}),
    /cannot search objects/,
  );
});

test("rejects a wrong directory count before resuming", async () => {
  const body = stream(
    '{"type":"batch","scanned":1,"items":[{"key":"folder-18000/report-00050000.txt"}]}\n{"type":"done"}\n',
  );
  await assert.rejects(
    () => scanSeedIndices(body, 64_000, () => {}),
    /do not match SEED_DIRECTORY_COUNT/,
  );
});
