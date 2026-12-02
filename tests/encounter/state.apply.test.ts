import { describe, expect, it } from "vitest";
import { addCondition, apply, canUndo, createTracker, recordDowned, setHp, setLegendary, startTurn, turnTaken, undoLastTurn } from "@/lib/encounter/state";
import { ApplyChoiceSchema, TrackerSchema, TurnLogEntrySchema, type ApplyChoice, type Situation, type Tracker } from "@/lib/encounter/types";
import type { Ability } from "@/lib/monster/types";
import { ability, handReviewed } from "../helpers/reviewed";

const NOW = "2026-10-03T12:00:00.000Z";

const spell = (id: string, name: string, level: number, extra: Partial<Ability> = {}) =>
  ability({ id, name, source: "Spellcasting", uses: { kind: "slot", level }, spellLevel: level, known: true, ...extra });

const MELEE = { kind: "melee", bonus: 5, reach: 5 } as const;

const reviewed = handReviewed(
  "AshenWarpriest",
  [
    ability({ id: "act_mace", name: "Mace", attack: MELEE }),
    ability({ id: "act_multiattack", name: "Multiattack", multiattack: [{ abilityId: "act_mace", count: 3 }] }),
    ability({ id: "act_ash_burst", name: "Ash Burst", uses: { kind: "recharge", min: 5 }, singleTarget: false, save: { ability: "Dexterity", dc: 13 } }),
    ability({ id: "act_cinder_ward", name: "Cinder Ward", uses: { kind: "per-day", max: 2 } }),
    ability({ id: "act_venom_bite", name: "Venom Bite", attack: MELEE, save: { ability: "Constitution", dc: 12 } }),
    ability({ id: "trt_ash_step", name: "Ash Step", source: "SpecialTraits", category: "bonus", singleTarget: false }),
    spell("spl_guiding_bolt", "Guiding Bolt", 1),
    spell("spl_hold_person", "Hold Person", 2, { concentration: true, save: { ability: "Wisdom", dc: 14 } }),
    spell("spl_spirit_guardians", "Spirit Guardians", 3, { concentration: true, singleTarget: false }),
    spell("spl_spiritual_weapon", "Spiritual Weapon", 2, { category: "bonus", attack: { kind: "melee", bonus: 6, reach: 5 } }),
    spell("spl_shield_of_faith", "Shield of Faith", 1, { category: "bonus", concentration: true, singleTarget: false }),
  ],
  { spellcasting: { slots: { "1": 4, "2": 3, "3": 2 }, spells: [] }, hpMax: 60 },
);

const fresh = (): Tracker => createTracker(reviewed, "t1", NOW);
/** Presses Start turn. No recharge is spent where it's used, so the rng is never called. */
const nextRound = (t: Tracker): Tracker => startTurn(t, () => 0).tracker;

const SITUATION: Situation = {
  players: [
    {
      playerId: "p1",
      zone: "engaged",
      apparentHp: "bloodied",
      conditions: [],
      cover: "none",
      hitMonsterLastRound: true,
      clusteredWith: [],
    },
  ],
  allies: { present: false, count: 0 },
  terrain: { difficult: false, chokepoint: false, escapeRoute: true, flyingPossible: false },
  notes: "bridge",
};

/** A choice: the Mace at p1, no bonus action, holding position. Override parts per test. */
const choice = (over: Partial<ApplyChoice> = {}): ApplyChoice => ({
  moveBefore: "hold",
  action: { key: "act_mace", name: "Mace", abilityId: "act_mace", targetIds: ["p1"] },
  bonusAction: null,
  moveAfter: "hold",
  situation: SITUATION,
  recommended: true,
  ...over,
});

const setConcentrationOn = (t: Tracker, abilityId: string, name: string): Tracker => ({
  ...t,
  state: { ...t.state, concentration: { abilityId, name } },
});

const holdPersonAt = (slotLevel: number): ApplyChoice["action"] => ({
  key: "spl_hold_person",
  name: "Hold Person",
  abilityId: "spl_hold_person",
  targetIds: ["p1"],
  slotLevel,
});

