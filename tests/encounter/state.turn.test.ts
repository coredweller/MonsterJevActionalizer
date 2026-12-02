import { describe, expect, it, vi } from "vitest";
import {
  MAX_TURN_CONDITIONS,
  addCondition,
  apply,
  createTracker,
  recordNote,
  recordDowned,
  recordRoll,
  removeCondition,
  setConcentration,
  setConditions,
  setHp,
  setLegendary,
  setPerDay,
  setRecharge,
  setSettings,
  setSlots,
  startTurn,
  touchedPlayers,
} from "@/lib/encounter/state";
import { TrackerSchema, type ApplyChoice, type Tracker } from "@/lib/encounter/types";
import { ability, handReviewed, slots } from "../helpers/reviewed";

const NOW = "2026-10-12T12:00:00.000Z";

/** A general monster with every kind of resource: two recharge abilities, a daily use and slots. */
const warpriest = handReviewed(
  "AshenWarpriest",
  [
    ability({ id: "act_mace", name: "Mace", attack: { kind: "melee", bonus: 5, reach: 5 } }),
    ability({ id: "act_ash_burst", name: "Ash Burst", uses: { kind: "recharge", min: 5 }, singleTarget: false, save: { ability: "Dexterity", dc: 13 } }),
    ability({ id: "act_cinder_ward", name: "Cinder Ward", uses: { kind: "per-day", max: 2 } }),
    ability({ id: "act_ember_roar", name: "Ember Roar", uses: { kind: "recharge", min: 6 }, singleTarget: false }),
    ability({ id: "spl_hold_person", name: "Hold Person", source: "Spellcasting", uses: { kind: "slot", level: 2 }, spellLevel: 2, concentration: true }),
  ],
  { spellcasting: slots({ "1": 4, "2": 3 }), hpMax: 60 },
);

/** A legendary monster: 3 legendary actions and Legendary Resistance (3/Day) from its statblock. */
const hag = handReviewed("BriarthornHag", [ability({ id: "act_thorn_lash", name: "Thorn Lash" })]);

const general = (): Tracker => createTracker(warpriest, "t1", NOW);
const legendary = (): Tracker => createTracker(hag, "t2", NOW);

/** An rng that returns these values in order and fails the test if called once more. */
function rngOf(...values: number[]): () => number {
  let i = 0;
  return () => {
    const value = values[i++];
    if (value === undefined) throw new Error(`rng called ${i} times, expected ${values.length}`);
    return value;
  };
}

const withState = (t: Tracker, state: Partial<Tracker["state"]>): Tracker => ({ ...t, state: { ...t.state, ...state } });
const bothSpent = (t: Tracker): Tracker => withState(t, { recharge: { act_ash_burst: "spent", act_ember_roar: "spent" } });
const manual = (t: Tracker): Tracker => ({ ...t, settings: { ...t.settings, rechargeMode: "manual" } });

describe("startTurn", () => {
  it("moves the round on and leaves the log and situation alone", () => {
    const before = general();
    const { tracker } = startTurn(before, rngOf());
    expect(tracker.state.round).toBe(2);
    expect(tracker.log).toBe(before.log);
    expect(tracker.situation).toBe(before.situation);
    expect(before.state.round).toBe(1);
  });

  it("auto mode: rolls 1 + floor(rng * 6) per spent recharge ability, in ability order, and recharges on roll ≥ min", () => {
    // 0.7 → 5: Ash Burst (5–6) recharges, Ember Roar (6) doesn't.
    const { tracker, rolls } = startTurn(bothSpent(general()), rngOf(0.7, 0.7));
    expect(rolls).toEqual([
      { abilityId: "act_ash_burst", name: "Ash Burst", roll: 5, min: 5, recharged: true },
      { abilityId: "act_ember_roar", name: "Ember Roar", roll: 5, min: 6, recharged: false },
    ]);
    expect(tracker.state.recharge).toEqual({ act_ash_burst: "available", act_ember_roar: "spent" });
  });

  it("auto mode: the d6 runs 1 to 6", () => {
    const { rolls } = startTurn(bothSpent(general()), rngOf(0, 0.9999));
    expect(rolls.map((r) => r.roll)).toEqual([1, 6]);
    expect(rolls.map((r) => r.recharged)).toEqual([false, true]);
  });

  it("auto mode: an available recharge ability isn't rolled", () => {
    const t = withState(general(), { recharge: { act_ash_burst: "available", act_ember_roar: "spent" } });
    const { tracker, rolls } = startTurn(t, rngOf(0.9999));
    expect(rolls).toEqual([{ abilityId: "act_ember_roar", name: "Ember Roar", roll: 6, min: 6, recharged: true }]);
    expect(tracker.state.recharge).toEqual({ act_ash_burst: "available", act_ember_roar: "available" });
  });

  it("manual mode: makes no rolls and leaves recharge as it is", () => {
    const rng = vi.fn(() => 0.9999);
    const { tracker, rolls } = startTurn(manual(bothSpent(general())), rng);
    expect(rng).not.toHaveBeenCalled();
    expect(rolls).toEqual([]);
    expect(tracker.state.recharge).toEqual({ act_ash_burst: "spent", act_ember_roar: "spent" });
    expect(tracker.state.round).toBe(2);
  });

  it.each([
    ["auto", (t: Tracker) => t],
    ["manual", manual],
  ])("%s mode: refills legendary actions but not Legendary Resistance", (_mode, mode) => {
    const t = mode(withState(legendary(), { legendaryActionsLeft: 0, legendaryResistanceLeft: 1 }));
    const { tracker } = startTurn(t, rngOf());
    expect(tracker.state.legendaryActionsLeft).toBe(3);
    expect(tracker.state.legendaryResistanceLeft).toBe(1);
  });

  it("a general monster keeps 0 legendary actions", () => {
    expect(startTurn(general(), rngOf()).tracker.state.legendaryActionsLeft).toBe(0);
  });
});

