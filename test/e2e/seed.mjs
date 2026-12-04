// Populate a new bucket in the dedicated manual-test stack through the Web UI APIs.
const port = process.env.E2E_WEBUI_PORT || "18080";
const count = Number(process.env.E2E_OBJECT_COUNT || "1000");
if (!Number.isSafeInteger(count) || count < 0) {
  throw new Error("E2E_OBJECT_COUNT must be a non-negative integer");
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

// Compose reports a started container before the application is necessarily ready.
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
const bucket = `manual-e2e-${Date.now()}`;
const created = await request("/api/garage/CreateBucket", {
  method: "POST",
  headers: authenticated,
  body: JSON.stringify({ globalAlias: bucket }),
});
const { id: bucketId } = await created.json();
if (!bucketId) throw new Error("Garage did not return a bucket ID");
console.log(`Seeding ${count.toLocaleString()} objects into ${bucket}...`);

async function upload(index) {
  const key = `backups/${Math.floor(index / 100)}/report-${String(index).padStart(8, "0")}.txt`;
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

// Provision the scoped key before issuing concurrent uploads.
if (count > 0) await upload(0);
for (let start = 1; start < count; start += 20) {
  await Promise.all(
    Array.from({ length: Math.min(20, count - start) }, (_, offset) =>
      upload(start + offset),
    ),
  );
  const completed = Math.min(count, start + 20);
  if (
    completed === count ||
    Math.floor((start - 1) / 5000) < Math.floor((completed - 1) / 5000)
  ) {
    console.log(
      `Seeded ${completed.toLocaleString()} / ${count.toLocaleString()} objects`,
    );
  }
}
console.log(`Ready: bucket ${bucket} (${count.toLocaleString()} objects)`);