describe("apply: spends what the DM actually chose", () => {
  it("spends the slot level the DM chose, not the spell's base level", () => {
    const t = apply(fresh(), choice({ action: holdPersonAt(3), recommended: false }));
    expect(t.state.slots).toEqual({ "1": 4, "2": 3, "3": 1 });
  });

  it("spends the overridden choice, not what was recommended", () => {
    // Recommended: Guiding Bolt at level 1. The DM overrode it to Hold Person at level 2.
    const t = apply(fresh(), choice({ action: holdPersonAt(2), recommended: false }));
    expect(t.state.slots).toEqual({ "1": 4, "2": 2, "3": 2 });
    expect(t.log.at(-1)?.actionId).toBe("spl_hold_person");
    expect(t.log.at(-1)?.recommended).toBe(false);
  });

  it("spends a slot for a leveled bonus-action spell", () => {
    const t = apply(
      fresh(),
      choice({
        bonusAction: { key: "spl_spiritual_weapon", name: "Spiritual Weapon", abilityId: "spl_spiritual_weapon", targetIds: ["p1"], slotLevel: 2 },
      }),
    );
    expect(t.state.slots).toEqual({ "1": 4, "2": 2, "3": 2 });
    expect(t.log.at(-1)?.bonusSlotLevel).toBe(2);
    expect(t.log.at(-1)?.slotLevel).toBeUndefined();
  });

  it("spends one daily use", () => {
    const t = apply(fresh(), choice({ action: { key: "act_cinder_ward", name: "Cinder Ward", abilityId: "act_cinder_ward", targetIds: [] } }));
    expect(t.state.perDay).toEqual({ act_cinder_ward: 1 });
  });

  it("marks a recharge ability spent", () => {
    const t = apply(
      fresh(),
      choice({ action: { key: "act_ash_burst", name: "Ash Burst", abilityId: "act_ash_burst", targetIds: ["p1"], clusterId: "c0" } }),
    );
    expect(t.state.recharge).toEqual({ act_ash_burst: "spent" });
    expect(t.log.at(-1)?.clusterId).toBe("c0");
  });

  it("spends nothing for an at-will attack or a basic action", () => {
    const before = fresh();
    const mace = apply(before, choice());
    const dash = apply(before, choice({ action: { key: "dash", name: "Dash", abilityId: null, targetIds: [] } }));
    for (const t of [mace, dash]) {
      expect(t.state.slots).toEqual(before.state.slots);
      expect(t.state.perDay).toEqual(before.state.perDay);
      expect(t.state.recharge).toEqual(before.state.recharge);
    }
  });
});

describe("apply: concentration", () => {
  it("sets concentration when a concentration spell is cast", () => {
    const t = apply(fresh(), choice({ action: holdPersonAt(2) }));
    expect(t.state.concentration).toEqual({ abilityId: "spl_hold_person", name: "Hold Person" });
  });

  it("replaces existing concentration with the new spell", () => {
    const first = apply(fresh(), choice({ action: holdPersonAt(2) }));
    const second = apply(
      nextRound(first),
      choice({ action: { key: "spl_spirit_guardians", name: "Spirit Guardians", abilityId: "spl_spirit_guardians", targetIds: [], slotLevel: 3 } }),
    );
    expect(second.state.concentration).toEqual({ abilityId: "spl_spirit_guardians", name: "Spirit Guardians" });
  });

  it("sets concentration from a bonus-action spell", () => {
    const t = apply(
      fresh(),
      choice({ bonusAction: { key: "spl_shield_of_faith", name: "Shield of Faith", abilityId: "spl_shield_of_faith", targetIds: [], slotLevel: 1 } }),
    );
    expect(t.state.concentration).toEqual({ abilityId: "spl_shield_of_faith", name: "Shield of Faith" });
  });

  it("keeps existing concentration when the spell cast doesn't need it", () => {
    const first = apply(fresh(), choice({ action: holdPersonAt(2) }));
    const second = apply(
      nextRound(first),
      choice({ action: { key: "spl_guiding_bolt", name: "Guiding Bolt", abilityId: "spl_guiding_bolt", targetIds: ["p1"], slotLevel: 1 } }),
    );
    expect(second.state.concentration).toEqual({ abilityId: "spl_hold_person", name: "Hold Person" });
  });
});

