/** T066: the tracker sidebar duplicates and deletes trackers, and becomes a drawer below the xl breakpoint. */
import { expect, test, type Page } from "@playwright/test";
import { STORAGE_KEY } from "@/app/useTrackers";
import { StoreSchema } from "@/lib/encounter/storage";
import { MAESTRO, TUNNEL_WASP, addPlayer, loadMonster, stored } from "./helpers";

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Trackers" });

/** A tracker's select button in the sidebar. Its name is the tracker name followed by its HP and round. */
const row = (page: Page, name: string) => sidebar(page).getByRole("button", { name: new RegExp(`^${name}\\s*HP`) });

/** The sidebar button that opens the collapsed trackers list. Its name ends in the count, e.g. "Show all (2)". */
const showAll = (page: Page) => sidebar(page).getByRole("button", { name: /^Show all/ });

async function savedNames(page: Page): Promise<string[]> {
  const text = await stored(page, STORAGE_KEY);
  if (text === null) throw new Error("savedNames: nothing saved yet");
  return StoreSchema.parse(JSON.parse(text)).trackers.map((t) => t.name);
}

test("duplicating a damaged tracker gives a fresh, selected copy and leaves the original alone", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  // Start turn and the Battlefield are locked until the party has a player.
  await addPlayer(page, "Ann");
  await page.getByLabel("HP", { exact: true }).fill("100");
  await page.getByRole("button", { name: "Level 3: use one" }).click();
  await page.getByRole("button", { name: "Start turn" }).click();
  await expect(row(page, "Maestro Drazzuk")).toContainText("HP 100/136 · Round 2");

  await sidebar(page).getByRole("button", { name: "Duplicate Maestro Drazzuk" }).click();

  await expect(page.getByRole("heading", { name: "Maestro Drazzuk 2", exact: true })).toBeVisible();
  await expect(row(page, "Maestro Drazzuk 2")).toHaveAttribute("aria-current", "true");
  await expect(row(page, "Maestro Drazzuk 2")).toContainText("HP 136/136 · Round 1");
  await expect(page.getByLabel("HP", { exact: true })).toHaveValue("136");
  await expect(page.getByText("Round 1", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Level 3: restore one" })).toBeDisabled();
  await expect.poll(() => savedNames(page)).toEqual(["Maestro Drazzuk", "Maestro Drazzuk 2"]);

  await showAll(page).click();
  await row(page, "Maestro Drazzuk").click();
  await expect(page.getByRole("heading", { name: "Maestro Drazzuk", exact: true })).toBeVisible();
  await expect(row(page, "Maestro Drazzuk")).toHaveAttribute("aria-current", "true");
  await expect(page.getByLabel("HP", { exact: true })).toHaveValue("100");
  await expect(page.getByText("Round 2", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Level 3: restore one" })).toBeEnabled();
});

test("with a tracker selected the others are collapsed until the DM shows them all", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  // A single tracker needs no toggle.
  await expect(showAll(page)).toHaveCount(0);

  await sidebar(page).getByRole("button", { name: "Duplicate Maestro Drazzuk" }).click();
  await expect(row(page, "Maestro Drazzuk 2")).toHaveAttribute("aria-current", "true");
  await expect(row(page, "Maestro Drazzuk")).toHaveCount(0);
  await expect(showAll(page)).toHaveText("Show all (2)");
  await expect(showAll(page)).toHaveAttribute("aria-expanded", "false");

  await showAll(page).click();
  await expect(row(page, "Maestro Drazzuk")).toBeVisible();
  const hide = sidebar(page).getByRole("button", { name: "Show selected only" });
  await expect(hide).toHaveAttribute("aria-expanded", "true");
  await hide.click();
  await expect(row(page, "Maestro Drazzuk")).toHaveCount(0);

  // Picking another monster collapses the list onto it.
  await showAll(page).click();
  await row(page, "Maestro Drazzuk").click();
  await expect(row(page, "Maestro Drazzuk")).toHaveAttribute("aria-current", "true");
  await expect(row(page, "Maestro Drazzuk 2")).toHaveCount(0);
});

test("deleting a tracker asks first: cancelling keeps it, confirming removes it", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  await sidebar(page).getByRole("button", { name: "Duplicate Maestro Drazzuk" }).click();
  await expect.poll(() => savedNames(page)).toEqual(["Maestro Drazzuk", "Maestro Drazzuk 2"]);
  await showAll(page).click();

  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("Delete Maestro Drazzuk?");
    void dialog.dismiss();
  });
  await sidebar(page).getByRole("button", { name: "Delete Maestro Drazzuk", exact: true }).click();
  await expect(row(page, "Maestro Drazzuk")).toBeVisible();
  expect(await savedNames(page)).toEqual(["Maestro Drazzuk", "Maestro Drazzuk 2"]);

  page.once("dialog", (dialog) => void dialog.accept());
  await sidebar(page).getByRole("button", { name: "Delete Maestro Drazzuk", exact: true }).click();
  await expect(row(page, "Maestro Drazzuk")).toHaveCount(0);
  await expect(row(page, "Maestro Drazzuk 2")).toBeVisible();
  await expect.poll(() => savedNames(page)).toEqual(["Maestro Drazzuk 2"]);
});

