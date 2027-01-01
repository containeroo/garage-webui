// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./app";
import { BucketObjects } from "../objects/browser";
import { QuestionProvider } from "../ui/questions";
import * as s3 from "../s3/client";

const session = (user: string) => ({
  mode: "admin",
  scope: ["*"],
  user,
  role: "admin",
  uploadsEnabled: false,
});
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  delete document.documentElement.dataset.theme;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

test("shows selected object details and clears them when navigating folders", async () => {
  vi.spyOn(s3, "listObjects").mockResolvedValue({
    folders: ["backups/"],
    items: [
      { key: "report.txt", size: 1200, modified: "2026-01-01T00:00:00Z" },
    ],
    nextToken: "",
  });
  const user = userEvent.setup();
  render(
    <QuestionProvider>
      <BucketObjects bucketId="bucket" canDelete enabled refreshVersion={0} />
    </QuestionProvider>,
  );
  await user.click(await screen.findByRole("button", { name: "report.txt" }));
  const details = screen.getByRole("complementary", { name: "Object details" });
  expect(within(details).getAllByText("report.txt").length).toBeGreaterThan(0);
  expect(within(details).getByText(/1,200 bytes/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "backups/" }));
  expect(within(details).getByText("Details")).toBeTruthy();
});

test("allows retrying a failed initial session request", async () => {
  let calls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      if (++calls === 1) throw new Error("offline");
      return json(session(""));
    }),
  );
  render(<App />);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "could not connect",
  );
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(
    await screen.findByRole("heading", { name: "Sign in to Garage" }),
  ).toBeTruthy();
});

test("overview lists each bucket once with its usage and links to all buckets", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/api/session")) return json(session("alice"));
      if (path.includes("ListBuckets"))
        return json([
          { id: "bucket-1", globalAliases: ["archive"], created: "" },
        ]);
      if (path.includes("GetBucketInfo"))
        return json({
          id: "bucket-1",
          globalAliases: ["archive"],
          bytes: 1200,
          objects: 2,
        });
      if (path.includes("ListKeys")) return json([]);
      return json({ status: "healthy" });
    }),
  );
  render(<App />);
  await userEvent.click(
    await screen.findByRole("button", { name: "Overview" }),
  );
  expect(await screen.findAllByText("archive")).toHaveLength(1);
  expect(
    await within(screen.getByRole("button", { name: /archive/ })).findByText(
      "1.2 kB",
    ),
  ).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "View all" }));
  expect(await screen.findByRole("heading", { name: "Buckets" })).toBeTruthy();
  for (const [action, tab] of [
    ["Overview", "Overview"],
    ["Permissions", "Permissions"],
    ["Manage objects", "Browse"],
  ]) {
    await userEvent.click(
      screen.getByRole("button", { name: `${action}: archive` }),
    );
    expect(
      (await screen.findByRole("tab", { name: tab })).getAttribute(
        "aria-selected",
      ),
    ).toBe("true");
    await userEvent.click(
      screen.getByRole("button", { name: /Back to buckets/ }),
    );
  }
});

test("keeps action errors visible inside the open dialog", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/api/session")) return json(session("alice"));
      if (path.includes("CreateBucket"))
        return json({ error: "Bucket already exists" }, 409);
      if (path.includes("ListBuckets") || path.includes("ListKeys"))
        return json([]);
      return json({ status: "healthy" });
    }),
  );
  render(<App />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Buckets" }));
  await user.click(screen.getByRole("button", { name: /Create bucket/i }));
  const dialog = await screen.findByRole("dialog");
  await user.type(within(dialog).getByLabelText("Name"), "existing");
  await user.click(within(dialog).getByRole("button", { name: "Create" }));
  expect((await within(dialog).findByRole("alert")).textContent).toContain(
    "bucket already exists",
  );
});

