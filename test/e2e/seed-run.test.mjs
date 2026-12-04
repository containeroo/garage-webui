import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";
import { seedKey } from "./seed-keys.mjs";

const run = promisify(execFile);
const script = join(dirname(fileURLToPath(import.meta.url)), "seed.mjs");

async function fixture(initialKeys, truncated = false) {
  const objects = new Set(initialKeys);
  const uploads = [];
  let creates = 0;
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    const json = body && pathname.startsWith("/api/") ? JSON.parse(body) : {};

    const reply = (status, content, headers = {}) => {
      response.writeHead(status, {
        "Content-Type": "application/json",
        ...headers,
      });
      response.end(
        typeof content === "string" ? content : JSON.stringify(content),
      );
    };

    switch (pathname) {
      case "/api/session":
        reply(200, {});
        return;
      case "/api/login":
        reply(204, "", { "Set-Cookie": "session=test; Path=/; HttpOnly" });
        return;
      case "/api/garage/ListBuckets":
        reply(200, [{ id: "bucket-id", globalAliases: ["manual-e2e-test"] }]);
        return;
      case "/api/garage/CreateBucket":
        creates++;
        reply(200, { id: "bucket-id" });
        return;
      case "/api/objects/search":
        assert.equal(json.bucketId, "bucket-id");
        assert.equal(json.query, "report-");
        response.writeHead(200, { "Content-Type": "application/x-ndjson" });
        response.write(
          `${JSON.stringify({
            type: "batch",
            scanned: objects.size,
            items: [...objects].map((key) => ({ key })),
          })}\n`,
        );
        if (!truncated) response.write('{"type":"done"}\n');
        response.end();
        return;
      case "/api/uploads/presign":
        reply(200, {
          url: `http://localhost:${server.address().port}/seed-put?key=${encodeURIComponent(json.key)}`,
        });
        return;
      case "/seed-put": {
        const key = new URL(request.url, "http://localhost").searchParams.get(
          "key",
        );
        uploads.push(key);
        objects.add(key);
        reply(200, {});
        return;
      }
      default:
        reply(404, "not found");
    }
  });
  await new Promise((resolve) => server.listen(0, resolve));
  return {
    objects,
    uploads,
    get creates() {
      return creates;
    },
    port: server.address().port,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  };
}

function seedEnv(port, mode, count, directoryCount) {
  return {
    ...process.env,
    E2E_WEBUI_PORT: String(port),
    E2E_SEED_MODE: mode,
    E2E_BUCKET: mode === "create" ? "" : "manual-e2e-test",
    E2E_OBJECT_COUNT: String(count),
    E2E_DIRECTORY_COUNT: String(directoryCount),
  };
}

test("resume uploads only holes left by an interrupted run", async (t) => {
  const original = [0, 1, 3].map((index) => seedKey(index, 4));
  const api = await fixture(original);
  t.after(api.close);
  const { stdout } = await run(process.execPath, [script], {
    env: seedEnv(api.port, "resume", 5, 4),
  });
  assert.deepEqual(
    new Set(api.uploads),
    new Set([seedKey(2, 4), seedKey(4, 4)]),
  );
  assert.equal(api.objects.size, 5);
  assert.equal(api.creates, 0);
  assert.match(stdout, /2 new objects/);
});

test("append adds indices above the largest existing index without overwriting", async (t) => {
  const original = [0, 2].map((index) => seedKey(index, 4));
  const api = await fixture(original);
  t.after(api.close);
  const { stdout } = await run(process.execPath, [script], {
    env: seedEnv(api.port, "append", 3, 4),
  });
  assert.deepEqual(
    new Set(api.uploads),
    new Set([3, 4, 5].map((index) => seedKey(index, 4))),
  );
  assert.equal(api.objects.size, 5);
  assert.equal(api.creates, 0);
  assert.match(stdout, /3 new objects/);
});

test("resume refuses to upload anything when the inventory stream is incomplete", async (t) => {
  const api = await fixture([seedKey(0, 4)], true);
  t.after(api.close);
  await assert.rejects(
    run(process.execPath, [script], { env: seedEnv(api.port, "resume", 5, 4) }),
  );
  assert.deepEqual(api.uploads, []);
  assert.equal(api.creates, 0);
});

test("create mode retains the existing create-a-new-bucket behavior", async (t) => {
  const api = await fixture([]);
  t.after(api.close);
  const { stdout } = await run(process.execPath, [script], {
    env: seedEnv(api.port, "create", 3, 3),
  });
  assert.equal(api.creates, 1);
  assert.equal(api.objects.size, 3);
  assert.match(stdout, /Ready: manual-e2e-/);
});
