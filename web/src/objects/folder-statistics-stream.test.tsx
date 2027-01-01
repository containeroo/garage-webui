// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { streamFolderStatistics, type FolderStatistics } from "../s3/client";

function ndjsonResponse(chunks: string[]) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
    { status: 200 },
  );
}

afterEach(() => vi.unstubAllGlobals());

test("folder statistics parse split NDJSON progress and completion", async () => {
  const fetch = vi.fn(async (_url: URL, _options: RequestInit) =>
    ndjsonResponse([
      '{"type":"progress","bytes":12,"objects":1,"lastMod',
      'ified":"2026-12-01T00:00:00Z"}\n',
      '{"type":"progress","bytes":30,"objects":2,"lastModified":"2026-12-02T00:00:00Z"}\n{"type":"done"}\n',
    ]),
  );
  vi.stubGlobal("fetch", fetch);
  const received: FolderStatistics[] = [];
  await streamFolderStatistics(
    "bucket",
    "dir/",
    new AbortController().signal,
    (result) => received.push(result),
  );
  expect(received).toHaveLength(2);
  expect(received[1]).toEqual({
    bytes: 30,
    objects: 2,
    lastModified: "2026-12-02T00:00:00Z",
  });
  expect(fetch.mock.calls[0][0].toString()).toContain("api/objects/statistics");
});

test("folder statistics require completion and reject malformed counters", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      ndjsonResponse([
        '{"type":"progress","bytes":0,"objects":0,"lastModified":""}\n',
      ]),
    ),
  );
  await expect(
    streamFolderStatistics(
      "bucket",
      "dir/",
      new AbortController().signal,
      () => {},
    ),
  ).rejects.toThrow("folder statistics stream ended before completion");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      ndjsonResponse([
        '{"type":"progress","bytes":-1,"objects":0,"lastModified":""}\n{"type":"done"}\n',
      ]),
    ),
  );
  await expect(
    streamFolderStatistics(
      "bucket",
      "dir/",
      new AbortController().signal,
      () => {},
    ),
  ).rejects.toThrow("invalid folder statistics stream event");
});
