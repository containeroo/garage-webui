// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { BucketTab, CredentialKind } from "../api/domain";
import { useBucketDetails } from "./use-bucket-details";

const session = {
  mode: CredentialKind.Admin,
  user: "alice",
  scope: ["*"],
  uploadsEnabled: true,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("a late bucket response cannot replace the current bucket or its tab", async () => {
  const first = { id: "a", globalAliases: ["first"] };
  const second = { id: "b", globalAliases: ["second"] };
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(Response.json(second)),
  );
  const onError = vi.fn();
  const { result } = renderHook(() => useBucketDetails(session, onError));
  await act(async () => {
    const earlier = result.current.showBucket(first);
    await result.current.showBucket(second, BucketTab.Permissions);
    finish(Response.json(first));
    await earlier;
  });
  expect(result.current.details?.id).toBe(second.id);
  expect(result.current.initialTab).toBe(BucketTab.Permissions);
  expect(onError).not.toHaveBeenCalled();
});

test("S3 sessions always open the browser even when another tab is requested", async () => {
  const bucket = { id: "a", globalAliases: ["documents"] };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(bucket)));
  const { result } = renderHook(() =>
    useBucketDetails({ ...session, mode: CredentialKind.S3 }, vi.fn()),
  );
  await act(() => result.current.showBucket(bucket, BucketTab.Overview));
  expect(result.current.details?.id).toBe(bucket.id);
  expect(result.current.initialTab).toBe(BucketTab.Browse);
});
