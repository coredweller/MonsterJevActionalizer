/** Encounter types (data-model.md "Encounter"), as zod schemas with inferred types. */
import { z } from "zod";
import { ReviewedMonsterSchema } from "../monster/types";

export const CONDITIONS = [
  "blinded",
  "charmed",
  "deafened",
  "exhaustion",
  "frightened",
  "grappled",
  "incapacitated",
  "invisible",
  "paralyzed",
  "petrified",
  "poisoned",
  "prone",
  "restrained",
  "stunned",
  "unconscious",
] as const;
export const ConditionSchema = z.enum(CONDITIONS);
export type Condition = z.infer<typeof ConditionSchema>;

export const ConcentrationSchema = z.object({ abilityId: z.string(), name: z.string() });

export const EncounterStateSchema = z.object({
  hp: z.number().int().min(0),
  hpMax: z.number().int().min(1),
  /** Slot level ("1".."9") → remaining. */
  slots: z.record(z.string(), z.number().int().min(0)),
  /** Ability id → remaining daily uses. */
  perDay: z.record(z.string(), z.number().int().min(0)),
  recharge: z.record(z.string(), z.enum(["available", "spent"])),
  legendaryActionsLeft: z.number().int().min(0),
  legendaryResistanceLeft: z.number().int().min(0),
  conditions: z.array(ConditionSchema),
  concentration: ConcentrationSchema.nullable(),
  round: z.number().int().min(1),
});
export type EncounterState = z.infer<typeof EncounterStateSchema>;

export const TemperamentSchema = z.enum(["mindless", "feral", "cunning", "genius"]);
export type Temperament = z.infer<typeof TemperamentSchema>;

export const SettingsSchema = z.object({
  temperament: TemperamentSchema,
  morale: z.number().int().min(0).max(100),
  rechargeMode: z.enum(["auto", "manual"]),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const PlayerSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  role: z.enum(["melee", "ranged", "caster", "healer"]),
  class: z.string(),
  ac: z.number().int().min(0).optional(),
});
export type Player = z.infer<typeof PlayerSchema>;

/** A named copy of a party, saved so a new monster can start with it. Never linked to a tracker. */
export const PlayerGroupSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  players: z.array(PlayerSchema).min(1),
});
export type PlayerGroup = z.infer<typeof PlayerGroupSchema>;

export const ZoneSchema = z.enum(["engaged", "near", "far", "veryFar"]);
export type Zone = z.infer<typeof ZoneSchema>;

/** Default distance per zone, used only when no exact distance is given. */
export const ZONE_DEFAULT_FT: Record<Zone, number> = { engaged: 5, near: 30, far: 60, veryFar: 61 };

export const ApparentHpSchema = z.enum(["healthy", "bloodied", "nearDown", "down"]);
export type ApparentHp = z.infer<typeof ApparentHpSchema>;

export const PlayerTurnSchema = z.object({
  playerId: z.string(),
  zone: ZoneSchema,
  distanceFt: z.number().int().min(0).optional(),
  apparentHp: ApparentHpSchema,
  conditions: z.array(z.string()),
  cover: z.enum(["none", "half", "threeQuarters", "total"]),
  hitMonsterLastRound: z.boolean(),
  clusteredWith: z.array(z.string()),
});
export type PlayerTurn = z.infer<typeof PlayerTurnSchema>;

export const SituationSchema = z.object({
  players: z.array(PlayerTurnSchema),
  allies: z.object({ present: z.boolean(), count: z.number().int().min(0) }),
  terrain: z.object({
    difficult: z.boolean(),
    chokepoint: z.boolean(),
    escapeRoute: z.boolean(),
    flyingPossible: z.boolean(),
  }),
  notes: z.string(),
});
export type Situation = z.infer<typeof SituationSchema>;

export const MovementSchema = z.enum(["hold", "closeIn", "reachOther", "retreat", "takeCover", "flyUp"]);
export type Movement = z.infer<typeof MovementSchema>;

export const SlotLevelSchema = z.number().int().min(1).max(9);

/** One attack of a Multiattack and the player it targeted; `targetId` null = left without a target. */
export const AttackTargetSchema = z.object({
  abilityId: z.string(),
  name: z.string(),
  targetId: z.string().nullable(),
});
export type AttackTarget = z.infer<typeof AttackTargetSchema>;

/** An attack roll (Hit / Miss) or a saving throw the target makes (Failed / Saved). */
export const RollKindSchema = z.enum(["attack", "save"]);
export type RollKind = z.infer<typeof RollKindSchema>;

