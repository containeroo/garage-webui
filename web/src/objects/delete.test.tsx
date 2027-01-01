// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BucketObjects } from "./browser";
import { QuestionProvider } from "../ui/questions";
import * as s3 from "../s3/client";
import * as jobs from "../operations/jobs";

/** renderObjects mounts the authenticated object browser with confirmation dialogs. */
function renderObjects(canDelete = true, onOpenOperations?: () => void) {
  return render(
    <QuestionProvider>
      <BucketObjects
        bucketId="bucket"
        canDelete={canDelete}
        onOpenOperations={onOpenOperations}
        enabled
        refreshVersion={0}
      />
    </QuestionProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("recursive search streams filenames across listing pages", async () => {
  vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: [],
    items: [],
    nextToken: "",
  });
  const search = vi
    .spyOn(s3, "streamSearchObjects")
    .mockImplementation(async (_bucket, _prefix, _query, _signal, onBatch) => {
      onBatch({ items: [], scanned: 100 });
      onBatch({
        items: [{ key: "deep/REPORT.txt", size: 2, modified: "" }],
        scanned: 1,
      });
    });
  const user = userEvent.setup();
  renderObjects(false);
  await user.type(
    screen.getByLabelText("Search filenames recursively"),
    "report",
  );
  await user.click(screen.getByRole("button", { name: "Find" }));
  expect(
    await screen.findByRole("button", { name: "deep/REPORT.txt" }),
  ).toBeTruthy();
  expect(search).toHaveBeenCalledTimes(1);
  expect(search).toHaveBeenCalledWith(
    "bucket",
    "",
    "report",
    expect.any(AbortSignal),
    expect.any(Function),
  );
  expect(await screen.findByText(/101 scanned/)).toBeTruthy();
  const status = screen.getByLabelText("Search progress");
  expect(status.querySelector(".explorer-search-phase")?.textContent).toBe(
    "Complete",
  );
  expect(screen.getByLabelText("Objects").contains(status)).toBe(false);
});

test("cancelling a streamed search aborts the request and ignores late results", async () => {
  vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: [],
    items: [],
    nextToken: "",
  });
  let finish!: () => void;
  let push!: (batch: s3.SearchBatch) => void;
  const search = vi
    .spyOn(s3, "streamSearchObjects")
    .mockImplementation((_bucket, _prefix, _query, _signal, onBatch) => {
      push = onBatch;
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
  const user = userEvent.setup();
  renderObjects(false);
  await user.type(
    screen.getByLabelText("Search filenames recursively"),
    "report",
  );
  await user.click(screen.getByRole("button", { name: "Find" }));
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(search.mock.calls[0][3].aborted).toBe(true);
  push({
    items: [{ key: "late.txt", size: 1, modified: "" }],
    scanned: 1,
  });
  finish();
  const status = screen.getByLabelText("Search progress");
  expect(status.querySelector(".explorer-search-phase")?.textContent).toBe(
    "Cancelled",
  );
  expect(screen.getByText("No matches so far")).toBeTruthy();
  expect(
    screen.getByText("Search stopped before all objects were scanned."),
  ).toBeTruthy();
  expect(screen.getByLabelText("Objects").contains(status)).toBe(false);
  expect(screen.queryByRole("button", { name: "late.txt" })).toBeNull();
});

test("the compact search status stays outside the table while scanning", async () => {
  vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: [],
    items: [],
    nextToken: "",
  });
  let push!: (batch: s3.SearchBatch) => void;
  vi.spyOn(s3, "streamSearchObjects").mockImplementation(
    (_bucket, _prefix, _query, _signal, onBatch) => {
      push = onBatch;
      return new Promise<void>(() => {});
    },
  );
  const user = userEvent.setup();
  renderObjects(false);
  await user.type(
    screen.getByLabelText("Search filenames recursively"),
    "report",
  );
  await user.click(screen.getByRole("button", { name: "Find" }));
  const status = await screen.findByLabelText("Search progress");
  expect(status.classList.contains("is-searching")).toBe(true);
  expect(screen.getByLabelText("Objects").contains(status)).toBe(false);
  push({
    items: [{ key: "folder/report.txt", size: 1, modified: "" }],
    scanned: 26005,
  });
  expect(await screen.findByText(/26,005 scanned/)).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "folder/report.txt" }),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(status.classList.contains("is-searching")).toBe(false);
  expect(
    screen.getByRole("button", { name: "folder/report.txt" }),
  ).toBeTruthy();
});