test("late responses from a signed-out credential cannot populate the next workspace", async () => {
  let currentUser = "alice";
  let releaseOldBuckets!: (response: Response) => void;
  let oldBucketsRequested!: () => void;
  const oldRequestStarted = new Promise<void>((resolve) => {
    oldBucketsRequested = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/api/session")) return json(session(currentUser));
      if (path.endsWith("/api/logout"))
        return new Response(null, { status: 204 });
      if (path.endsWith("/api/login")) {
        currentUser = "bob";
        return json({ user: "bob" });
      }
      if (path.includes("ListBuckets") && currentUser === "alice") {
        oldBucketsRequested();
        return new Promise<Response>((resolve) => {
          releaseOldBuckets = resolve;
        });
      }
      if (path.includes("ListBuckets") || path.includes("ListKeys"))
        return json([]);
      return json({ status: "healthy" });
    }),
  );
  render(<App />);
  const user = userEvent.setup();
  await screen.findByRole("button", { name: /^Account:/ });
  await oldRequestStarted;
  await user.click(screen.getByRole("button", { name: /^Account:/ }));
  await user.click(screen.getByRole("button", { name: "Sign out" }));
  await user.type(await screen.findByLabelText("Admin token"), "bob-token");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByText("bob");
  await act(async () => {
    releaseOldBuckets(
      json([{ id: "old", globalAliases: ["alice-secret"], created: "" }]),
    );
    await Promise.resolve();
  });
  await user.click(screen.getByRole("button", { name: "Buckets" }));
  expect(screen.queryByText("alice-secret")).toBeNull();
});

test("clears loaded data when signing in as another credential", async () => {
  let currentUser = "alice";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/api/session")) return json(session(currentUser));
      if (path.endsWith("/api/logout"))
        return new Response(null, { status: 204 });
      if (path.endsWith("/api/login")) {
        currentUser = "bob";
        return json({ user: "bob" });
      }
      if (path.includes("ListBuckets"))
        return currentUser === "alice"
          ? json([{ id: "old", globalAliases: ["alice-secret"], created: "" }])
          : json({ error: "Storage unavailable" }, 503);
      if (path.includes("ListKeys")) return json([]);
      return json({ status: "healthy" });
    }),
  );
  render(<App />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Buckets" }));
  expect(await screen.findByText("alice-secret")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /^Account:/ }));
  await user.click(screen.getByRole("button", { name: "Sign out" }));
  await user.type(await screen.findByLabelText("Admin token"), "bob-token");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByText("bob");
  await user.click(screen.getByRole("button", { name: "Buckets" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "storage unavailable",
  );
  expect(screen.queryByText("alice-secret")).toBeNull();
});

test("custom confirmation waits for a choice and cancellation does not run the action", async () => {
  const { QuestionProvider, useQuestions } = await import("../ui/questions");
  const action = vi.fn();
  function Example() {
    const { confirm } = useQuestions();
    return (
      <button
        onClick={async () => {
          if (await confirm("Discard changes?")) action();
        }}
      >
        Discard
      </button>
    );
  }
  render(
    <QuestionProvider>
      <Example />
    </QuestionProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText("Discard changes?")).toBeTruthy();
  expect(action).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(action).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  await user.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm" }),
  );
  expect(action).toHaveBeenCalledOnce();
});

test("stages a node assignment with the chosen capacity unit", async () => {
  const calls: { path: string; body?: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      calls.push({ path, body: init?.body as string | undefined });
      if (path.endsWith("/api/session")) return json(session("alice"));
      if (path.includes("ListBuckets") || path.includes("ListKeys"))
        return json([]);
      if (path.includes("GetClusterStatus"))
        return json({
          layoutVersion: 1,
          nodes: [
            {
              id: "node1",
              hostname: "node one",
              isUp: true,
              draining: false,
              role: { zone: "z1", capacity: 1000000000, tags: [] },
            },
          ],
        });
      if (path.includes("GetClusterLayout"))
        return json({
          version: 1,
          roles: [{ id: "node1", zone: "z1", capacity: 1000000000, tags: [] }],
          parameters: { zoneRedundancy: "maximum" },
          stagedRoleChanges: [],
        });
      return json({ status: "healthy" });
    }),
  );
  render(<App />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Cluster" }));
  const assign = await screen.findByRole("button", { name: "Assign" });
  for (const title of [
    "Assign node",
    "Remove node from layout",
    "Refresh cluster",
  ]) {
    const button = screen.getByTitle(title);
    expect(button.textContent).toBe("");
    expect(button.querySelector("svg")).toBeTruthy();
  }
  await user.click(assign);
  const dialog = screen.getByRole("dialog", { name: "Assign node" });
  await user.clear(within(dialog).getByLabelText("Capacity"));
  await user.type(within(dialog).getByLabelText("Capacity"), "2");
  await user.selectOptions(
    within(dialog).getByLabelText("Capacity unit"),
    "TB",
  );
  await user.click(
    within(dialog).getByRole("button", { name: "Stage assignment" }),
  );
  await vi.waitFor(() =>
    expect(
      calls.some(
        (c) =>
          c.path.includes("UpdateClusterLayout") &&
          JSON.parse(c.body || "{}").roles?.[0]?.capacity === 2000000000000,
      ),
    ).toBe(true),
  );
});