describe("apply: turn log and situation", () => {
  it("pushes a log entry for this round with recommended true", () => {
    const start = fresh();
    start.state.round = 3;
    const t = apply(
      start,
      choice({
        moveBefore: "closeIn",
        moveAfter: "retreat",
        bonusAction: { key: "trt_ash_step", name: "Ash Step (Disengage)", abilityId: "trt_ash_step", targetIds: [] },
      }),
    );
    expect(t.log).toHaveLength(1);
    const entry = t.log[0];
    expect(TurnLogEntrySchema.safeParse(entry).success).toBe(true);
    expect(entry).toEqual({
      round: 3,
      moveBefore: "closeIn",
      actionId: "act_mace",
      actionName: "Mace",
      targetIds: ["p1"],
      bonusActionId: "trt_ash_step",
      bonusActionName: "Ash Step (Disengage)",
      bonusTargetIds: [],
      moveAfter: "retreat",
      recommended: true,
      rolls: [{ name: "Mace", targetId: "p1", kind: "attack" }],
      downed: [],
      conditions: {},
      carried: {},
      downedFrom: {},
    });
    expect(t.state.round).toBe(3);
  });

  it("logs a split Multiattack's target per attack, in attack order (null = left without a target)", () => {
    const attackTargets = [
      { abilityId: "act_mace", name: "Mace", targetId: "p1" },
      { abilityId: "act_mace", name: "Mace", targetId: "p2" },
      { abilityId: "act_mace", name: "Mace", targetId: null },
    ];
    const t = apply(
      fresh(),
      choice({ action: { key: "act_multiattack", name: "Multiattack", abilityId: "act_multiattack", targetIds: ["p1", "p2"], attackTargets }, recommended: false }),
    );
    const entry = t.log[0];
    expect(TurnLogEntrySchema.safeParse(entry).success).toBe(true);
    expect(entry).toMatchObject({ actionId: "act_multiattack", targetIds: ["p1", "p2"], attackTargets });
    expect(ApplyChoiceSchema.safeParse(choice({ action: { key: "act_multiattack", name: "Multiattack", abilityId: "act_multiattack", targetIds: ["p1"], attackTargets } })).success).toBe(true);
  });

  it("logs no action and no bonus action as null ids", () => {
    const t = apply(fresh(), choice({ action: null, bonusAction: null, recommended: false }));
    expect(t.log[0]).toMatchObject({ actionId: null, bonusActionId: null, targetIds: [], bonusTargetIds: [], recommended: false });
  });

  it("appends to the existing log", () => {
    const t = apply(nextRound(apply(fresh(), choice())), choice({ recommended: false }));
    expect(t.log.map((e) => e.recommended)).toEqual([true, false]);
  });

  it("keeps the situation for the next turn", () => {
    const t = apply(fresh(), choice());
    expect(t.situation).toEqual(SITUATION);
  });

  it("does not mutate the input tracker", () => {
    const start = fresh();
    const snapshot = structuredClone(start);
    apply(start, choice({ action: holdPersonAt(3) }));
    expect(start).toEqual(snapshot);
  });
});

describe("apply: one roll line per roll the turn made", () => {
  const rollsOf = (over: Partial<ApplyChoice>) => apply(fresh(), choice(over)).log[0]?.rolls;

  it("a Multiattack gets one attack roll per attack with a target, in attack order", () => {
    const attackTargets = [
      { abilityId: "act_mace", name: "Mace", targetId: "p1" },
      { abilityId: "act_mace", name: "Mace", targetId: "p1" },
      { abilityId: "act_mace", name: "Mace", targetId: null },
      { abilityId: "act_venom_bite", name: "Bite", targetId: "p2" },
    ];
    const action = { key: "act_multiattack", name: "Multiattack", abilityId: "act_multiattack", targetIds: ["p1", "p2"], attackTargets };
    expect(rollsOf({ action })).toEqual([
      { name: "Mace", targetId: "p1", kind: "attack" },
      { name: "Mace", targetId: "p1", kind: "attack" },
      { name: "Bite", targetId: "p2", kind: "attack" },
    ]);
  });

  it("an area save gets one save line per player caught", () => {
    const action = { key: "act_ash_burst", name: "Ash Burst", abilityId: "act_ash_burst", targetIds: ["p1", "p2", "p3"], clusterId: "c1" };
    expect(rollsOf({ action })).toEqual([
      { name: "Ash Burst", targetId: "p1", kind: "save" },
      { name: "Ash Burst", targetId: "p2", kind: "save" },
      { name: "Ash Burst", targetId: "p3", kind: "save" },
    ]);
  });

  it("an attack with a rider save is an attack roll", () => {
    const action = { key: "act_venom_bite", name: "Venom Bite", abilityId: "act_venom_bite", targetIds: ["p1"] };
    expect(rollsOf({ action })).toEqual([{ name: "Venom Bite", targetId: "p1", kind: "attack" }]);
  });

  it("the bonus action's rolls follow the action's", () => {
    const bonusAction = { key: "spl_spiritual_weapon", name: "Spiritual Weapon", abilityId: "spl_spiritual_weapon", targetIds: ["p2"], slotLevel: 2 };
    expect(rollsOf({ action: holdPersonAt(2), bonusAction })).toEqual([
      { name: "Hold Person", targetId: "p1", kind: "save" },
      { name: "Spiritual Weapon", targetId: "p2", kind: "attack" },
    ]);
  });

  it("an ability with no attack roll or save, a basic action and no action make no rolls", () => {
    expect(rollsOf({ action: { key: "act_cinder_ward", name: "Cinder Ward", abilityId: "act_cinder_ward", targetIds: ["p1"] } })).toEqual([]);
    expect(rollsOf({ action: { key: "dash", name: "Dash", abilityId: null, targetIds: [] } })).toEqual([]);
    expect(rollsOf({ action: null })).toEqual([]);
  });

  it("starts with no players downed and no conditions", () => {
    expect(apply(fresh(), choice()).log[0]).toMatchObject({ downed: [], conditions: {} });
  });

  it("throws on a Multiattack attack the monster doesn't have", () => {
    const attackTargets = [{ abilityId: "act_nope", name: "Nope", targetId: "p1" }];
    const action = { key: "act_multiattack", name: "Multiattack", abilityId: "act_multiattack", targetIds: ["p1"], attackTargets };
    expect(() => apply(fresh(), choice({ action }))).toThrow(/act_nope/);
  });
});

