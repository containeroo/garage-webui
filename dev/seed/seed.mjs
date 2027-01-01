import { execFileSync, spawn } from "node:child_process";
import { constants } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { seedKey } from "./seed-keys.mjs";
import { samples } from "./samples.mjs";
import { scanKeys, scanSeedIndices } from "./seed-state.mjs";

const port = process.env.SEED_WEBUI_PORT || "8080";
const prefix = (process.env.ROUTE_PREFIX || "").replace(/\/$/, "");
const mode = process.env.SEED_MODE || "samples";
const count = Number(process.env.SEED_OBJECT_COUNT || "1000");
const bucketName = process.env.SEED_BUCKET;
const directoryCount =
  process.env.SEED_DIRECTORY_COUNT === undefined
    ? undefined
    : Number(process.env.SEED_DIRECTORY_COUNT);

if (!["samples", "large", "resume", "append"].includes(mode)) {
  throw new Error("SEED_MODE must be samples, large, resume or append");
}
if (
  !Number.isSafeInteger(count) ||
  count < 0 ||
  (mode === "append" && count === 0)
) {
  throw new Error(
    "SEED_OBJECT_COUNT must be a non-negative integer (positive for append)",
  );
}
if (
  mode !== "samples" &&
  directoryCount !== undefined &&
  (!Number.isSafeInteger(directoryCount) ||
    directoryCount < 1 ||
    (mode !== "append" && directoryCount > count))
) {
  throw new Error(
    "SEED_DIRECTORY_COUNT must be positive and, except in append mode, no greater than SEED_OBJECT_COUNT",
  );
}
if (mode !== "samples" && (!bucketName || !bucketName.trim())) {
  throw new Error("SEED_BUCKET is required for scale data");
}
const origin = `http://localhost:${port}`;
const headers = { Origin: origin, "Content-Type": "application/json" };

async function request(path, options = {}) {
  const response = await fetch(origin + prefix + path, options);
  if (!response.ok)
    throw new Error(
      `${path}: HTTP ${response.status} ${await response.text()}`,
    );
  return response;
}

const sessionURL = origin + prefix + "/api/session";

