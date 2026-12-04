import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(
  new URL("../../web/package.json", import.meta.url),
);
const { chromium, expect } = require("@playwright/test");

const browser = await chromium.launch({
  headless: true,
  ...(process.env.E2E_CHROMIUM_PATH && {
    executablePath: process.env.E2E_CHROMIUM_PATH,
  }),
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  await page.goto(process.env.SCREENSHOT_URL);
  await page.getByLabel("Admin token").fill(process.env.E2E_ADMIN_TOKEN);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Buckets", exact: true }).click();

  for (const name of ["project-assets", "team-backups", "website-media"]) {
    await page.getByRole("button", { name: "Create bucket" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(name).first()).toBeVisible();
  }
  const capture = (name) =>
    page.screenshot({
      path: join(process.env.SCREENSHOT_DIR, `${name}.png`),
      animations: "disabled",
    });
  if (process.env.SCREENSHOT_ONLY !== "search") await capture("buckets");

  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByText("website-media").first()).toBeVisible();
  if (process.env.SCREENSHOT_ONLY !== "search") await capture("overview");

  await page.getByRole("button", { name: "Cluster", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Cluster", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Connected", { exact: true }).first(),
  ).toBeVisible();
  if (process.env.SCREENSHOT_ONLY !== "search") await capture("cluster");

  const apiURL = (path) => new URL(path, process.env.SCREENSHOT_URL).href;
  const bucketsResponse = await page.request.get(
    apiURL("api/garage/ListBuckets"),
  );
  expect(bucketsResponse.ok()).toBeTruthy();
  const buckets = await bucketsResponse.json();
  const bucketId = buckets.find((bucket) =>
    bucket.globalAliases?.includes("team-backups"),
  )?.id;
  expect(bucketId).toBeTruthy();
  const headers = {
    Origin: new URL(process.env.SCREENSHOT_URL).origin,
    "Content-Type": "application/json",
  };
  for (const key of [
    "finance/2025/annual-report.pdf",
    "finance/2026/quarterly-report.pdf",
    "operations/incident-report.txt",
    "projects/website/report-draft.md",
    "projects/website/notes.txt",
  ]) {
    const body = Buffer.from(`Example data for ${key}\n`);
    const signed = await page.request.post(apiURL("api/uploads/presign"), {
      headers,
      data: { bucketId, key, size: body.length },
    });
    expect(signed.ok()).toBeTruthy();
    const upload = await page.request.put((await signed.json()).url, {
      data: body,
    });
    expect(upload.ok()).toBeTruthy();
  }

  await page.getByRole("button", { name: "Buckets", exact: true }).click();
  await page.getByText("team-backups").first().click();
  await page.getByRole("tab", { name: "Browse" }).click();
  await page.getByLabel("Search filenames recursively").fill("report");
  await page.getByRole("button", { name: "Find" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Complete" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "finance/2025/annual-report.pdf" }),
  ).toBeVisible();
  await capture("search");
} finally {
  await browser.close();
}