test("loads and saves the session theme", async () => {
  const calls: { path: string; body?: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      calls.push({ path, body: init?.body as string | undefined });
      if (path.endsWith("/api/session")) return json(session("alice"));
      if (path.endsWith("/api/themes"))
        return json([
          {
            title: "Light",
            color_scheme: "light",
            colors: { background: "#ffffff" },
          },
          {
            title: "Dark",
            color_scheme: "dark",
            colors: { background: "#111318" },
          },
          {
            title: "Nord",
            color_scheme: "dark",
            colors: { background: "#2e3440" },
          },
        ]);
      if (path.endsWith("/api/profile"))
        return json({
          username: "alice",
          email: "",
          displayName: "",
          localCredentialEnabled: false,
          theme: "Dark",
        });
      if (path.endsWith("/api/profile/theme")) return json({});
      if (path.includes("ListBuckets") || path.includes("ListKeys"))
        return json([]);
      return json({ status: "healthy" });
    }),
  );
  render(<App />);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Account: alice" }),
  );
  await user.click(screen.getByRole("button", { name: "Preferences" }));
  const select = await screen.findByLabelText("Theme");
  await vi.waitFor(() =>
    expect((select as HTMLSelectElement).value).toBe("Dark"),
  );
  expect(document.documentElement.dataset.theme).toBe("dark");
  await user.selectOptions(select, "Nord");
  await vi.waitFor(() =>
    expect(
      calls.some(
        (c) =>
          c.path.endsWith("/api/profile/theme") &&
          c.body === JSON.stringify({ theme: "Nord" }),
      ),
    ).toBe(true),
  );
  await vi.waitFor(() =>
    expect(
      document.documentElement.style.getPropertyValue("--theme-background"),
    ).toBeTruthy(),
  );
  expect(
    JSON.parse(localStorage.getItem("garage-webui.theme") || "null").title,
  ).toBe("Nord");
});

test("restores the browser theme on sign-in without authenticated theme requests", async () => {
  const cached = {
    title: "Nord",
    color_scheme: "dark",
    colors: { background: "#2e3440" },
  };
  localStorage.setItem("garage-webui.theme", JSON.stringify(cached));
  const fetch = vi.fn(async () => json(session("")));
  vi.stubGlobal("fetch", fetch);
  render(<App />);
  await screen.findByRole("heading", { name: "Sign in to Garage" });
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(
    document.documentElement.style.getPropertyValue("--theme-background"),
  ).toBe("#2e3440");
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("ignores an invalid cached theme", async () => {
  localStorage.setItem("garage-webui.theme", "invalid JSON");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => json(session(""))),
  );
  render(<App />);
  await screen.findByRole("heading", { name: "Sign in to Garage" });
  expect(document.documentElement.dataset.theme).toBeUndefined();
});

test("bucket table renders immediately and progressively loads authoritative usage", async () => {
  let finish!: (result: Response) => void;
  const usage = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/api/session")) return json(session("alice"));
      if (path.includes("ListBuckets"))
        return json([
          {
            id: "bucket-1",
            globalAliases: ["archive"],
            created: "2026-10-16T00:00:00Z",
          },
        ]);
      if (path.includes("GetBucketInfo")) return usage;
      if (path.includes("ListKeys")) return json([]);
      return json({ status: "healthy" });
    }),
  );
  render(<App />);
  await userEvent.click(await screen.findByRole("button", { name: "Buckets" }));
  expect(await screen.findByText("archive")).toBeTruthy();
  expect(screen.getAllByText("Loading…").length).toBeGreaterThan(0);
  await act(async () => {
    finish(
      json({
        id: "bucket-1",
        bytes: 1234,
        objects: 42,
        globalAliases: ["archive"],
      }),
    );
    await Promise.resolve();
  });
  expect(await screen.findAllByText("42")).toHaveLength(2);
  expect(await screen.findAllByText("1.2 kB")).toHaveLength(2);
});

