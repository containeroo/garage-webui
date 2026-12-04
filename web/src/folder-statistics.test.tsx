// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BucketObjects } from "./components/objects";
import { QuestionProvider } from "./components/ui/questions";
import * as s3 from "./s3";

function setup() {
  vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: ["backups/"],
    items: [],
    nextToken: "",
  });
  render(
    <QuestionProvider>
      <BucketObjects bucketId="bucket" canDelete enabled refreshVersion={0} />
    </QuestionProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("folder statistics are opt-in, progressive and appear on the folder row", async () => {
  const scan = vi
    .spyOn(s3, "streamFolderStatistics")
    .mockImplementation(async (_id, _prefix, _signal, progress) => {
      progress({
        bytes: 256,
        objects: 2,
        lastModified: "2026-12-01T00:00:00Z",
      });
      progress({
        bytes: 1024,
        objects: 3,
        lastModified: "2026-12-03T12:00:00Z",
      });
    });
  setup();
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Folder statistics: backups/" }),
  );
  const panel = screen.getByRole("complementary", { name: "Object details" });
  expect(scan).not.toHaveBeenCalled();
  expect(
    within(panel).getByRole("button", { name: "Calculate statistics" }),
  ).toBeTruthy();
  await user.click(
    within(panel).getByRole("button", { name: "Calculate statistics" }),
  );
  expect(await within(panel).findByText(/1,024 bytes/)).toBeTruthy();
  expect(within(panel).getByText("3")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Recalculate" })).toBeTruthy();
  expect(scan).toHaveBeenCalledWith(
    "bucket",
    "backups/",
    expect.any(AbortSignal),
    expect.any(Function),
  );
  // Selecting the same folder shows its previous result without another scan.
  await user.click(
    screen.getByRole("button", { name: "Folder statistics: backups/" }),
  );
  expect(
    within(panel).getByRole("button", { name: "Recalculate" }),
  ).toBeTruthy();
  expect(scan).toHaveBeenCalledTimes(1);
});

test("closing folder details cancels the active scan without discarding normal browsing", async () => {
  let aborted = false;
  vi.spyOn(s3, "streamFolderStatistics").mockImplementation(
    (_id, _prefix, signal, progress) => {
      progress({ bytes: 32, objects: 1, lastModified: "" });
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            aborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          },
          { once: true },
        );
      });
    },
  );
  setup();
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Folder statistics: backups/" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Calculate statistics" }),
  );
  expect(
    await screen.findByRole("button", { name: "Cancel calculation" }),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Close details" }));
  expect(aborted).toBe(true);
  expect(screen.getByRole("button", { name: "backups/" })).toBeTruthy();
  expect(screen.getByText("Select a file to see its details.")).toBeTruthy();
});

test("root totals use Garage metadata without scanning S3", async () => {
  vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: [],
    items: [],
    nextToken: "",
  });
  const scan = vi.spyOn(s3, "streamFolderStatistics");
  render(
    <QuestionProvider>
      <BucketObjects
        bucketId="bucket"
        canDelete
        enabled
        refreshVersion={0}
        bucketUsage={{ status: "ready", bytes: 1024, objects: 5 }}
      />
    </QuestionProvider>,
  );
  expect(await screen.findByLabelText("Bucket statistics")).toBeTruthy();
  expect(screen.getByLabelText("Bucket statistics").textContent).toContain(
    "5 objects",
  );
  expect(scan).not.toHaveBeenCalled();
});