describe("recording a turn's results", () => {
  /** Mace at p1, then Ash Burst on p1 and p2: one attack roll and two saves across two turns. */
  const mace: ApplyChoice = {
    moveBefore: "hold",
    action: { key: "act_mace", name: "Mace", abilityId: "act_mace", targetIds: ["p1"] },
    bonusAction: null,
    moveAfter: "hold",
    situation: general().situation,
    recommended: true,
  };
  const burst: ApplyChoice = { ...mace, action: { key: "act_ash_burst", name: "Ash Burst", abilityId: "act_ash_burst", targetIds: ["p1", "p2"] } };
  const twoTurns = (): Tracker => apply(startTurn(apply(general(), mace), () => 0).tracker, burst);

  describe("recordRoll", () => {
    it("sets one roll of one entry, and leaves the others alone", () => {
      const t = recordRoll(twoTurns(), 1, 1, true);
      expect(t.log[1]?.rolls.map((r) => r.landed)).toEqual([undefined, true]);
      expect(t.log[0]?.rolls[0]).not.toHaveProperty("landed");
    });

    it("records a miss or a save as false, and undefined clears it", () => {
      const missed = recordRoll(twoTurns(), 0, 0, false);
      expect(missed.log[0]?.rolls[0]?.landed).toBe(false);
      expect(recordRoll(missed, 0, 0, undefined).log[0]?.rolls[0]).not.toHaveProperty("landed");
    });

    it("does not change the tracker it was given", () => {
      const before = twoTurns();
      recordRoll(before, 1, 0, true);
      expect(before.log[1]?.rolls[0]).not.toHaveProperty("landed");
    });

    it.each([
      [-1, 0, /log entry -1/],
      [2, 0, /log entry 2/],
      [0, 1, /roll 1/],
    ])("throws for an entry or roll that doesn't exist (entry %i, roll %i)", (i, r, message) => {
      expect(() => recordRoll(twoTurns(), i, r, true)).toThrow(message);
    });
  });

  describe("recordDowned", () => {
    it("turns Downed on and off for one player", () => {
      const downed = recordDowned(twoTurns(), 1, "p2", true);
      expect(downed.log[1]?.downed).toEqual(["p2"]);
      expect(recordDowned(downed, 1, "p2", false).log[1]?.downed).toEqual([]);
    });

    it("keeps players in the order the turn touched them, whatever order they're set in", () => {
      const t = recordDowned(recordDowned(twoTurns(), 1, "p2", true), 1, "p1", true);
      expect(t.log[1]?.downed).toEqual(["p1", "p2"]);
    });

    it("setting it to what it already is changes nothing", () => {
      const once = recordDowned(twoTurns(), 1, "p1", true);
      expect(recordDowned(once, 1, "p1", true).log[1]?.downed).toEqual(["p1"]);
      expect(recordDowned(twoTurns(), 1, "p1", false).log[1]?.downed).toEqual([]);
    });

    it("throws for a player the turn didn't touch, or an entry that doesn't exist", () => {
      expect(() => recordDowned(twoTurns(), 0, "p2", true)).toThrow(/p2/);
      expect(() => recordDowned(twoTurns(), 5, "p1", true)).toThrow(/log entry 5/);
    });
  });

  describe("addCondition and removeCondition", () => {
    it("adds conditions to one player in the order picked, and leaves other players alone", () => {
      const t = addCondition(addCondition(twoTurns(), 1, "p2", "prone"), 1, "p2", "frightened");
      expect(t.log[1]?.conditions).toEqual({ p2: ["prone", "frightened"] });
      expect(twoTurns().log[1]?.conditions).toEqual({});
    });

    it("allows at most 3 per player per turn", () => {
      expect(MAX_TURN_CONDITIONS).toBe(3);
      const three = (["prone", "poisoned", "grappled"] as const).reduce((t, c) => addCondition(t, 1, "p1", c), twoTurns());
      expect(three.log[1]?.conditions.p1).toEqual(["prone", "poisoned", "grappled"]);
      expect(() => addCondition(three, 1, "p1", "stunned")).toThrow(/at most 3/);
      // The limit is per player: another player still gets their own 3.
      expect(addCondition(three, 1, "p2", "stunned").log[1]?.conditions.p2).toEqual(["stunned"]);
    });

    it("throws when the player already has that condition from this turn", () => {
      expect(() => addCondition(addCondition(twoTurns(), 1, "p1", "prone"), 1, "p1", "prone")).toThrow(/prone/);
    });

    it("removes one condition, and a player left with none drops out of the record", () => {
      const two = addCondition(addCondition(twoTurns(), 1, "p1", "prone"), 1, "p1", "poisoned");
      const one = removeCondition(two, 1, "p1", "prone");
      expect(one.log[1]?.conditions).toEqual({ p1: ["poisoned"] });
      expect(removeCondition(one, 1, "p1", "poisoned").log[1]?.conditions).toEqual({});
    });

    it("throws when removing a condition the player doesn't have from this turn", () => {
      expect(() => removeCondition(twoTurns(), 1, "p1", "prone")).toThrow(/prone/);
    });

    it("throws for a player the turn didn't touch, or an entry that doesn't exist", () => {
      expect(() => addCondition(twoTurns(), 0, "p2", "prone")).toThrow(/p2/);
      expect(() => addCondition(twoTurns(), 5, "p1", "prone")).toThrow(/log entry 5/);
    });

    it("does not change the tracker it was given", () => {
      const before = twoTurns();
      addCondition(before, 1, "p1", "prone");
      expect(before.log[1]?.conditions).toEqual({});
    });
  });

  describe("results carry to the Players card", () => {
    /** p1 is already prone and bloodied, p2 is healthy with no conditions. */
    const rows = (t: Tracker): Tracker => ({
      ...t,
      situation: {
        ...t.situation,
        players: [
          { playerId: "p1", zone: "engaged", apparentHp: "bloodied", conditions: ["prone"], cover: "none", hitMonsterLastRound: false, clusteredWith: [] },
          { playerId: "p2", zone: "near", apparentHp: "healthy", conditions: [], cover: "none", hitMonsterLastRound: false, clusteredWith: [] },
        ],
      },
    });
    const row = (t: Tracker, id: string) => t.situation.players.find((p) => p.playerId === id);

    it("picking a condition adds it to the player's row and remembers it was added", () => {
      const t = addCondition(rows(twoTurns()), 1, "p2", "frightened");
      expect(row(t, "p2")?.conditions).toEqual(["frightened"]);
      expect(t.log[1]?.carried).toEqual({ p2: ["frightened"] });
    });

    it("a condition the player already has isn't added twice or remembered", () => {
      const t = addCondition(rows(twoTurns()), 1, "p1", "prone");
      expect(row(t, "p1")?.conditions).toEqual(["prone"]);
      expect(t.log[1]?.conditions).toEqual({ p1: ["prone"] });
      expect(t.log[1]?.carried).toEqual({});
    });

    it("× takes a condition off the row only if this entry added it", () => {
      const added = addCondition(addCondition(rows(twoTurns()), 1, "p1", "prone"), 1, "p1", "poisoned");
      expect(row(added, "p1")?.conditions).toEqual(["prone", "poisoned"]);
      const t = removeCondition(removeCondition(added, 1, "p1", "poisoned"), 1, "p1", "prone");
      expect(row(t, "p1")?.conditions).toEqual(["prone"]);
      expect(t.log[1]?.carried).toEqual({});
    });

    it("× after the DM already took the condition off the row leaves the row alone", () => {
      const added = addCondition(rows(twoTurns()), 1, "p2", "frightened");
      const cleared = { ...added, situation: { ...added.situation, players: added.situation.players.map((p) => ({ ...p, conditions: [] })) } };
      expect(row(removeCondition(cleared, 1, "p2", "frightened"), "p2")?.conditions).toEqual([]);
    });

    it("Downed sets apparent HP to down, and turning it off puts back what it was", () => {
      const down = recordDowned(rows(twoTurns()), 1, "p1", true);
      expect(row(down, "p1")?.apparentHp).toBe("down");
      expect(down.log[1]?.downedFrom).toEqual({ p1: "bloodied" });
      const up = recordDowned(down, 1, "p1", false);
      expect(row(up, "p1")?.apparentHp).toBe("bloodied");
      expect(up.log[1]?.downedFrom).toEqual({});
    });

    it("turning Downed off after the DM changed apparent HP leaves the row alone", () => {
      const down = recordDowned(rows(twoTurns()), 1, "p1", true);
      const healed = { ...down, situation: { ...down.situation, players: down.situation.players.map((p) => (p.playerId === "p1" ? { ...p, apparentHp: "nearDown" as const } : p)) } };
      expect(row(recordDowned(healed, 1, "p1", false), "p1")?.apparentHp).toBe("nearDown");
    });

    it("Downed on a player already down remembers nothing", () => {
      const start = rows(twoTurns());
      const alreadyDown = { ...start, situation: { ...start.situation, players: start.situation.players.map((p) => ({ ...p, apparentHp: "down" as const })) } };
      const t = recordDowned(alreadyDown, 1, "p2", true);
      expect(t.log[1]?.downedFrom).toEqual({});
      expect(row(recordDowned(t, 1, "p2", false), "p2")?.apparentHp).toBe("down");
    });

    it("a player not in the situation gets the log record only", () => {
      const t = recordDowned(addCondition(twoTurns(), 1, "p1", "prone"), 1, "p1", true);
      expect(t.situation.players).toEqual([]);
      expect(t.log[1]?.conditions).toEqual({ p1: ["prone"] });
      expect(t.log[1]?.carried).toEqual({});
      expect(t.log[1]?.downedFrom).toEqual({});
    });

    it("an older saved entry without the new records still loads", () => {
      const { carried: _c, downedFrom: _d, ...old } = twoTurns().log[1] ?? {};
      const parsed = TrackerSchema.parse({ ...twoTurns(), log: [old] });
      expect(parsed.log[0]?.carried).toEqual({});
      expect(parsed.log[0]?.downedFrom).toEqual({});
    });
  });

  describe("recordNote", () => {
    it("sets the note, and an empty note removes it", () => {
      const noted = recordNote(twoTurns(), 1, "dropped the cleric");
      expect(noted.log[1]?.note).toBe("dropped the cleric");
      expect(recordNote(noted, 1, "").log[1]).not.toHaveProperty("note");
    });

    it("throws for a log entry that doesn't exist", () => {
      expect(() => recordNote(twoTurns(), 2, "x")).toThrow(/log entry 2/);
    });
  });

  describe("touchedPlayers", () => {
    it("lists each player the action and bonus action targeted, once, in order", () => {
      const entry = apply(general(), {
        ...burst,
        action: { key: "act_ash_burst", name: "Ash Burst", abilityId: "act_ash_burst", targetIds: ["p2", "p1"] },
        bonusAction: { key: "act_mace", name: "Mace", abilityId: "act_mace", targetIds: ["p1", "p3"] },
      }).log[0];
      if (!entry) throw new Error("no entry");
      expect(touchedPlayers(entry)).toEqual(["p2", "p1", "p3"]);
    });
  });
});