describe("apply: bounds", () => {
  it("never takes slots or daily uses below 0", () => {
    const start = fresh();
    start.state.slots["3"] = 0;
    start.state.perDay.act_cinder_ward = 0;
    const slot = apply(start, choice({ action: holdPersonAt(3) }));
    const daily = apply(start, choice({ action: { key: "act_cinder_ward", name: "Cinder Ward", abilityId: "act_cinder_ward", targetIds: [] } }));
    expect(slot.state.slots["3"]).toBe(0);
    expect(daily.state.perDay.act_cinder_ward).toBe(0);
  });

  it("leaves HP alone, so it never goes below 0", () => {
    const start = fresh();
    start.state.hp = 0;
    const t = apply(start, choice({ action: holdPersonAt(2) }));
    expect(t.state.hp).toBe(0);
    expect(TrackerSchema.safeParse(t).success).toBe(true);
  });
});

describe("apply: rejects choices that don't match the monster", () => {
  it("throws on an ability the monster doesn't have", () => {
    expect(() => apply(fresh(), choice({ action: { key: "x", name: "X", abilityId: "act_missing", targetIds: [] } }))).toThrow(/act_missing/);
  });

  it("throws when a slot spell has no slot level", () => {
    expect(() =>
      apply(fresh(), choice({ action: { key: "spl_hold_person", name: "Hold Person", abilityId: "spl_hold_person", targetIds: [] } })),
    ).toThrow(/slot level/i);
  });

  it("throws when the slot level is below the spell's level", () => {
    expect(() => apply(fresh(), choice({ action: holdPersonAt(1) }))).toThrow(/slot level/i);
  });

  it("throws when a slot level is given for an ability that doesn't use slots", () => {
    expect(() =>
      apply(fresh(), choice({ action: { key: "act_mace", name: "Mace", abilityId: "act_mace", targetIds: [], slotLevel: 2 } })),
    ).toThrow(/slot level/i);
  });
});

describe("one turn per round", () => {
  it("turnTaken is false until this round has a log entry, and false again after Start turn", () => {
    const applied = apply(fresh(), choice());
    expect(turnTaken(fresh())).toBe(false);
    expect(turnTaken(applied)).toBe(true);
    expect(turnTaken(nextRound(applied))).toBe(false);
  });

  it("apply throws when this round's turn is already applied", () => {
    const applied = apply(fresh(), choice());
    expect(() => apply(applied, choice())).toThrow(/round 1/i);
  });

  it("apply works again after Start turn", () => {
    const t = apply(nextRound(apply(fresh(), choice())), choice());
    expect(t.log.map((e) => e.round)).toEqual([1, 2]);
  });
});

