import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(new URL("../../web/package.json", import.meta.url));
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
  await capture("buckets");

  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByText("website-media").first()).toBeVisible();
  await capture("overview");

  await page.getByRole("button", { name: "Cluster", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Cluster", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Connected", { exact: true }).first(),
  ).toBeVisible();
  await capture("cluster");
} finally {
  await browser.close();
}