test("overview shows loading spinners until bucket usage is resolved", async () => {
  let finish!: (response: Response) => void;
  const pendingUsage = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/api/session")) return json(session("alice"));
      if (path.includes("ListBuckets"))
        return json([
          {
            id: "bucket-1",
            globalAliases: ["archive"],
            created: "2026-10-16T00:00:00Z",
          },
        ]);
      if (path.includes("GetBucketInfo")) return pendingUsage;
      if (path.includes("ListKeys")) return json([]);
      return json({ status: "healthy" });
    }),
  );

  render(<App />);
  await userEvent.click(
    await screen.findByRole("button", { name: "Overview" }),
  );
  expect(
    await screen.findByRole("status", { name: "Loading usage for archive" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("status", { name: "Loading total usage" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("status", { name: "Loading total objects" }),
  ).toBeTruthy();

  await act(async () => {
    finish(json({ id: "bucket-1", bytes: 1200, objects: 42 }));
    await Promise.resolve();
  });

  expect(
    screen.queryByRole("status", { name: "Loading usage for archive" }),
  ).toBeNull();
  expect(
    screen.queryByRole("status", { name: "Loading total usage" }),
  ).toBeNull();
  expect(
    screen.queryByRole("status", { name: "Loading total objects" }),
  ).toBeNull();
  expect(screen.getAllByText("1.2 kB").length).toBeGreaterThan(0);
});

test("unavailable bucket usage removes overview spinners", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/api/session")) return json(session("alice"));
      if (path.includes("ListBuckets"))
        return json([
          { id: "bucket-1", globalAliases: ["archive"], created: "" },
        ]);
      if (path.includes("GetBucketInfo"))
        return json({ error: "Forbidden" }, 403);
      if (path.includes("ListKeys")) return json([]);
      return json({ status: "healthy" });
    }),
  );

  render(<App />);
  await userEvent.click(
    await screen.findByRole("button", { name: "Overview" }),
  );
  const usageRow = await screen.findByRole("button", { name: /archive/ });
  expect(await within(usageRow).findByText("Unavailable")).toBeTruthy();
  expect(
    screen.queryByRole("status", { name: "Loading usage for archive" }),
  ).toBeNull();
  expect(
    screen.queryByRole("status", { name: "Loading total usage" }),
  ).toBeNull();
  expect(
    screen.queryByRole("status", { name: "Loading total objects" }),
  ).toBeNull();
});

test("filters buckets by alias and contents and sorts by byte count", async () => {
  const buckets = [
    { id: "one", globalAliases: ["media", "photos"] },
    { id: "two", globalAliases: ["archive"] },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/api/session")) return json(session("alice"));
      if (path.includes("ListBuckets")) return json(buckets);
      if (path.includes("ListKeys")) return json([]);
      if (path.includes("GetBucketInfo")) {
        const populated = path.includes("id=one");
        return json({
          id: populated ? "one" : "two",
          bytes: populated ? 4500 : 0,
          objects: populated ? 11 : 0,
          keys: [],
        });
      }
      return json({ status: "healthy" });
    }),
  );
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("heading", { name: "Buckets" });
  await screen.findAllByText("4.5 kB");
  const sort = screen.getByRole("button", { name: "Sort by storage" });
  await user.click(sort);
  expect(
    screen.getAllByRole("button", { name: /^(media|archive)$/ })[0]
      ?.textContent,
  ).toBe("archive");
  await user.click(sort);
  expect(
    screen.getAllByRole("button", { name: /^(media|archive)$/ })[0]
      ?.textContent,
  ).toBe("media");
  const search = screen.getByRole("searchbox", { name: "Search buckets" });
  await user.type(search, "PHOTOS");
  expect(screen.queryByText("archive")).toBeNull();
  expect(screen.getByText("media")).toBeTruthy();
  await user.clear(search);
  await user.selectOptions(screen.getByLabelText("Bucket contents"), "empty");
  expect(screen.getByText("archive")).toBeTruthy();
  expect(screen.queryByText("media")).toBeNull();
});