describe("undoLastTurn", () => {
  const ashBurst: ApplyChoice["action"] = { key: "act_ash_burst", name: "Ash Burst", abilityId: "act_ash_burst", targetIds: [] };
  const cinderWard: ApplyChoice["action"] = { key: "act_cinder_ward", name: "Cinder Ward", abilityId: "act_cinder_ward", targetIds: [] };
  const shieldOfFaith: ApplyChoice["bonusAction"] = {
    key: "spl_shield_of_faith",
    name: "Shield of Faith",
    abilityId: "spl_shield_of_faith",
    targetIds: [],
    slotLevel: 1,
  };

  it("canUndo is false before any Apply and after Start turn, true right after Apply", () => {
    const applied = apply(fresh(), choice());
    expect(canUndo(fresh())).toBe(false);
    expect(canUndo(applied)).toBe(true);
    expect(canUndo(nextRound(applied))).toBe(false);
  });

  it("puts back the slot, daily use, recharge and concentration the turn spent, and drops its log entry", () => {
    // The situation is the DM's latest either way, so only the state, log and undo point are compared.
    const restored = (t: Tracker) => ({ state: t.state, log: t.log, beforeApply: t.beforeApply });
    const start = setConcentrationOn(fresh(), "spl_hold_person", "Hold Person");
    const spentSlot = apply(start, choice({ action: holdPersonAt(3), bonusAction: shieldOfFaith }));
    expect(restored(undoLastTurn(spentSlot))).toEqual(restored(start));

    const spentRecharge = apply(fresh(), choice({ action: ashBurst }));
    expect(restored(undoLastTurn(spentRecharge))).toEqual(restored(fresh()));

    const spentDaily = apply(fresh(), choice({ action: cinderWard }));
    expect(restored(undoLastTurn(spentDaily))).toEqual(restored(fresh()));
  });

  it("keeps earlier rounds' log entries", () => {
    const twoRounds = apply(nextRound(apply(fresh(), choice())), choice({ recommended: false }));
    expect(undoLastTurn(twoRounds).log.map((e) => e.round)).toEqual([1]);
  });

  it("leaves HP, legendary counters and the situation as they are now", () => {
    const applied = apply(fresh(), choice({ action: holdPersonAt(2) }));
    const edited = setLegendary(setHp(applied, 12), { actions: 0 });
    const undone = undoLastTurn(edited);
    expect(undone.state.hp).toBe(12);
    expect(undone.state.legendaryActionsLeft).toBe(edited.state.legendaryActionsLeft);
    expect(undone.situation).toEqual(SITUATION);
    expect(undone.state.slots["2"]).toBe(3);
  });

  it("takes back the conditions and Downed the entry put on the Players card", () => {
    const situation: Situation = { ...SITUATION, players: SITUATION.players.map((p) => ({ ...p, conditions: ["prone"] })) };
    const applied = apply(fresh(), choice({ situation }));
    const recorded = recordDowned(addCondition(addCondition(applied, 0, "p1", "prone"), 0, "p1", "stunned"), 0, "p1", true);
    expect(recorded.situation.players[0]).toMatchObject({ conditions: ["prone", "stunned"], apparentHp: "down" });
    expect(undoLastTurn(recorded).situation).toEqual(situation);
  });

  it("lets the turn be applied again", () => {
    const again = apply(undoLastTurn(apply(fresh(), choice())), choice({ recommended: false }));
    expect(again.log).toHaveLength(1);
    expect(again.log[0]?.recommended).toBe(false);
  });

  it("throws when there's nothing to undo", () => {
    expect(() => undoLastTurn(fresh())).toThrow(/nothing to undo/i);
    expect(() => undoLastTurn(nextRound(apply(fresh(), choice())))).toThrow(/nothing to undo/i);
  });

  it("a tracker with an undo point still passes TrackerSchema, keeping the undo point", () => {
    const applied = apply(fresh(), choice({ action: holdPersonAt(2) }));
    const parsed = TrackerSchema.parse(JSON.parse(JSON.stringify(applied)));
    expect(undoLastTurn(parsed).state.slots["2"]).toBe(3);
  });
});

describe("ApplyChoiceSchema", () => {
  it("accepts a valid choice and rejects a bad movement", () => {
    expect(ApplyChoiceSchema.safeParse(choice({ action: holdPersonAt(3) })).success).toBe(true);
    expect(ApplyChoiceSchema.safeParse({ ...choice(), moveBefore: "teleport" }).success).toBe(false);
  });
});
