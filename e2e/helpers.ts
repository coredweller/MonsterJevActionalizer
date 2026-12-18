/** Shared steps for the browser tests. */
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { STORAGE_KEY } from "@/app/useTrackers";

export const MAESTRO = fileURLToPath(new URL("../fixtures/monsters/MaestroDrazzuk.CR10.2014.json", import.meta.url));
export const BRIARTHORN = fileURLToPath(new URL("../fixtures/monsters/BriarthornHag.CR7.2024.json", import.meta.url));
export const TUNNEL_WASP = fileURLToPath(new URL("../fixtures/monsters/TunnelWasp.CR5.2014.json", import.meta.url));
export const HALF_DRAGON = fileURLToPath(new URL("../fixtures/monsters/HalfDragon.CR5.2024.json", import.meta.url));
export const KETHRA = fileURLToPath(new URL("../fixtures/monsters/MirewardenKethra.CR9.2014.json", import.meta.url));

export const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);

/** Upload → fix screen → review screen, as a DM would. */
export async function openReview(page: Page, file: string) {
  await page.goto("/");
  await page.getByLabel("Upload a statblock JSON").setInputFiles(file);
  await page.getByRole("button", { name: "Check monster" }).click();
  await page.getByRole("button", { name: "Continue to review" }).click();
}

/** Upload → fix screen → review screen → party step → tracker, as a DM would. `review` runs on the review screen before Confirm. */
export async function loadMonster(page: Page, file: string, name: string, review?: (page: Page) => Promise<void>) {
  await openReview(page, file);
  if (review) await review(page);
  await page.getByRole("button", { name: "Continue to party" }).click();
  await page.getByRole("button", { name: "Start tracker" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect.poll(() => stored(page, STORAGE_KEY)).toContain(name);
}

/** Adds a player in the sidebar's Party panel. The turn planner stays locked until the party has one. */
export async function addPlayer(page: Page, name: string) {
  const party = page.getByRole("complementary", { name: "Trackers" }).getByRole("region", { name: "Party" });
  await party.getByRole("button", { name: "Add player" }).click();
  await party.getByLabel("Name").fill(name);
  await party.getByRole("button", { name: "Done" }).click();
}