test("quick search respects token scopes and opens a filtered key list", async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.endsWith("/api/session"))
      return json({ ...session("alice"), scope: ["ListBuckets", "ListKeys"] });
    if (path.includes("ListBuckets")) return json([]);
    if (path.includes("ListKeys"))
      return json([
        { id: "one", name: "backup" },
        { id: "two", name: "build" },
      ]);
    return json({});
  });
  vi.stubGlobal("fetch", fetcher);
  render(<App />);
  const user = userEvent.setup();
  await user.click(await screen.findByTitle("Collapse sidebar"));
  expect(
    screen.getByTitle("Expand sidebar").getAttribute("aria-expanded"),
  ).toBe("false");
  await user.click(screen.getByRole("button", { name: "Quick search" }));
  const dialog = within(screen.getByRole("dialog", { name: "Quick search" }));
  await user.type(dialog.getByRole("searchbox"), "backup");
  await user.click(await dialog.findByRole("button", { name: /backup/ }));
  expect(screen.getByRole("heading", { name: "Access keys" })).toBeTruthy();
  expect(screen.getByText("backup")).toBeTruthy();
  expect(screen.queryByText("build")).toBeNull();
  expect(
    fetcher.mock.calls.some(([path]) =>
      String(path).includes("ListAdminTokens"),
    ),
  ).toBe(false);
});

test("keeps individual admin operations when switching tabs and toggling full access", async () => {
  const user = userEvent.setup();
  const updates: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith("/api/session")) return json(session("alice"));
    if (path.includes("ListAdminTokens"))
      return json([
        {
          id: "AT123",
          name: "audit",
          scope: ["ListBuckets"],
          expired: false,
          expiration: "2032-04-10T12:30:47Z",
        },
      ]);
    if (path.includes("UpdateAdminToken"))
      updates.push(JSON.parse(String(init?.body)));
    if (path.includes("ListBuckets") || path.includes("ListKeys"))
      return json([]);
    return json({ status: "healthy" });
  });
  render(<App />);
  await user.click(await screen.findByText("Admin tokens"));
  await user.click(await screen.findByTitle("Edit token"));
  const editor = within(
    screen.getByRole("dialog", { name: "Edit admin token" }),
  );
  await user.click(editor.getByLabelText("Allow all operations"));
  await user.click(editor.getByText("Allowed operations"));
  expect(editor.getByText("All selected")).toBeTruthy();
  await user.click(editor.getByText("Settings"));
  await user.click(editor.getByLabelText("Allow all operations"));
  await user.click(editor.getByText("Allowed operations"));
  expect(editor.getByText("1 selected")).toBeTruthy();
  await user.type(editor.getByLabelText("Filter operations"), "ListKeys");
  await user.click(editor.getByLabelText("ListKeys"));
  expect(updates).toHaveLength(0);
  await user.click(editor.getByText("Save changes"));
  expect(updates).toEqual([
    expect.objectContaining({
      expiration: "2032-04-10T12:30:47Z",
      scope: ["ListBuckets", "ListKeys"],
    }),
  ]);
});

test("opens credential details from the account menu and restores focus", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    const path = String(url);
    if (path.endsWith("/api/session")) return json(session("alice"));
    if (path.includes("ListBuckets") || path.includes("ListKeys"))
      return json([]);
    return json({ status: "healthy" });
  });
  const user = userEvent.setup();
  render(<App />);
  const account = await screen.findByRole("button", { name: "Account: alice" });
  await user.click(account);
  expect(screen.getByText("Signed in as alice")).toBeTruthy();
  await user.tab();
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(account);
  expect(account.getAttribute("aria-expanded")).toBe("false");
  await user.click(account);
  await user.click(document.body);
  expect(account.getAttribute("aria-expanded")).toBe("false");
  await user.click(account);
  await user.click(screen.getByRole("button", { name: "Credential details" }));
  const dialog = within(
    screen.getByRole("dialog", { name: "Credential details" }),
  );
  expect(dialog.getByText("Garage admin token")).toBeTruthy();
  expect(dialog.getByText("All operations")).toBeTruthy();
  await user.keyboard("{Escape}");
  await vi.waitFor(() => expect(document.activeElement).toBe(account));
});
