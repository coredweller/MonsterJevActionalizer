/**
 * T070: the reminders (legendary actions, reactions, lair actions) are part of the tracker's statblock
 * from round 1, and the legendary-actions counter sits in its Legendary Actions section.
 * The card follows the book layout for both kinds (PLAN.md "Making general and legendary the same"),
 * and the CR prompt is the same for both kinds.
 */
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";
import { STORAGE_KEY } from "@/app/useTrackers";
import { BRIARTHORN, HALF_DRAGON, KETHRA, TUNNEL_WASP, addPlayer, loadMonster, openReview, stored } from "./helpers";

const statblock = (page: Page, name: string) => page.getByRole("article", { name: `${name} statblock` });
/** A statblock section, found by its heading. */
const section = (page: Page, name: string, heading: string) =>
  statblock(page, name).locator("section", { has: page.getByRole("heading", { name: heading, exact: true }) });

/** A "Label value" line in the statblock's property block, found by its bold label. */
const prop = (page: Page, name: string, label: string) =>
  statblock(page, name).locator("p", { has: page.locator("span.font-bold", { hasText: new RegExp(`^${label}$`) }) });

/** Thornward Hex isn't in the SRD spell table, so Confirm stays disabled until the DM gives it a level. */
async function levelThornwardHex(page: Page) {
  await page.getByRole("listitem").filter({ hasText: "Thornward Hex" }).getByRole("button", { name: "Edit" }).click();
  await page.getByLabel(/^Spell level/).fill("2");
}

test("a legendary monster's statblock shows its reminders from round 1, with a legendary counter that survives a reload", async ({ page }) => {
  await loadMonster(page, BRIARTHORN, "Briarthorn Hag", levelThornwardHex);
  // Start turn and the Battlefield are locked until the party has a player.
  await addPlayer(page, "Ann");
  const legendary = section(page, "Briarthorn Hag", "Legendary Actions");
  const reactions = section(page, "Briarthorn Hag", "Reactions");

  await expect(legendary).toBeVisible();
  await expect(legendary.getByText("3 / 3", { exact: true })).toBeVisible();
  await expect(legendary.getByText("Lash.", { exact: true })).toBeVisible();
  await expect(legendary.getByText("Grasping Roots.", { exact: true })).toBeVisible();
  await expect(reactions).toBeVisible();
  await expect(reactions.getByText("Bramble Shield.", { exact: true })).toBeVisible();

  await legendary.getByRole("button", { name: "Legendary actions: use one" }).click();
  await expect(legendary.getByText("2 / 3", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Start turn" }).click();
  await expect(legendary.getByText("3 / 3", { exact: true })).toBeVisible();
  // Saving runs in an effect after each edit; wait for the new round to land before reloading.
  await expect.poll(() => stored(page, STORAGE_KEY)).toContain('"round":2');

  await page.reload();
  await expect(page.getByRole("heading", { name: "Briarthorn Hag" })).toBeVisible();
  await expect(legendary.getByText("3 / 3", { exact: true })).toBeVisible();
});

test("a general monster with no reactions has no reminder sections", async ({ page }) => {
  await loadMonster(page, TUNNEL_WASP, "Tunnel Wasp");
  await expect(statblock(page, "Tunnel Wasp")).toBeVisible();
  for (const heading of ["Reactions", "Legendary Actions", "Lair Actions"]) {
    await expect(section(page, "Tunnel Wasp", heading)).toHaveCount(0);
  }
});

test("a general monster's card shows Size, Initiative beside AC, its defenses, Challenge without Level, and Bonus Actions", async ({ page }) => {
  await openReview(page, HALF_DRAGON);
  const name = "Half-Dragon";
  await expect(statblock(page, name).getByText("Medium Dragon, neutral", { exact: true })).toBeVisible();
  await expect(prop(page, name, "Armor Class")).toHaveText("Armor Class 18 Initiative +5 (15)");
  await expect(prop(page, name, "Damage Resistances")).toHaveText("Damage Resistances Fire");
  await expect(prop(page, name, "Challenge")).toHaveText("Challenge 5 (Proficiency Bonus +3)");
  await expect(prop(page, name, "Level")).toHaveCount(0);
  await expect(section(page, name, "Bonus Actions").getByText("Leap.", { exact: true })).toBeVisible();
});

test("a legendary monster's card lists its Mythic Trait among the Traits, then Mythic Actions and Regional Effects", async ({ page }) => {
  await openReview(page, KETHRA);
  const name = "Kethra, the Mirewarden";
  const traits = statblock(page, name).locator("section").first();
  await expect(traits.getByText("Heart of the Mire (Recharges after a Long Rest).", { exact: true })).toBeVisible();

  const mythic = section(page, name, "Mythic Actions");
  await expect(mythic.getByText(/^If Kethra's Heart of the Mire trait is active/)).toBeVisible();
  await expect(mythic.getByText("Drowning Coil (Costs 2 Actions).", { exact: true })).toBeVisible();

  const regional = section(page, name, "Regional Effects");
  await expect(regional.getByText(/^Within 1 mile of the lair, fog rises/)).toBeVisible();
  await expect(regional.getByRole("listitem")).toHaveCount(3);
  // A regional effect has no name, so no bold name (a lone ".") is printed before it.
  await expect(regional.locator("span.font-bold")).toHaveCount(0);
});

test("a general monster with an unreadable filename CR gets the same CR prompt, with the reason", async ({ page }) => {
  const wasp = z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(TUNNEL_WASP, "utf8")));
  delete wasp.ChallengeRating;
  delete wasp.ProficiencyBonus;
  await page.goto("/");
  await page.getByLabel("Upload a statblock JSON").setInputFiles({ name: "TunnelWasp.CR1.5.2014.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(wasp)) });
  await page.getByRole("button", { name: "Check monster" }).click();

  await expect(page.getByText("This monster has no challenge rating", { exact: false })).toBeVisible();
  await expect(page.getByText("legendary", { exact: false })).toHaveCount(0);
  await expect(page.getByText('The filename\'s CR "1.5" isn\'t one this app reads.', { exact: false })).toBeVisible();

  await page.getByLabel("Challenge rating", { exact: true }).fill("0.5");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Continue to review" }).click();
  await expect(prop(page, "Tunnel Wasp", "Challenge")).toHaveText("Challenge 1/2 (Proficiency Bonus +2)");
});
