/**
 * T063: the encounter survives a reload, and an unreadable save starts the app empty with a warning.
 * T069: the settings (always shown above the statblock) save, survive a reload, and manual recharge skips the roll.
 * One turn per round: an applied round disables Recommend and offers Start turn beside it, and Undo takes the turn back.
 * Multiattack targets: the per-attack sheet splits the attacks, and Apply logs each attack's target.
 */
import { expect, test, type Page } from "@playwright/test";
import { CORRUPT_KEY, STORAGE_KEY } from "@/app/useTrackers";
import { apply, blankSituation, defaultPlayerTurn, suggestTemperament } from "@/lib/encounter/state";
import type { Recommendation } from "@/lib/decide/types";
import { StoreSchema, serialize } from "@/lib/encounter/storage";
import { buildLegalOptions } from "@/lib/monster/options";
import { MAESTRO, addPlayer, loadMonster, stored } from "./helpers";

async function savedStore(page: Page) {
  const text = await stored(page, STORAGE_KEY);
  if (text === null) throw new Error("savedStore: nothing saved yet");
  return StoreSchema.parse(JSON.parse(text));
}

/**
 * Gives the saved tracker one player and one applied turn (Discordant Strike, so its recharge is
 * spent), through the real `apply`, then reloads. Skips the decide request, which needs Jev.
 */
async function addAppliedTurn(page: Page) {
  const store = await savedStore(page);
  const [tracker] = store.trackers;
  if (!tracker) throw new Error("addAppliedTurn: no tracker saved");
  const situation = { ...blankSituation(), players: [defaultPlayerTurn("p1")] };
  const played = apply(
    { ...tracker, roster: [{ id: "p1", name: "Ann", role: "melee", class: "Fighter" }], situation },
    {
      moveBefore: "closeIn",
      action: { key: "act_discordant_strike", name: "Discordant Strike", abilityId: "act_discordant_strike", targetIds: ["p1"] },
      bonusAction: null,
      moveAfter: "hold",
      situation,
      recommended: true,
    },
  );
  const saved = serialize({ ...store, trackers: [played] });
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [STORAGE_KEY, saved] as const);
  await page.reload();
}

