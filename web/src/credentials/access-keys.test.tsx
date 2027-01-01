// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { KeySettings } from "./access-keys";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("key details separate settings and immediately saved permissions", async () => {
  const detail = {
    accessKeyId: "GK123",
    name: `garage-webui-upload-${"a".repeat(64)}`,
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

  expect(await screen.findByDisplayValue(detail.name)).toBeInstanceOf(
    HTMLTextAreaElement,
  );
  expect(screen.queryByRole("heading", { name: detail.name })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Copy access key ID" }));
  expect(await navigator.clipboard.readText()).toBe(detail.accessKeyId);
  expect(screen.getByText("Copied")).toBeTruthy();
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

test("saves the selected local expiration and bucket creation permission together", async () => {
  const updates: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("UpdateKey"))
        updates.push(JSON.parse(String(init?.body)));
      return Response.json({
        accessKeyId: "GK123",
        name: "backup",
        permissions: { createBucket: false },
        buckets: [],
      });
    },
  );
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
      onClose={vi.fn()}
    />,
  );
  const expiration = await screen.findByRole("combobox", {
    name: "Expiration",
  });
  expect(screen.queryByLabelText("Expiration (local time)")).toBeNull();
  await user.selectOptions(expiration, "date");
  const local = "2030-06-01T15:30";
  fireEvent.change(screen.getByLabelText("Expiration (local time)"), {
    target: { value: local },
  });
  await user.click(
    screen.getByRole("checkbox", { name: "Allow this key to create buckets" }),
  );
  expect(updates).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(updates).toEqual([
    {
      name: "backup",
      expiration: new Date(local).toISOString(),
      allow: { createBucket: true },
    },
  ]);
});