describe("manual edits clamp to [0, max]", () => {
  it.each([
    [30, 30],
    [-5, 0],
    [999, 60],
  ])("setHp(%i) → %i", (hp, expected) => {
    expect(setHp(general(), hp).state.hp).toBe(expected);
  });

  it.each([
    [1, 2, { "1": 2, "2": 3 }],
    [2, 99, { "1": 4, "2": 3 }],
    [2, -1, { "1": 4, "2": 0 }],
  ])("setSlots(level %i, %i)", (level, n, expected) => {
    expect(setSlots(general(), level, n).state.slots).toEqual(expected);
  });

  it("setSlots throws for a slot level the monster doesn't have", () => {
    expect(() => setSlots(general(), 5, 1)).toThrow(/level 5/);
  });

  it.each([
    [1, 1],
    [5, 2],
    [-1, 0],
  ])("setPerDay(%i) → %i", (n, expected) => {
    expect(setPerDay(general(), "act_cinder_ward", n).state.perDay).toEqual({ act_cinder_ward: expected });
  });

  it("setPerDay throws for an ability without daily uses", () => {
    expect(() => setPerDay(general(), "act_mace", 1)).toThrow(/act_mace/);
  });

  it("setLegendary clamps each counter it's given and leaves the other alone", () => {
    const t = setLegendary(legendary(), { actions: 9 });
    expect(t.state).toMatchObject({ legendaryActionsLeft: 3, legendaryResistanceLeft: 3 });
    expect(setLegendary(t, { resistance: -1 }).state).toMatchObject({ legendaryActionsLeft: 3, legendaryResistanceLeft: 0 });
    expect(setLegendary(t, { actions: 1, resistance: 2 }).state).toMatchObject({ legendaryActionsLeft: 1, legendaryResistanceLeft: 2 });
  });

  it("setLegendary on a general monster stays at 0", () => {
    expect(setLegendary(general(), { actions: 2, resistance: 2 }).state).toMatchObject({ legendaryActionsLeft: 0, legendaryResistanceLeft: 0 });
  });

  it("edits don't change the tracker they were given", () => {
    const before = general();
    setHp(before, 1);
    setSlots(before, 1, 0);
    expect(before.state).toMatchObject({ hp: 60, slots: { "1": 4, "2": 3 } });
  });
});