test("encounter edits and turn results survive a reload", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  await addAppliedTurn(page);
  // The Action line; the Rolls list below it names the same roll.
  await expect(page.getByRole("region", { name: "Turn log" }).locator("dd").getByText("Discordant Strike → Ann")).toBeVisible();

  // Round 1's turn is applied, so the Battlefield panel disables Recommend and offers Start turn beside it.
  const battlefield = page.getByRole("region", { name: "Battlefield" });
  await expect(page.getByText("Round 1's turn is applied. Record its result in the turn log.")).toBeVisible();
  await expect(battlefield.getByRole("button", { name: "Recommend" })).toBeDisabled();
  const appliedTip = battlefield.getByRole("tooltip");
  await expect(appliedTip).toBeHidden();
  // Forced: the disabled button lets the pointer through to its wrapper, which shows the tip.
  await battlefield.getByRole("button", { name: "Recommend" }).hover({ force: true });
  await expect(appliedTip).toHaveText("Round 1's turn is applied. Start turn to move on, or undo it in the turn log.");
  await battlefield.getByRole("button", { name: "Start turn" }).click();
  await expect(page.getByText("Discordant Strike: rolled")).toBeVisible();
  await expect(battlefield.getByRole("button", { name: "Recommend" })).toBeEnabled();
  await expect(battlefield.getByRole("button", { name: "Start turn" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  await page.getByLabel("HP", { exact: true }).fill("100");
  await page.getByRole("button", { name: "Level 3: use one" }).click();
  // Discordant Strike is a save, so Ann's roll is Failed / Saved; Downed and conditions are per player.
  const turnLog = page.getByRole("region", { name: "Turn log" });
  await turnLog.getByRole("group", { name: "Discordant Strike on Ann" }).getByRole("button", { name: "Failed" }).click();
  const annAfter = turnLog.getByRole("group", { name: "Ann after the turn" });
  // Conditions from the "Pick one" dropdown become chips beside Ann's name, at most 3 of them.
  const addCondition = annAfter.getByRole("combobox", { name: "Add a condition to Ann" });
  for (const label of ["Deafened", "Frightened", "Prone"]) await addCondition.selectOption({ label });
  await expect(annAfter.getByRole("combobox", { name: "Ann has the most conditions one turn can add" })).toBeDisabled();
  await expect(annAfter.getByText("3 / 3", { exact: true })).toBeVisible();
  await annAfter.getByRole("button", { name: "Remove Frightened from Ann" }).click();
  await annAfter.getByRole("button", { name: "Remove Prone from Ann" }).click();
  await expect(addCondition).toBeEnabled();
  await expect(annAfter.getByRole("button", { name: /^Remove / })).toHaveText(["Deafened"]);

  // Downed explains itself. A tap shows the tip without pressing the chip; Escape hides it.
  await annAfter.getByRole("button", { name: "About Downed" }).click();
  await expect(page.getByRole("tooltip")).toContainText("0 HP");
  await expect(annAfter.getByRole("button", { name: "Downed", exact: true })).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);

  await page.getByLabel("Note", { exact: true }).fill("Shield went up");
  // Saving runs in an effect after each edit; wait for the last one to land before reloading.
  await expect.poll(() => stored(page, STORAGE_KEY)).toContain("Shield went up");

  await page.reload();
  await expect(page.getByRole("heading", { name: "Maestro Drazzuk" })).toBeVisible();
  await expect(page.getByText("Round 2", { exact: true })).toBeVisible();
  await expect(page.getByLabel("HP", { exact: true })).toHaveValue("100");
  await expect(page.getByText("2 / 3", { exact: true })).toHaveCount(1);
  await expect(turnLog.getByRole("button", { name: "Failed" })).toHaveAttribute("aria-pressed", "true");
  await expect(turnLog.getByRole("button", { name: "Saved" })).toHaveAttribute("aria-pressed", "false");
  await expect(turnLog.getByRole("button", { name: "Remove Deafened from Ann" })).toBeVisible();
  await expect(turnLog.getByRole("button", { name: "Downed", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await savedStore(page)).trackers[0]?.log[0]).toMatchObject({
    rolls: [{ name: "Discordant Strike", targetId: "p1", kind: "save", landed: true }],
    conditions: { p1: ["deafened"] },
  });
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue("Shield went up");
});

test("the turn log's conditions and Downed carry to the Players card, and come back off", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  await addAppliedTurn(page);
  const annRow = page.getByRole("article", { name: "Ann" });
  const annHp = annRow.getByRole("combobox", { name: "HP", exact: true });
  const annAfter = page.getByRole("region", { name: "Turn log" }).getByRole("group", { name: "Ann after the turn" });
  await expect(annHp).toHaveValue("healthy");

  await annAfter.getByRole("combobox", { name: "Add a condition to Ann" }).selectOption({ label: "Frightened" });
  await annAfter.getByRole("button", { name: "Downed", exact: true }).click();
  await expect(annRow.getByRole("button", { name: "Remove Frightened" })).toBeVisible();
  await expect(annHp).toHaveValue("down");

  await annAfter.getByRole("button", { name: "Remove Frightened from Ann" }).click();
  await annAfter.getByRole("button", { name: "Downed", exact: true }).click();
  await expect(annRow.getByRole("button", { name: /^Remove / })).toHaveCount(0);
  await expect(annHp).toHaveValue("healthy");

  // Undo takes back what the turn put on the row.
  await annAfter.getByRole("combobox", { name: "Add a condition to Ann" }).selectOption({ label: "Prone" });
  await annAfter.getByRole("button", { name: "Downed", exact: true }).click();
  await page.getByRole("button", { name: "Undo round 1's turn" }).click();
  await expect(annRow.getByRole("button", { name: /^Remove / })).toHaveCount(0);
  await expect(annHp).toHaveValue("healthy");
});

test("Undo takes back this round's applied turn and its recharge, and Recommend comes back", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  await addAppliedTurn(page);
  await expect(page.getByRole("button", { name: "Spent", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Undo round 1's turn" }).click();
  await expect(page.getByText("Discordant Strike → Ann")).toHaveCount(0);
  await expect(page.getByText("No turns yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Available", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Battlefield" }).getByRole("button", { name: "Recommend" })).toBeEnabled();
  await expect.poll(async () => (await savedStore(page)).trackers[0]?.log).toEqual([]);
});

test("a Multiattack's attacks are assigned to players one by one, and the log names each attack's target", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  // Ann and Bo are in melee reach; Cy is 300 ft away, beyond even a move.
  const store = await savedStore(page);
  const [saved] = store.trackers;
  if (!saved) throw new Error("no tracker saved");
  const situation = {
    ...blankSituation(),
    players: [
      { ...defaultPlayerTurn("p1"), zone: "engaged" as const },
      { ...defaultPlayerTurn("p2"), zone: "engaged" as const },
      { ...defaultPlayerTurn("p3"), zone: "veryFar" as const, distanceFt: 300 },
    ],
  };
  const roster = [
    { id: "p1", name: "Ann", role: "melee" as const, class: "Fighter" },
    { id: "p2", name: "Bo", role: "melee" as const, class: "Barbarian" },
    { id: "p3", name: "Cy", role: "ranged" as const, class: "Ranger" },
  ];
  const tracker = { ...saved, roster, situation };
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [STORAGE_KEY, serialize({ ...store, trackers: [tracker] })] as const);
  await page.reload();

  // The decide route needs Jev, so the test answers it: the recommendation names one target, Ann.
  const options = buildLegalOptions(tracker.reviewed, tracker.state, situation, tracker.settings.temperament);
  const recommendation: Recommendation = {
    moveBefore: "hold",
    action: { key: "act_multiattack", targetIds: ["p1"] },
    bonusAction: { key: "none" },
    moveAfter: "hold",
    tactic: null,
    confidence: "high",
    probabilities: {},
    nouls: {},
    warnings: [],
    plan: { lead: "Striker", detail: "Ann is the likeliest target." },
    targetP: { actions: { act_multiattack: { p1: 0.68, p2: 0.32 } }, bonusActions: {} },
    adjustments: [],
  };
  await page.route("**/api/decide", (route) => route.fulfill({ json: { ok: true, recommendation, options, meta: { model: "test", latencyMs: 1 } } }));
  await page.getByRole("region", { name: "Battlefield" }).getByRole("button", { name: "Recommend" }).click();

  const card = page.getByRole("region", { name: "Recommendation" });
  const pills = card.getByRole("group", { name: "Multiattack targets" });
  await expect(pills).toContainText("Ann×268%");
  await expect(card.getByRole("button", { name: "Apply as recommended" })).toBeVisible();

  await pills.getByRole("button", { name: "Assign Multiattack's attacks to players" }).click();
  const sheet = page.getByRole("dialog", { name: "Who does each attack hit?" });
  await expect(sheet).toBeVisible();
  const second = sheet.getByRole("group", { name: "Maestro's Blade 2" });
  // Out of reach is labelled, not blocked: the DM has the final say.
  await expect(second.getByRole("button", { name: /^Cy/ })).toContainText("Out of reach");
  await expect(second.getByRole("button", { name: /^Cy/ })).toBeEnabled();
  await second.getByRole("button", { name: /^Bo/ }).click();
  await expect(second.getByRole("button", { name: /^Bo/ })).toHaveAttribute("aria-pressed", "true");
  await expect(second.getByRole("button", { name: /^Ann/ })).toHaveAttribute("aria-pressed", "false");

  // "All to Ann" puts every attack back on the recommendation; then split again.
  await sheet.getByRole("button", { name: "All to Ann (recommended)" }).click();
  await expect(second.getByRole("button", { name: /^Ann/ })).toHaveAttribute("aria-pressed", "true");
  await second.getByRole("button", { name: /^Bo/ }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toBeHidden();

  await expect(pills).toContainText("Ann×168%");
  await expect(pills).toContainText("Bo×132%");
  await expect(card.getByText("Changed")).toBeVisible();
  await card.getByRole("button", { name: "Apply", exact: true }).click();

  // The log gives each attack its own line.
  const turnLog = page.getByRole("region", { name: "Turn log" });
  const attackLines = turnLog.locator("dd ul li");
  await expect(attackLines).toHaveText(["Maestro's Blade→ Ann", "Maestro's Blade→ Bo"]);
  // Each attack gets its own Hit / Miss.
  const rolls = turnLog.getByRole("region", { name: "Rolls for round 1" });
  await rolls.getByRole("group", { name: "Maestro's Blade on Bo" }).getByRole("button", { name: "Miss" }).click();
  await expect(rolls.getByRole("group", { name: "Maestro's Blade on Ann" }).getByRole("button", { name: "Hit" })).toHaveAttribute("aria-pressed", "false");
  await expect
    .poll(async () => (await savedStore(page)).trackers[0]?.log.at(-1)?.rolls.map((r) => r.landed))
    .toEqual([undefined, false]);
  await expect(turnLog.getByText("Overridden")).toBeVisible();
  await expect(turnLog.getByText("Hold, then hold")).toBeVisible();
  await expect
    .poll(async () => (await savedStore(page)).trackers[0]?.log.at(-1)?.attackTargets?.map((a) => a.targetId))
    .toEqual(["p1", "p2"]);

  // Unchanged, both attacks go to Ann and share one line.
  await page.getByRole("button", { name: "Undo round 1's turn" }).click();
  await page.getByRole("region", { name: "Battlefield" }).getByRole("button", { name: "Recommend" }).click();
  await card.getByRole("button", { name: "Apply as recommended" }).click();
  await expect(attackLines).toHaveText(["Maestro's Blade ×2→ Ann"]);
  await expect(turnLog.getByText("Recommended")).toBeVisible();
});

test("settings are saved, survive a reload, and manual recharge skips the roll", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  // Start turn and the Battlefield are locked until the party has a player.
  await addPlayer(page, "Ann");
  const int = (await savedStore(page)).trackers[0]?.reviewed.intScore;
  if (int === undefined) throw new Error("no tracker saved");
  const suggested = suggestTemperament(int);
  const other = suggested === "genius" ? "feral" : "genius";

  // Settings start collapsed above the statblock, so the statblock shows higher up.
  const settings = page.getByRole("region", { name: "Settings" });
  const openSettings = () => settings.locator("summary").click();
  await expect(settings).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Temperament", exact: true })).toBeHidden();
  await openSettings();
  // By role, not getByLabel: the wrapping <label>'s text includes every option's text.
  const temperament = page.getByRole("combobox", { name: "Temperament", exact: true });
  const marked = temperament.locator("option", { hasText: `(suggested for INT ${int})` });
  await expect(marked).toHaveCount(1);
  await expect(marked).toHaveAttribute("value", suggested);
  await expect(temperament).toHaveValue(suggested);

  await temperament.selectOption(other);
  await page.getByLabel("Morale", { exact: true }).fill("15");
  const manual = page.getByRole("group", { name: "Recharge mode" }).getByRole("button", { name: "Manual" });
  await manual.click();
  await expect
    .poll(async () => (await savedStore(page)).trackers[0]?.settings)
    .toEqual({ temperament: other, morale: 15, rechargeMode: "manual" });

  await page.reload();
  await openSettings();
  await expect(temperament).toHaveValue(other);
  await expect(page.getByLabel("Morale", { exact: true })).toHaveValue("15");
  await expect(manual).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Available", exact: true }).click();
  await expect(page.getByRole("button", { name: "Spent", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Start turn" }).click();
  await expect(page.getByText("Recharge is manual")).toBeVisible();
  await expect(page.getByText("Discordant Strike: rolled")).toHaveCount(0);
});

test("an unreadable save shows the storage warning and an empty app", async ({ page }) => {
  await page.goto("/");
  await page.evaluate((key) => localStorage.setItem(key, "{not json"), STORAGE_KEY);
  await page.reload();

  await expect(page.getByRole("alert").filter({ hasText: "Saved trackers were unreadable" })).toBeVisible();
  await expect(page.getByText("No trackers yet.")).toBeVisible();
  expect(await stored(page, CORRUPT_KEY)).toBe("{not json");
});