test.describe("at tablet width", () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test("the sidebar is a drawer opened from the header", async ({ page }) => {
    await loadMonster(page, MAESTRO, "Maestro Drazzuk");
    const toggle = page.getByRole("button", { name: "Trackers", exact: true });

    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(row(page, "Maestro Drazzuk")).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(row(page, "Maestro Drazzuk")).toBeVisible();
    await row(page, "Maestro Drazzuk").click();
    await expect(row(page, "Maestro Drazzuk")).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    await toggle.click();
    await expect(row(page, "Maestro Drazzuk")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(row(page, "Maestro Drazzuk")).toBeHidden();

    await toggle.click();
    await sidebar(page).getByRole("button", { name: "Close trackers" }).click();
    await expect(row(page, "Maestro Drazzuk")).toBeHidden();

    await toggle.click();
    await expect(row(page, "Maestro Drazzuk")).toBeVisible();
    // The backdrop covers the page to the right of the drawer.
    await page.mouse.click(900, 400);
    await expect(row(page, "Maestro Drazzuk")).toBeHidden();

    for (const width of [1024, 768]) {
      await page.setViewportSize({ width, height: 768 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no horizontal scroll at ${width}px`).toBe(true);
    }
  });

  test("with no players, the drawer button points to the party", async ({ page }) => {
    await loadMonster(page, MAESTRO, "Maestro Drazzuk");
    const toggle = page.getByRole("button", { name: "Trackers", exact: true });
    await expect(toggle).toHaveAccessibleDescription("The party has no players yet. Add them in the Party panel.");
    await expect(page.getByText("Open Trackers and add a player first.")).toBeVisible();

    await toggle.click();
    await addPlayer(page, "Ann");
    await expect(toggle).toHaveAccessibleDescription("");
    await expect(page.getByText("Open Trackers and add a player first.")).toHaveCount(0);
  });
});

test("with no players, the Party panel is the starting point and the turn planner waits", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  const party = sidebar(page).getByRole("region", { name: "Party" });
  const locked = page.locator("[inert]");
  const startTurn = page.getByRole("button", { name: "Start turn" });
  const startTip = page.getByRole("tooltip").filter({ hasText: "Start turn works once the party has at least one player" });

  await expect(party.getByText("Start here: add the players Maestro Drazzuk is fighting.")).toBeVisible();
  // Players this turn, and the Battlefield column with the recommendation and turn log, can't be reached.
  await expect(locked.filter({ hasText: "Players this turn" })).toHaveCount(1);
  await expect(locked.filter({ hasText: "Battlefield" })).toHaveCount(1);
  await expect(page.getByText("Add a player in the Party panel first.")).toBeVisible();
  await expect(page.getByText("Recommendations need at least one player to target.")).toBeVisible();

  // Start turn is shown but does nothing; hover and keyboard focus say why.
  await expect(startTurn).toHaveAttribute("aria-disabled", "true");
  await expect(startTip).toBeHidden();
  await startTurn.hover();
  await expect(startTip).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(startTip).toBeHidden();
  await startTurn.focus();
  await expect(startTip).toBeVisible();
  // Forced: Playwright won't click an aria-disabled button, but a DM can, and it must not start a turn.
  await startTurn.click({ force: true });
  await expect(page.getByText("Round 1", { exact: true })).toBeVisible();

  await addPlayer(page, "Ann");
  await expect(party.getByText(/^Start here/)).toHaveCount(0);
  await expect(locked).toHaveCount(0);
  await expect(page.getByText("Add a player in the Party panel first.")).toHaveCount(0);
  await expect(startTurn).not.toHaveAttribute("aria-disabled");
  await startTurn.click();
  await expect(page.getByText("Round 2", { exact: true })).toBeVisible();
});

test("the party is edited in the sidebar; players this turn and the battlefield are their own panels", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  const party = sidebar(page).getByRole("region", { name: "Party" });

  // A new player opens for editing; Done closes it to a one-line summary with an Edit button.
  await party.getByRole("button", { name: "Add player" }).click();
  await party.getByLabel("Name").fill("Ann");
  await party.getByLabel("Class").fill("Fighter");
  await party.getByRole("button", { name: "Done" }).click();
  await expect(party.getByLabel("Name")).toBeHidden();
  await expect(party.getByText("Melee · Fighter")).toBeVisible();

  await party.getByRole("button", { name: "Edit Ann" }).click();
  await party.getByLabel("AC").fill("18");
  await party.getByRole("button", { name: "Done" }).click();
  await expect(party.getByText("Melee · Fighter · AC 18")).toBeVisible();

  const players = page.getByRole("region", { name: "Players this turn" });
  await expect(players.getByText("Ann")).toBeVisible();
  await expect(players.getByRole("combobox", { name: "HP", exact: true })).toBeVisible();
  await expect(players.getByRole("combobox", { name: "Cover", exact: true })).toBeVisible();
  await expect(players.getByRole("checkbox", { name: "Hit you" })).toBeVisible();

  // Zone is a one-tap strip.
  const zone = players.getByRole("group", { name: "Zone" });
  await zone.getByRole("button", { name: "Near" }).click();
  await expect(zone.getByRole("button", { name: "Near" })).toHaveAttribute("aria-pressed", "true");
  await expect(zone.getByRole("button", { name: "Engaged" })).toHaveAttribute("aria-pressed", "false");

  // A picked condition becomes a chip and leaves the dropdown, which goes back to "Pick one"; tapping the chip removes it.
  const conditions = players.getByRole("combobox", { name: "Conditions" });
  await conditions.selectOption("prone");
  await expect(conditions).toHaveValue("");
  await expect(conditions.getByRole("option", { name: "Prone" })).toHaveCount(0);
  // The dropdown stays narrow and the chip sits beside it, inside the player's box.
  const row = players.getByRole("article", { name: "Ann" });
  const [selectBox, chipBox, rowBox] = await Promise.all([
    conditions.boundingBox(),
    players.getByRole("button", { name: "Remove Prone" }).boundingBox(),
    row.boundingBox(),
  ]);
  if (!selectBox || !chipBox || !rowBox) throw new Error("conditions layout: an element has no box");
  expect(selectBox.width).toBeLessThan(100);
  expect(chipBox.x).toBeGreaterThan(selectBox.x + selectBox.width);
  expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
  expect(chipBox.width).toBeGreaterThan(40);
  await players.getByRole("button", { name: "Remove Prone" }).click();
  await expect(players.getByRole("button", { name: "Remove Prone" })).toHaveCount(0);
  await expect(conditions.getByRole("option", { name: "Prone" })).toHaveCount(1);

  // Collapsing keeps line 1 and hides the rest.
  const toggle = players.getByRole("button", { name: /^Ann/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(zone).toBeHidden();
  await expect(players.getByRole("combobox", { name: "HP", exact: true })).toBeVisible();
  await expect(toggle).toContainText("Near");
  await toggle.click();

  const battlefield = page.getByRole("region", { name: "Battlefield" });
  await expect(battlefield.getByRole("group", { name: "Allies" })).toBeVisible();
  await expect(battlefield.getByRole("button", { name: "Recommend" })).toBeVisible();

  // Exact feet take digits only, and move the zone to the one they fall in.
  const feet = players.getByLabel("Exact ft.");
  await feet.pressSequentially("3x3");
  await expect(feet).toHaveValue("33");
  await expect(zone.getByRole("button", { name: "Far", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(players.getByRole("status")).toHaveCount(0);

  // Tapping a zone the feet don't fall in clears the feet.
  await zone.getByRole("button", { name: "Engaged" }).click();
  await expect(feet).toHaveValue("");
});

test("each battlefield option explains itself in a tooltip", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  // Start turn and the Battlefield are locked until the party has a player.
  await addPlayer(page, "Ann");
  const battlefield = page.getByRole("region", { name: "Battlefield" });
  for (const name of ["Allies", "Difficult terrain", "Chokepoint", "Escape route", "No flying", "DM notes"]) {
    await expect(battlefield.getByRole("button", { name: `About ${name}` })).toBeVisible();
  }

  // Hover shows it, moving away hides it.
  await battlefield.getByRole("button", { name: "About Escape route" }).hover();
  await expect(page.getByRole("tooltip")).toContainText("retreat");
  await page.mouse.move(0, 0);
  await expect(page.getByRole("tooltip")).toHaveCount(0);

  // Keyboard focus shows it, Escape hides it.
  await battlefield.getByRole("button", { name: "About DM notes" }).focus();
  await expect(page.getByRole("tooltip")).toContainText("carry over");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);

  // A tap (touch has no hover) shows it, and doesn't press the chip it sits on.
  await battlefield.getByRole("button", { name: "About Chokepoint" }).click();
  await expect(page.getByRole("tooltip")).toContainText("narrow");
  await expect(battlefield.getByRole("button", { name: "Chokepoint", exact: true })).toHaveAttribute("aria-pressed", "false");

  // A bottom-row chip's tip fits inside the panel, which clips anything past its edge.
  await battlefield.getByRole("button", { name: "About No flying" }).click();
  const [tipBox, panelBox] = await Promise.all([page.getByRole("tooltip").boundingBox(), battlefield.boundingBox()]);
  if (!tipBox || !panelBox) throw new Error("terrain tip: an element has no box");
  expect(tipBox.y + tipBox.height).toBeLessThanOrEqual(panelBox.y + panelBox.height);
});

test("allies are a stepper and terrain flags are toggle chips", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  // Start turn and the Battlefield are locked until the party has a player.
  await addPlayer(page, "Ann");
  const battlefield = page.getByRole("region", { name: "Battlefield" });
  const allies = battlefield.getByRole("group", { name: "Allies" });

  // 0 means no allies, so there's nothing below it.
  await expect(allies.getByRole("status")).toHaveText("0");
  await expect(allies.getByRole("button", { name: "One fewer ally" })).toBeDisabled();
  await allies.getByRole("button", { name: "One more ally" }).click();
  await allies.getByRole("button", { name: "One more ally" }).click();
  await expect(allies.getByRole("status")).toHaveText("2");
  await allies.getByRole("button", { name: "One fewer ally" }).click();
  await expect(allies.getByRole("status")).toHaveText("1");

  // "No flying" is pressed to rule flying out, the opposite of the flag it sets.
  const noFlying = battlefield.getByRole("button", { name: "No flying", exact: true });
  await expect(noFlying).toHaveAttribute("aria-pressed", "false");
  await noFlying.click();
  await expect(noFlying).toHaveAttribute("aria-pressed", "true");
});

test("at desktop width the sidebar is a column and the drawer button is hidden", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  await expect(page.getByRole("button", { name: "Trackers", exact: true })).toBeHidden();
  await expect(row(page, "Maestro Drazzuk")).toBeVisible();
});

test("at desktop width a tab on the sidebar's edge hides it, giving its column to the content", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  const statblock = page.getByRole("heading", { name: "Maestro Drazzuk", exact: true });
  const [before, sideBox, hideBox] = await Promise.all([
    statblock.boundingBox(),
    sidebar(page).boundingBox(),
    page.getByRole("button", { name: "Hide trackers" }).boundingBox(),
  ]);
  if (!before || !sideBox || !hideBox) throw new Error("collapse: an element has no box");
  // The tab sits in the gap between the sidebar and the monster column, level with the Trackers panel's top.
  expect(hideBox.x).toBeGreaterThanOrEqual(sideBox.x + sideBox.width);
  expect(hideBox.x + hideBox.width).toBeLessThanOrEqual(before.x);
  expect(Math.abs(hideBox.y - sideBox.y)).toBeLessThan(2);

  await page.getByRole("button", { name: "Hide trackers" }).click();
  await expect(sidebar(page)).toBeHidden();
  const [after, showBox] = await Promise.all([statblock.boundingBox(), page.getByRole("button", { name: "Show trackers" }).boundingBox()]);
  if (!after || !showBox) throw new Error("collapse: an element has no box");
  expect(after.x).toBeLessThan(before.x);
  // Hidden, the tab stays at the page's left edge, at the same height.
  expect(showBox.x + showBox.width).toBeLessThanOrEqual(after.x);
  expect(Math.abs(showBox.y - hideBox.y)).toBeLessThan(2);

  await page.getByRole("button", { name: "Show trackers" }).click();
  await expect(row(page, "Maestro Drazzuk")).toBeVisible();
});

/** The list shows its first five items in full and scrolls to the rest. */
async function expectFiveThenScroll(list: ReturnType<Page["getByRole"]>) {
  const items = list.getByRole("listitem");
  await expect(items).toHaveCount(6);
  // Clicking a lower row scrolls the list to it, so measure from the top.
  await list.evaluate((el) => el.scrollTo(0, 0));
  const [listBox, fifth, sixth] = await Promise.all([list.boundingBox(), items.nth(4).boundingBox(), items.nth(5).boundingBox()]);
  if (!listBox || !fifth || !sixth) throw new Error("five then scroll: an element has no box");
  expect(fifth.y + fifth.height).toBeLessThanOrEqual(listBox.y + listBox.height + 1);
  expect(sixth.y).toBeGreaterThanOrEqual(listBox.y + listBox.height - 1);
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
}

test("the trackers and party lists show five rows, then scroll", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  const party = sidebar(page).getByRole("region", { name: "Party" });
  for (let i = 0; i < 6; i++) await party.getByRole("button", { name: "Add player" }).click();
  await party.getByRole("button", { name: "Done" }).click();
  await expectFiveThenScroll(party.getByRole("list"));

  for (let i = 0; i < 5; i++) await sidebar(page).getByRole("button", { name: /^Duplicate/ }).click();
  await showAll(page).click();
  await expectFiveThenScroll(sidebar(page).getByRole("list").first());
});

/** Adds the Tunnel Wasp from the sidebar's Add monster, up to the step after the review. */
async function addTunnelWasp(page: Page) {
  await sidebar(page).getByRole("button", { name: "Add monster" }).click();
  await page.getByLabel("Upload a statblock JSON").setInputFiles(TUNNEL_WASP);
  await page.getByRole("button", { name: "Check monster" }).click();
  await page.getByRole("button", { name: "Continue to review" }).click();
  await page.getByRole("button", { name: "Continue to party" }).click();
}

test("a party saved as a group can start a new monster's party", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  const party = sidebar(page).getByRole("region", { name: "Party" });
  await expect(party.getByRole("button", { name: "Save as group" })).toBeDisabled();

  await party.getByRole("button", { name: "Add player" }).click();
  await party.getByLabel("Name").fill("Ann");
  await party.getByRole("button", { name: "Done" }).click();
  await party.getByRole("button", { name: "Save as group" }).click();
  await party.getByLabel("Group name").fill("The Wardens");
  await party.getByRole("button", { name: "Save", exact: true }).click();
  await expect(party.getByRole("status")).toHaveText("Saved as The Wardens.");

  // A second player stays on Maestro's party only: the group is a copy.
  await party.getByRole("button", { name: "Add player" }).click();
  await party.getByLabel("Name").fill("Bo");
  await party.getByRole("button", { name: "Done" }).click();

  await addTunnelWasp(page);
  const picker = page.getByRole("region", { name: "Who is Tunnel Wasp fighting?" });
  await expect(picker.getByRole("radio", { name: /Same party as Maestro Drazzuk/ })).toBeChecked();
  await expect(picker.getByRole("radio", { name: /Same party as Maestro Drazzuk/ })).toHaveAccessibleName(/Ann, Bo/);

  // Back keeps the flow, and confirming again returns to the step.
  await picker.getByRole("button", { name: "Back to review" }).click();
  await page.getByRole("button", { name: "Continue to party" }).click();

  await picker.getByRole("radio", { name: /The Wardens/ }).check();
  await picker.getByRole("button", { name: "Start tracker" }).click();

  await expect(page.getByRole("heading", { name: "Tunnel Wasp", exact: true })).toBeVisible();
  await expect(party.getByText("Ann")).toBeVisible();
  await expect(party.getByText("Bo")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Players this turn" }).getByText("Ann")).toBeVisible();
  await expect
    .poll(async () => {
      const text = await stored(page, STORAGE_KEY);
      return text === null ? [] : StoreSchema.parse(JSON.parse(text)).groups.map((g) => [g.name, g.players.map((p) => p.name)]);
    })
    .toEqual([["The Wardens", ["Ann"]]]);
});

test("a saved group is deleted from the party step, after the DM confirms", async ({ page }) => {
  await loadMonster(page, MAESTRO, "Maestro Drazzuk");
  const party = sidebar(page).getByRole("region", { name: "Party" });
  await party.getByRole("button", { name: "Add player" }).click();
  await party.getByRole("button", { name: "Done" }).click();
  await party.getByRole("button", { name: "Save as group" }).click();
  await party.getByLabel("Group name").fill("Pregens");
  await party.getByRole("button", { name: "Save", exact: true }).click();

  await addTunnelWasp(page);
  const picker = page.getByRole("region", { name: "Who is Tunnel Wasp fighting?" });
  page.once("dialog", (dialog) => void dialog.accept());
  await picker.getByRole("button", { name: "Delete group Pregens" }).click();
  await expect(picker.getByRole("radio", { name: /Pregens/ })).toHaveCount(0);

  await picker.getByRole("radio", { name: /No players yet/ }).check();
  await picker.getByRole("button", { name: "Start tracker" }).click();
  await expect(page.getByRole("heading", { name: "Tunnel Wasp", exact: true })).toBeVisible();
  await expect(party.getByText("No players yet.")).toBeVisible();
});
