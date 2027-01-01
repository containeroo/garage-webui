import { strict as assert } from "node:assert";
import { test } from "node:test";
import { seedKey } from "./seed-keys.mjs";

let runID = 0;
function fixture(t, truncated = false) {
  const buckets = new Map();
  const uploads = [];
  const env = { ...process.env };
  t.after(() => {
    process.env = env;
  });
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path === "/upload") {
      const { bucketId, key, size } = JSON.parse(
        new URL(url).searchParams.get("data"),
      );
      assert.equal(options.method, "PUT");
      assert.equal(Buffer.byteLength(options.body), size);
      assert(!buckets.get(bucketId).has(key), "attempted overwrite: " + key);
      buckets.get(bucketId).add(key);
      uploads.push(key);
      return new Response(null);
    }
    const data = options.body ? JSON.parse(options.body) : {};
    switch (path) {
      case "/demo/api/session":
        return Response.json({});
      case "/demo/api/login":
        return new Response(null, {
          headers: { "Set-Cookie": "session=test; Path=/" },
        });
      case "/demo/api/garage/ListBuckets":
        return Response.json(
          [...buckets.keys()].map((id) => ({ id, globalAliases: [id] })),
        );
      case "/demo/api/garage/CreateBucket":
        assert(!buckets.has(data.globalAlias));
        buckets.set(data.globalAlias, new Set());
        return Response.json({ id: data.globalAlias });
      case "/demo/api/objects/search": {
        const items = [...buckets.get(data.bucketId)]
          .filter((key) => key.includes(data.query))
          .map((key) => ({ key }));
        return new Response(
          JSON.stringify({ type: "batch", items }) +
            "\n" +
            (truncated ? "" : '{"type":"done"}\n'),
        );
      }
      case "/demo/api/uploads/presign":
        return Response.json({
          url:
            "http://localhost/upload?data=" + encodeURIComponent(options.body),
        });
      default:
        assert.fail(path);
    }
  });
  async function run(mode, count = 5) {
    process.env = {
      ...env,
      ROUTE_PREFIX: "/demo/",
      SEED_MODE: mode,
      SEED_BUCKET: "scale",
      SEED_OBJECT_COUNT: String(count),
      SEED_DIRECTORY_COUNT: "4",
    };
    await import("./seed.mjs?run=" + ++runID);
  }
  return { buckets, uploads, run };
}

test("samples create five buckets and preserve existing objects on repeat runs", async (t) => {
  const { buckets, uploads, run } = fixture(t);
  await run("samples");
  assert.deepEqual([...buckets.keys()].sort(), [
    "backups",
    "documents",
    "empty",
    "logs",
    "media",
  ]);
  assert.equal(buckets.get("empty").size, 0);
  for (const name of ["backups", "documents", "logs", "media"])
    assert(buckets.get(name).size > 0);
  const key = uploads[0];
  buckets.get("documents").delete(key);
  uploads.length = 0;
  await run("samples");
  assert.deepEqual(uploads, [key]);
});

test("large creates a bucket, resume fills holes and append skips existing indices", async (t) => {
  const { buckets, uploads, run } = fixture(t);
  await assert.rejects(run("resume"), /Cannot resolve/);
  await assert.rejects(run("append"), /Cannot resolve/);
  await run("large");
  assert.equal(buckets.get("scale").size, 5);
  uploads.length = 0;
  await run("large");
  assert.deepEqual(uploads, []);
  buckets.get("scale").delete(seedKey(1, 4));
  await run("append", 2);
  assert.deepEqual(uploads, [seedKey(5, 4), seedKey(6, 4)]);
  await run("resume");
  assert.deepEqual(uploads.slice(2), [seedKey(1, 4)]);
});

test("incomplete scans prevent uploads", async (t) => {
  const { buckets, uploads, run } = fixture(t, true);
  buckets.set("scale", new Set());
  for (const mode of ["samples", "large", "resume", "append"])
    await assert.rejects(run(mode), /ended before completion/);
  assert.deepEqual(uploads, []);
});