describe("manual edits without a range", () => {
  it("setRecharge marks a recharge ability spent or available", () => {
    const spent = setRecharge(general(), "act_ash_burst", "spent");
    expect(spent.state.recharge).toEqual({ act_ash_burst: "spent", act_ember_roar: "available" });
    expect(setRecharge(spent, "act_ash_burst", "available").state.recharge.act_ash_burst).toBe("available");
  });

  it("setRecharge throws for an ability without a recharge", () => {
    expect(() => setRecharge(general(), "act_mace", "spent")).toThrow(/act_mace/);
  });

  it("setConditions replaces the list and drops duplicates", () => {
    const t = setConditions(general(), ["prone", "grappled", "prone"]);
    expect(t.state.conditions).toEqual(["prone", "grappled"]);
    expect(setConditions(t, []).state.conditions).toEqual([]);
  });

  it("setConcentration sets and clears concentration", () => {
    const t = setConcentration(general(), { abilityId: "spl_hold_person", name: "Hold Person" });
    expect(t.state.concentration).toEqual({ abilityId: "spl_hold_person", name: "Hold Person" });
    expect(setConcentration(t, null).state.concentration).toBeNull();
  });

  it("setConcentration throws for an ability the monster doesn't have", () => {
    expect(() => setConcentration(general(), { abilityId: "spl_bless", name: "Bless" })).toThrow(/spl_bless/);
  });
});

