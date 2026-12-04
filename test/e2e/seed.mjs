import { seedKey } from "./seed-keys.mjs";
import { scanSeedIndices } from "./seed-state.mjs";

// Seed a new manual E2E bucket, fill missing deterministic keys, or append new keys.
const port = process.env.E2E_WEBUI_PORT || "18080";
const mode = process.env.E2E_SEED_MODE || "create";
const count = Number(process.env.E2E_OBJECT_COUNT || "1000");
const bucketName = process.env.E2E_BUCKET;
const directoryCount =
  process.env.E2E_DIRECTORY_COUNT === undefined
    ? undefined
    : Number(process.env.E2E_DIRECTORY_COUNT);

if (!["create", "resume", "append"].includes(mode)) {
  throw new Error("E2E_SEED_MODE must be create, resume or append");
}
if (
  !Number.isSafeInteger(count) ||
  count < 0 ||
  (mode === "append" && count === 0)
) {
  throw new Error(
    "E2E_OBJECT_COUNT must be a non-negative integer (positive for append)",
  );
}
if (
  directoryCount !== undefined &&
  (!Number.isSafeInteger(directoryCount) ||
    directoryCount < 1 ||
    (mode !== "append" && directoryCount > count))
) {
  throw new Error(
    "E2E_DIRECTORY_COUNT must be positive and, except in append mode, no greater than E2E_OBJECT_COUNT",
  );
}
if (mode !== "create" && (!bucketName || !bucketName.trim())) {
  throw new Error(
    "E2E_BUCKET is required for resume and append; no bucket will be created",
  );
}
if (mode === "create" && bucketName) {
  throw new Error("E2E_BUCKET is only supported for resume and append");
}

const origin = `http://localhost:${port}`;
const headers = { Origin: origin, "Content-Type": "application/json" };

async function request(path, options = {}) {
  const response = await fetch(new URL(path, origin), options);
  if (!response.ok)
    throw new Error(
      `${path}: HTTP ${response.status} ${await response.text()}`,
    );
  return response;
}

// Compose can report the Web UI container running before its API is ready.
for (let attempt = 0; ; attempt++) {
  try {
    await request("/api/session");
    break;
  } catch (error) {
    if (attempt >= 59) throw error;
    await new Promise((resolve) => setTimeout(resolve, 1000));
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

let bucket;
let bucketId;
if (mode === "create") {
  bucket = `manual-e2e-${Date.now()}`;
  const created = await request("/api/garage/CreateBucket", {
    method: "POST",
    headers: authenticated,
    body: JSON.stringify({ globalAlias: bucket }),
  });
  ({ id: bucketId } = await created.json());
  if (!bucketId) throw new Error("Garage did not return a bucket ID");
} else {
  bucket = bucketName;
  const response = await request("/api/garage/ListBuckets", {
    headers: authenticated,
  });
  const buckets = await response.json();
  const matches = buckets.filter((entry) =>
    entry.globalAliases?.includes(bucket),
  );
  if (matches.length !== 1 || !matches[0].id)
    throw new Error(
      `Could not uniquely resolve existing Garage bucket ${bucket}`,
    );
  bucketId = matches[0].id;
}

// Resume uses an index bitmap so even interrupted concurrent uploads are detected correctly.
// Append finds the largest existing index, leaving all existing keys untouched.
let existing;
let start = 0;
let end = count;
if (mode !== "create") {
  existing = mode === "resume" ? new Uint8Array(count) : undefined;
  let maxIndex = -1;
  console.log(`Scanning existing seed objects in ${bucket}...`);
  const response = await request("/api/objects/search", {
    method: "POST",
    headers: authenticated,
    body: JSON.stringify({ bucketId, query: "report-" }),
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
}

const total =
  mode === "resume"
    ? count - existing.reduce((sum, found) => sum + found, 0)
    : count;
console.log(
  `${mode}: ${total.toLocaleString()} new objects in ${bucket} (indices ${start.toLocaleString()}–${Math.max(start, end - 1).toLocaleString()})`,
);

async function upload(index) {
  const key = seedKey(index, directoryCount);
  const signed = await request("/api/uploads/presign", {
    method: "POST",
    headers: authenticated,
    body: JSON.stringify({ bucketId, key, size: 1 }),
  });
  const { url } = await signed.json();
  const response = await fetch(url, { method: "PUT", body: "x" });
  if (!response.ok)
    throw new Error(`Upload failed for ${key}: HTTP ${response.status}`);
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
