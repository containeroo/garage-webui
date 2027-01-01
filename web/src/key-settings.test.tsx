// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { KeySettings } from "./components/key-settings";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("key details separate settings and immediately saved permissions", async () => {
  const detail = {
    accessKeyId: "GK123",
    name: "Backup key",
    expired: false,
    permissions: { createBucket: false },
    buckets: [
      {
        id: "bucket-1",
        globalAliases: ["archive"],
        permissions: { read: false, write: true, owner: false },
      },
    ],
  };
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).includes("AllowBucketKey"))
      detail.buckets[0].permissions.read = true;
    return new Response(JSON.stringify(detail), {
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetch);
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(
    <KeySettings
      keyId="GK123"
      session={{
        mode: "admin",
        user: "alice",
        scope: ["*"],
        uploadsEnabled: false,
      }}
      onChanged={vi.fn()}
      onClose={onClose}
    />,
  );

  expect(
    await screen.findByRole("heading", { name: "Backup key" }),
  ).toBeTruthy();
  expect(screen.getByRole("dialog", { name: "Edit access key" })).toBeTruthy();
  expect(screen.getByText("Active")).toBeTruthy();
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Draft name");
  await user.click(screen.getByRole("tab", { name: "Bucket permissions" }));
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  expect(screen.getByText(/take effect immediately/)).toBeTruthy();
  await user.click(screen.getByRole("checkbox", { name: "read archive" }));
  await waitFor(() =>
    expect(
      (
        screen.getByRole("checkbox", {
          name: "read archive",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true),
  );
  await user.click(screen.getByRole("tab", { name: "Settings" }));
  expect(
    (screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value,
  ).toBe("Draft name");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onClose).toHaveBeenCalledOnce();
});