describe("setSettings", () => {
  // The warpriest's INT suggests "cunning"; the defaults are cunning, morale 50, auto recharge.
  it.each([
    [{ temperament: "feral" as const }, { temperament: "feral", morale: 50, rechargeMode: "auto" }],
    [{ morale: 20 }, { temperament: "cunning", morale: 20, rechargeMode: "auto" }],
    [{ rechargeMode: "manual" as const }, { temperament: "cunning", morale: 50, rechargeMode: "manual" }],
  ])("sets %o and keeps the other settings", (patch, expected) => {
    expect(general().settings).toEqual({ temperament: "cunning", morale: 50, rechargeMode: "auto" });
    expect(setSettings(general(), patch).settings).toEqual(expected);
  });

  it("sets several settings at once", () => {
    expect(setSettings(general(), { temperament: "genius", morale: 90, rechargeMode: "manual" }).settings).toEqual({
      temperament: "genius",
      morale: 90,
      rechargeMode: "manual",
    });
  });

  it.each([
    [-10, 0],
    [0, 0],
    [100, 100],
    [150, 100],
    [33.4, 33],
    [66.5, 67],
  ])("morale %d is stored as %i", (morale, expected) => {
    expect(setSettings(general(), { morale }).settings.morale).toBe(expected);
  });

  it("the result still passes TrackerSchema", () => {
    const t = setSettings(general(), { temperament: "mindless", morale: 12.7, rechargeMode: "manual" });
    expect(TrackerSchema.safeParse(t).success).toBe(true);
  });

  it("touches nothing but the settings, and doesn't change the tracker it was given", () => {
    const before = general();
    const after = setSettings(before, { morale: 5 });
    expect(before.settings).toEqual({ temperament: "cunning", morale: 50, rechargeMode: "auto" });
    expect(after.state).toBe(before.state);
    expect(after.log).toBe(before.log);
    expect(after.situation).toBe(before.situation);
    expect({ ...after, settings: before.settings }).toEqual(before);
  });
});