test("the search input clear button discards an unsubmitted query without reloading", async () => {
  const list = vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: [],
    items: [{ key: "normal.txt", size: 1, modified: "" }],
    nextToken: "",
  });
  const search = vi.spyOn(s3, "streamSearchObjects");
  const user = userEvent.setup();
  renderObjects(false);
  expect(
    await screen.findByRole("button", { name: "normal.txt" }),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();

  const input = screen.getByLabelText("Search filenames recursively");
  await user.type(input, "report");
  await user.click(screen.getByRole("button", { name: "Clear search" }));

  expect(input).toHaveProperty("value", "");
  expect(document.activeElement).toBe(input);
  expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
  expect(screen.getByRole("button", { name: "normal.txt" })).toBeTruthy();
  expect(search).not.toHaveBeenCalled();
  expect(list).toHaveBeenCalledTimes(1);
});

test("the search input clear button resets an active search", async () => {
  vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: [],
    items: [{ key: "normal.txt", size: 1, modified: "" }],
    nextToken: "",
  });
  let push!: (batch: s3.SearchBatch) => void;
  const search = vi
    .spyOn(s3, "streamSearchObjects")
    .mockImplementation((_bucket, _prefix, _query, _signal, onBatch) => {
      push = onBatch;
      return new Promise<void>(() => {});
    });
  const user = userEvent.setup();
  renderObjects(false);
  const input = screen.getByLabelText("Search filenames recursively");
  await user.type(input, "report");
  await user.click(screen.getByRole("button", { name: "Find" }));
  expect(await screen.findByLabelText("Search progress")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Clear search" }));
  expect(search.mock.calls[0][3].aborted).toBe(true);
  push({
    items: [{ key: "late.txt", size: 1, modified: "" }],
    scanned: 1,
  });

  await waitFor(() => {
    expect(input).toHaveProperty("value", "");
    expect(screen.queryByLabelText("Search progress")).toBeNull();
    expect(screen.getByRole("button", { name: "normal.txt" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "late.txt" })).toBeNull();
  });
  expect(document.activeElement).toBe(input);
  expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
});

test("clearing a completed search restores the current folder listing", async () => {
  const list = vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: ["backups/"],
    items: [{ key: "notes.txt", size: 1, modified: "" }],
    nextToken: "",
  });
  vi.spyOn(s3, "streamSearchObjects").mockImplementation(
    async (_bucket, _prefix, _query, _signal, onBatch) => {
      onBatch({
        items: [{ key: "backups/report.txt", size: 2, modified: "" }],
        scanned: 1,
      });
    },
  );
  const user = userEvent.setup();
  renderObjects(false);
  await user.type(
    screen.getByLabelText("Search filenames recursively"),
    "report",
  );
  await user.click(screen.getByRole("button", { name: "Find" }));
  expect(await screen.findByText("Complete")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "backups/report.txt" }),
  ).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Clear search filter" }));

  await waitFor(() => {
    expect(screen.queryByLabelText("Search progress")).toBeNull();
    expect(
      screen.getByLabelText("Search filenames recursively"),
    ).toHaveProperty("value", "");
    expect(screen.getByRole("button", { name: "notes.txt" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "backups/report.txt" }),
    ).toBeNull();
  });
  expect(list).toHaveBeenCalledWith("bucket", "", "", expect.any(AbortSignal));
});

