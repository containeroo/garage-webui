// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { streamSearchObjects, type SearchBatch } from "../s3/client";

const encoder = new TextEncoder();

// chunks converts arbitrary network chunks into a readable byte stream.
function chunks(parts: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("streamed search parses split JSON and UTF-8 and uses the route prefix", async () => {
  vi.stubGlobal("document", { baseURI: "http://localhost:8080/garage/" });
  const ndjson =
    JSON.stringify({
      type: "batch",
      items: [{ key: "café.txt", size: 1, modified: "" }],
      scanned: 100,
    }) +
    "\n" +
    JSON.stringify({ type: "batch", items: [], scanned: 8 }) +
    "\n" +
    JSON.stringify({ type: "done" }) +
    "\n";
  const bytes = encoder.encode(ndjson);
  const boundary = bytes.indexOf(0xc3) + 1;
  const fetchMock = vi.fn(
    async (_url: URL, _options: RequestInit) =>
      new Response(
        chunks([
          bytes.slice(0, boundary),
          bytes.slice(boundary, boundary + 3),
          bytes.slice(boundary + 3),
        ]),
        {
          status: 200,
          headers: { "Content-Type": "application/x-ndjson" },
        },
      ),
  );
  vi.stubGlobal("fetch", fetchMock);

  const received: SearchBatch[] = [];
  await streamSearchObjects(
    "bucket",
    "folder/",
    "café",
    new AbortController().signal,
    (batch) => received.push(batch),
  );
  expect(received).toEqual([
    { items: [{ key: "café.txt", size: 1, modified: "" }], scanned: 100 },
    { items: [], scanned: 8 },
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0].href).toBe(
    "http://localhost:8080/garage/api/objects/search",
  );
  expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
    bucketId: "bucket",
    prefix: "folder/",
    query: "café",
  });
});

test("streamed search exposes server failures after the first batch", async () => {
  vi.stubGlobal("document", { baseURI: "http://localhost:8080/" });
  const payload = [
    { type: "batch", items: [], scanned: 12 },
    { type: "error", message: "cannot search objects" },
  ]
    .map((event) => JSON.stringify(event) + "\n")
    .join("");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(chunks([encoder.encode(payload)]))),
  );

  const received: SearchBatch[] = [];
  await expect(
    streamSearchObjects(
      "bucket",
      "",
      "test",
      new AbortController().signal,
      (batch) => received.push(batch),
    ),
  ).rejects.toThrow("cannot search objects");
  expect(received).toHaveLength(1);
});

test("streamed search rejects truncated streams instead of claiming completion", async () => {
  vi.stubGlobal("document", { baseURI: "http://localhost:8080/" });
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          chunks([
            encoder.encode(
              JSON.stringify({ type: "batch", items: [], scanned: 1 }) + "\n",
            ),
          ]),
        ),
    ),
  );

  await expect(
    streamSearchObjects(
      "bucket",
      "",
      "file",
      new AbortController().signal,
      () => {},
    ),
  ).rejects.toThrow("search stream ended before completion");
});

test("streamed search preserves API errors before the first result", async () => {
  vi.stubGlobal("document", { baseURI: "http://localhost:8080/" });
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: "invalid search request", problems: {} }),
          {
            status: 400,
            headers: { "Content-Type": "application/json" },
          },
        ),
    ),
  );

  await expect(
    streamSearchObjects(
      "bucket",
      "",
      "file",
      new AbortController().signal,
      () => {},
    ),
  ).rejects.toThrow("invalid search request");
});