/** One roll a turn made against one player: a Multiattack attack, or one target of an action or bonus action. */
export const TurnRollSchema = z.object({
  name: z.string(),
  targetId: z.string(),
  kind: RollKindSchema,
  /** true = Hit or Failed save, false = Miss or Saved; absent until the DM records it. */
  landed: z.boolean().optional(),
});
export type TurnRoll = z.infer<typeof TurnRollSchema>;


export const TurnLogEntrySchema = z.object({
  round: z.number().int().min(1),
  moveBefore: MovementSchema,
  /** Option key of the action taken, or null when the monster took none. */
  actionId: z.string().nullable(),
  actionName: z.string(),
  targetIds: z.array(z.string()),
  /** A Multiattack's target per attack, in attack order. */
  attackTargets: z.array(AttackTargetSchema).optional(),
  clusterId: z.string().optional(),
  /** Slot spent by the action. */
  slotLevel: SlotLevelSchema.optional(),
  /** Option key of the bonus action, or null for none. */
  bonusActionId: z.string().nullable(),
  bonusActionName: z.string(),
  bonusTargetIds: z.array(z.string()).default([]),
  /** Slot spent by the bonus action (a leveled bonus-action spell). */
  bonusSlotLevel: SlotLevelSchema.optional(),
  moveAfter: MovementSchema,
  /** The action's rolls, then the bonus action's. Older saves have none. */
  rolls: z.array(TurnRollSchema).default([]),
  /** Players the turn touched (`touchedPlayers`) that went down. */
  downed: z.array(z.string()).default([]),
  /** Conditions the turn gave each touched player, by player id, in the order picked (at most `MAX_TURN_CONDITIONS`). */
  conditions: z.record(z.string(), z.array(ConditionSchema)).default({}),
  /** Of `conditions`, the ones this entry put on the player's row (they didn't already have them); only these come back off. */
  carried: z.record(z.string(), z.array(ConditionSchema)).default({}),
  /** Each player Downed set to "down", by id, with the apparent HP it replaced, so Downed off can put it back. */
  downedFrom: z.record(z.string(), ApparentHpSchema).default({}),
  note: z.string().optional(),
  recommended: z.boolean(),
});
export type TurnLogEntry = z.infer<typeof TurnLogEntrySchema>;

/** One action or bonus action the DM chose on the recommendation card. */
export const ChosenOptionSchema = z.object({
  /** Option key from the legal options; logged as `actionId` / `bonusActionId`. */
  key: z.string().min(1),
  name: z.string(),
  /** The ability behind the option, or null for a basic action (Dash, Dodge, Disengage, Hide, Help). */
  abilityId: z.string().nullable(),
  targetIds: z.array(z.string()),
  /** The slot actually spent. Required for a slot spell, at or above its level; absent otherwise. */
  slotLevel: SlotLevelSchema.optional(),
});
export type ChosenOption = z.infer<typeof ChosenOptionSchema>;

export const ChosenActionSchema = ChosenOptionSchema.extend({
  clusterId: z.string().optional(),
  /** A Multiattack's target per attack, in attack order. `targetIds` is then the distinct players hit. */
  attackTargets: z.array(AttackTargetSchema).optional(),
});
export type ChosenAction = z.infer<typeof ChosenActionSchema>;

/** What the DM actually chose for the turn: the input to `apply` (data-model.md reducers). */
export const ApplyChoiceSchema = z.object({
  moveBefore: MovementSchema,
  /** null when the monster takes no action (e.g. incapacitated). */
  action: ChosenActionSchema.nullable(),
  /** null for no bonus action. */
  bonusAction: ChosenOptionSchema.nullable(),
  moveAfter: MovementSchema,
  /** The situation carried forward to the next turn: the DM's latest, which may differ from the one the turn was decided on (G08). */
  situation: SituationSchema,
  /** True when the DM applied the recommendation unchanged. */
  recommended: z.boolean(),
});
export type ApplyChoice = z.infer<typeof ApplyChoiceSchema>;

/** What `apply` changes in the encounter state, as it was just before, so Undo can put it back. */
export const BeforeApplySchema = EncounterStateSchema.pick({ slots: true, perDay: true, recharge: true, concentration: true });
export type BeforeApply = z.infer<typeof BeforeApplySchema>;

export const TrackerSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  reviewed: ReviewedMonsterSchema,
  state: EncounterStateSchema,
  roster: z.array(PlayerSchema),
  situation: SituationSchema,
  log: z.array(TurnLogEntrySchema),
  settings: SettingsSchema,
  createdAt: z.string(),
  /** Set by `apply`, cleared by `startTurn` and `undoLastTurn`: present only while the newest turn can be undone. */
  beforeApply: BeforeApplySchema.optional(),
});
export type Tracker = z.infer<typeof TrackerSchema>;