test("clearing an active search aborts the request and ignores late matches", async () => {
  vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: [],
    items: [{ key: "normal.txt", size: 1, modified: "" }],
    nextToken: "",
  });
  let push!: (batch: s3.SearchBatch) => void;
  const search = vi
    .spyOn(s3, "streamSearchObjects")
    .mockImplementation((_bucket, _prefix, _query, _signal, onBatch) => {
      push = onBatch;
      return new Promise<void>(() => {});
    });
  const user = userEvent.setup();
  renderObjects(false);
  await user.type(
    screen.getByLabelText("Search filenames recursively"),
    "report",
  );
  await user.click(screen.getByRole("button", { name: "Find" }));
  expect(await screen.findByLabelText("Search progress")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Clear search filter" }));
  expect(search.mock.calls[0][3].aborted).toBe(true);
  push({
    items: [{ key: "late.txt", size: 1, modified: "" }],
    scanned: 1,
  });
  await waitFor(() => {
    expect(screen.queryByLabelText("Search progress")).toBeNull();
    expect(screen.getByRole("button", { name: "normal.txt" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "late.txt" })).toBeNull();
  });
});

test("failed searches display a compact status and retain the error", async () => {
  vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: [],
    items: [],
    nextToken: "",
  });
  vi.spyOn(s3, "streamSearchObjects").mockRejectedValue(
    new Error("search unavailable"),
  );
  const user = userEvent.setup();
  renderObjects(false);
  await user.type(
    screen.getByLabelText("Search filenames recursively"),
    "report",
  );
  await user.click(screen.getByRole("button", { name: "Find" }));
  expect(await screen.findByText("Failed")).toBeTruthy();
  expect(await screen.findByText("search unavailable")).toBeTruthy();
  expect(
    screen
      .getByLabelText("Objects")
      .contains(screen.getByLabelText("Search progress")),
  ).toBe(false);
});

test("folder delete queues backend job without deleting in the browser", async () => {
  const list = vi
    .spyOn(s3, "listObjects")
    .mockResolvedValue({ folders: ["backups/"], items: [], nextToken: "" });
  const create = vi.spyOn(jobs, "startDeletion").mockResolvedValue({
    id: "a",
    bucket: "bucket",
    status: "pending",
    deleted: 0,
    cancelRequested: false,
    createdAt: "",
    updatedAt: "",
  });
  const user = userEvent.setup();
  const onOpenOperations = vi.fn();
  renderObjects(true, onOpenOperations);
  await user.click(
    await screen.findByRole("checkbox", { name: "Select folder backups/" }),
  );
  await user.click(screen.getByRole("button", { name: "Delete 1" }));
  await user.click(
    within(await screen.findByRole("dialog")).getByRole("button", {
      name: "Confirm",
    }),
  );
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith("bucket", [], ["backups/"]),
  );
  const message = await screen.findByText("Deletion queued.");
  expect(message.closest(".explorer-deletion-notice")).not.toBeNull();
  await user.click(screen.getByRole("button", { name: "View operations" }));
  expect(onOpenOperations).toHaveBeenCalledOnce();
  expect(list).toHaveBeenCalled();
});

test("cancelling confirmation never queues a deletion", async () => {
  vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: ["backups/"],
    items: [],
    nextToken: "",
  });
  const create = vi.spyOn(jobs, "startDeletion");
  const user = userEvent.setup();
  renderObjects();
  await user.click(
    await screen.findByRole("checkbox", { name: "Select folder backups/" }),
  );
  await user.click(screen.getByRole("button", { name: "Delete 1" }));
  await user.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }),
  );
  expect(create).not.toHaveBeenCalled();
});

test("read-only browsing never offers folder deletion", async () => {
  vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: ["backups/"],
    items: [],
    nextToken: "",
  });
  renderObjects(false);
  await screen.findByRole("button", { name: "backups/" });
  expect(
    screen.queryByRole("checkbox", { name: "Select folder backups/" }),
  ).toBeNull();
});

test("failed scheduling presents the error without deleting objects", async () => {
  vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: ["backups/"],
    items: [],
    nextToken: "",
  });
  vi.spyOn(jobs, "startDeletion").mockRejectedValue(
    new Error("cannot queue deletion"),
  );
  const user = userEvent.setup();
  renderObjects();
  await user.click(
    await screen.findByRole("checkbox", { name: "Select folder backups/" }),
  );
  await user.click(screen.getByRole("button", { name: "Delete 1" }));
  await user.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm" }),
  );
  expect((await screen.findByRole("alert")).textContent).toContain(
    "cannot queue deletion",
  );
});