async function ready() {
  try {
    const response = await fetch(sessionURL, {
      signal: AbortSignal.timeout(2000),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

async function startWebUI() {
  if (await ready()) return null;
  execFileSync("make", ["dev-up", "build"], { stdio: "inherit" });

  // A concurrent make run may have finished while we built the binary.
  if (await ready()) return null;
  const child = spawn(
    "bin/garage-webui",
    [
      `--listen-address=127.0.0.1:${port}`,
      "--management-listen-address=127.0.0.1:0",
    ],
    { stdio: "inherit" },
  );

  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  function interrupt(signal) {
    child.kill();
    process.exit(128 + constants.signals[signal]);
  }
  for (const signal of signals) process.once(signal, interrupt);
  child.once("close", () => {
    for (const signal of signals) process.off(signal, interrupt);
  });
  return child;
}

// Node disposes only the server this run started, including on login or upload failure.
using server = await startWebUI();
if (server) {
  const deadline = Date.now() + 60000;
  while (!(await ready())) {
    if (server.exitCode !== null || server.signalCode || Date.now() >= deadline)
      throw new Error(`Development Web UI failed to start at ${sessionURL}`);
    await delay(250);
  }
}

const login = await request("/api/login", {
  method: "POST",
  headers,
  body: JSON.stringify({ kind: "admin", token: "local-garage-admin-token" }),
});
const cookie = login.headers
  .getSetCookie()
  .map((value) => value.split(";")[0])
  .join("; ");
if (!cookie) throw new Error("Login did not return a session cookie");
const authenticated = { ...headers, Cookie: cookie };

const response = await request("/api/garage/ListBuckets", {
  headers: authenticated,
});
const buckets = await response.json();

async function post(path, data) {
  return request(path, {
    method: "POST",
    headers: authenticated,
    body: JSON.stringify(data),
  });
}

async function resolveBucket(name, create) {
  const matches = buckets.filter((entry) =>
    entry.globalAliases?.includes(name),
  );
  if (matches.length === 1 && matches[0].id) return matches[0].id;
  if (matches.length || !create)
    throw new Error("Cannot resolve bucket " + name);
  const created = await post("/api/garage/CreateBucket", { globalAlias: name });
  const { id } = await created.json();
  if (!id) throw new Error("Garage did not return a bucket ID");
  return id;
}

async function put(bucketId, key, body) {
  const signed = await post("/api/uploads/presign", {
    bucketId,
    key,
    size: Buffer.byteLength(body),
  });
  const { url } = await signed.json();
  const result = await fetch(url, { method: "PUT", body });
  if (!result.ok)
    throw new Error("Upload failed for " + key + ": HTTP " + result.status);
}

async function populateSamples() {
  for (const [name, files] of Object.entries(samples)) {
    const id = await resolveBucket(name, true);
    const missing = new Map(Object.entries(files));
    if (missing.size) {
      // Every sample filename has an extension. Scan once per bucket.
      const inventory = await post("/api/objects/search", {
        bucketId: id,
        query: ".",
      });
      await scanKeys(inventory.body, (key) => missing.delete(key));
      for (const [key, body] of missing) await put(id, key, body);
    }
    console.log(name + ": " + missing.size + " new objects");
  }
}

if (mode === "samples") await populateSamples();
else await populateScale(bucketName);

async function populateScale(bucket) {
  const bucketId = await resolveBucket(bucket, mode === "large");
  // Resume uses an index bitmap so even interrupted concurrent uploads are detected correctly.
  // Append finds the largest existing index, leaving all existing keys untouched.

  let start = 0;
  let end = count;
  const existing = mode !== "append" ? new Uint8Array(count) : undefined;
  let maxIndex = -1;
  console.log(`Scanning existing seed objects in ${bucket}...`);
  const response = await post("/api/objects/search", {
    bucketId,
    query: "report-",
  });
  const stats = await scanSeedIndices(
    response.body,
    directoryCount,
    (index) => {
      if (existing && index < existing.length) existing[index] = 1;
      if (index > maxIndex) maxIndex = index;
    },
  );
  console.log(
    `Scanned ${stats.scanned.toLocaleString()} objects; found ${stats.found.toLocaleString()} matching seed keys`,
  );
  if (mode === "append") {
    start = maxIndex + 1;
    end = start + count;
    if (!Number.isSafeInteger(end))
      throw new Error("seed index exceeds safe integer range");
  }

  const total =
    mode !== "append"
      ? count - existing.reduce((sum, found) => sum + found, 0)
      : count;
  console.log(
    `${mode}: ${total.toLocaleString()} new objects in ${bucket} (indices ${start.toLocaleString()}–${Math.max(start, end - 1).toLocaleString()})`,
  );

  function upload(index) {
    return put(bucketId, seedKey(index, directoryCount), "x");
  }

  let completed = 0;
  let batch = [];
  let initialized = false;
  async function flush() {
    if (batch.length === 0) return;
    await Promise.all(batch.map(upload));
    completed += batch.length;
    batch = [];
    if (completed % 5000 < 20 || completed === total) {
      console.log(
        `Uploaded ${completed.toLocaleString()} / ${total.toLocaleString()} new objects`,
      );
    }
  }

  for (let index = start; index < end; index++) {
    if (existing?.[index]) continue;
    // Provision the bucket-scoped key once before issuing concurrent uploads.
    if (!initialized) {
      await upload(index);
      initialized = true;
      completed++;
      continue;
    }
    batch.push(index);
    if (batch.length === 20) await flush();
  }
  await flush();
  console.log(
    `Ready: ${bucket} (${completed.toLocaleString()} objects uploaded by this run)`,
  );
}
