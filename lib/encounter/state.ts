/**
 * Encounter reducers. All pure: ids, timestamps and randomness are parameters.
 */
import type { Ability, ReviewedMonster } from "../monster/types";
import {
  type ApparentHp,
  type ApplyChoice,
  type ChosenAction,
  type ChosenOption,
  type Condition,
  type EncounterState,
  type Player,
  type PlayerTurn,
  type RollKind,
  type Settings,
  type Situation,
  type Temperament,
  type Tracker,
  type TurnLogEntry,
  type TurnRoll,
  ZONE_DEFAULT_FT,
  type Zone,
} from "./types";

export function suggestTemperament(int: number): Temperament {
  if (int <= 3) return "mindless";
  if (int <= 7) return "feral";
  if (int <= 13) return "cunning";
  return "genius";
}

export const DEFAULT_MORALE = 50;

/** Flying is assumed possible; the DM presses "No flying" for a low ceiling and the like (F29). */
export function blankSituation(): Situation {
  return {
    players: [],
    allies: { present: false, count: 0 },
    terrain: { difficult: false, chokepoint: false, escapeRoute: false, flyingPossible: true },
    notes: "",
  };
}

/** The row a newly added player starts with: near, healthy, in the open, not clustered. */
export function defaultPlayerTurn(playerId: string): PlayerTurn {
  return { playerId, zone: "near", apparentHp: "healthy", conditions: [], cover: "none", hitMonsterLastRound: false, clusteredWith: [] };
}

/** The zone a distance falls in. Zones split by their defaults: ≤ 5 ft. engaged, ≤ 30 near, ≤ 60 far, beyond that very far. */
export function zoneForDistance(ft: number): Zone {
  return ft <= ZONE_DEFAULT_FT.engaged ? "engaged" : ft <= ZONE_DEFAULT_FT.near ? "near" : ft <= ZONE_DEFAULT_FT.far ? "far" : "veryFar";
}

/** Sets a player's exact feet and moves their zone to the one the feet fall in. `undefined` clears the feet and keeps the zone. */
export function setDistance(turn: PlayerTurn, distanceFt: number | undefined): PlayerTurn {
  const { distanceFt: _previous, ...rest } = turn;
  return distanceFt === undefined ? rest : { ...rest, zone: zoneForDistance(distanceFt), distanceFt };
}

/** Sets a player's zone. Exact feet that fall in another zone are dropped, so the zone and the feet never disagree. */
export function setZone(turn: PlayerTurn, zone: Zone): PlayerTurn {
  const { distanceFt, ...rest } = turn;
  return distanceFt !== undefined && zoneForDistance(distanceFt) === zone ? { ...rest, zone, distanceFt } : { ...rest, zone };
}

/** Each player's cluster links with self links, unknown ids and duplicates dropped, then mirrored so every link goes both ways. */
function symmetricLinks(players: readonly PlayerTurn[]): Map<string, Set<string>> {
  const linked = new Map(players.map((p) => [p.playerId, new Set<string>()]));
  for (const p of players) {
    for (const other of p.clusteredWith) {
      if (other === p.playerId || !linked.has(other)) continue;
      linked.get(p.playerId)?.add(other);
      linked.get(other)?.add(p.playerId);
    }
  }
  return linked;
}

/** Writes the links back in situation order, so the lists are stable whichever way a link was added. */
function withLinks(players: readonly PlayerTurn[], linked: Map<string, Set<string>>): PlayerTurn[] {
  return players.map((p) => ({ ...p, clusteredWith: players.filter((o) => linked.get(p.playerId)?.has(o.playerId)).map((o) => o.playerId) }));
}

/**
 * The situation with one row per roster player, in roster order: carried-over rows are kept,
 * new players get `defaultPlayerTurn`, removed players' rows are dropped. "Clustered with" means
 * standing together, so it is kept symmetric and only names players on the roster.
 */
export function syncSituation(situation: Situation, roster: readonly Player[]): Situation {
  const byId = new Map(situation.players.map((p) => [p.playerId, p]));
  const players = roster.map((r) => byId.get(r.id) ?? defaultPlayerTurn(r.id));
  return { ...situation, players: withLinks(players, symmetricLinks(players)) };
}

/**
 * Replaces one player's row. Its `clusteredWith` is authoritative for that player's links: each
 * listed player gains the link back and each unlisted one loses it. Links between other players
 * are untouched. Throws for a player not in the situation (sync with the roster first).
 */
export function updatePlayerTurn(situation: Situation, turn: PlayerTurn): Situation {
  const id = turn.playerId;
  if (!situation.players.some((p) => p.playerId === id)) throw new Error(`updatePlayerTurn: player "${id}" is not in the situation`);
  const players = situation.players.map((p) => (p.playerId === id ? turn : p));
  const linked = symmetricLinks(players.map((p) => (p.playerId === id ? p : { ...p, clusteredWith: p.clusteredWith.filter((o) => o !== id) })));
  return { ...situation, players: withLinks(players, linked) };
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((x) => right.has(x));
}

function samePlayerTurn(a: PlayerTurn, b: PlayerTurn): boolean {
  return (
    a.zone === b.zone &&
    a.distanceFt === b.distanceFt &&
    a.apparentHp === b.apparentHp &&
    a.cover === b.cover &&
    a.hitMonsterLastRound === b.hitMonsterLastRound &&
    sameSet(a.conditions, b.conditions) &&
    sameSet(a.clusteredWith, b.clusteredWith)
  );
}

/**
 * Whether two situations say the same thing: players matched by id, and conditions and cluster
 * links compared as sets, since their order carries no meaning. Tells the recommendation card the
 * DM edited the situation after pressing Recommend (G08).
 */
export function sameSituation(a: Situation, b: Situation): boolean {
  const { allies, terrain } = a;
  return (
    a.notes === b.notes &&
    allies.present === b.allies.present &&
    allies.count === b.allies.count &&
    terrain.difficult === b.terrain.difficult &&
    terrain.chokepoint === b.terrain.chokepoint &&
    terrain.escapeRoute === b.terrain.escapeRoute &&
    terrain.flyingPossible === b.terrain.flyingPossible &&
    a.players.length === b.players.length &&
    a.players.every((p) => {
      const other = b.players.find((o) => o.playerId === p.playerId);
      return other !== undefined && samePlayerTurn(p, other);
    })
  );
}

export function legendaryActionMax(reviewed: ReviewedMonster): number {
  const { monster } = reviewed;
  return monster.kind === "legendary" ? Number(monster.body.LegendaryActions["Legendary Action Uses"]) : 0;
}

const LEGENDARY_RESISTANCE = /Legendary Resistance\s*\((\d+)\s*\/\s*Day/i;

/**
 * Legendary Resistance uses from a "Legendary Resistance (N/Day)" trait name. 2024's
 * "(3/Day, or 4/Day in Lair)" gives the base 3. No trait → 0: it is never invented.
 */
export function legendaryResistanceMax(reviewed: ReviewedMonster): number {
  const body = reviewed.monster.body;
  const names = [
    ...Object.keys(body.SpecialTraits),
    ...(reviewed.monster.kind === "legendary" ? Object.keys(reviewed.monster.body.LegendaryTraits) : []),
  ];
  for (const name of names) {
    const m = LEGENDARY_RESISTANCE.exec(name);
    if (m) return Number(m[1]);
  }
  return 0;
}

/** Daily uses per ability. Legendary Resistance is tracked on its own counter, not here. */
export function perDayMax(reviewed: ReviewedMonster): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of reviewed.abilities) if (a.uses.kind === "per-day" && !/^Legendary Resistance\b/i.test(a.name)) out[a.id] = a.uses.max;
  return out;
}

export function slotMax(reviewed: ReviewedMonster): Record<string, number> {
  return { ...(reviewed.spellcasting?.slots ?? {}) };
}

/** Encounter state with every resource at its maximum, round 1. */
export function freshState(reviewed: ReviewedMonster): EncounterState {
  const recharge: EncounterState["recharge"] = {};
  for (const a of reviewed.abilities) if (a.uses.kind === "recharge") recharge[a.id] = "available";
  return {
    hp: reviewed.hpMax,
    hpMax: reviewed.hpMax,
    slots: slotMax(reviewed),
    perDay: perDayMax(reviewed),
    recharge,
    legendaryActionsLeft: legendaryActionMax(reviewed),
    legendaryResistanceLeft: legendaryResistanceMax(reviewed),
    conditions: [],
    concentration: null,
    round: 1,
  };
}

export function defaultSettings(reviewed: ReviewedMonster): Settings {
  return { temperament: suggestTemperament(reviewed.intScore), morale: DEFAULT_MORALE, rechargeMode: "auto" };
}

/** A new tracker at round 1 with full resources. `roster` is its starting party, copied with ids kept, each with a default situation row. */
export function createTracker(reviewed: ReviewedMonster, id: string, now: string, roster: readonly Player[] = []): Tracker {
  return {
    id,
    name: reviewed.monster.body.CharacterName,
    reviewed,
    state: freshState(reviewed),
    roster: [...roster],
    situation: syncSituation(blankSituation(), roster),
    log: [],
    settings: defaultSettings(reviewed),
    createdAt: now,
  };
}

/** "<base> n" for the lowest n ≥ 2 not taken, where base drops a trailing number ("Goblin 2" → "Goblin"). Case-sensitive. */
function copyName(name: string, existingNames: readonly string[]): string {
  const base = name.replace(/\s+\d+$/, "");
  const taken = new Set(existingNames);
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/**
 * A fresh tracker for the same monster, roster and settings: full resources, round 1, an empty log
 * and a default situation row per roster player. Named "<base> n" so it doesn't clash with `existingNames`.
 */
export function duplicate(tracker: Tracker, existingNames: readonly string[], id: string, now: string): Tracker {
  const { roster } = tracker;
  return {
    ...createTracker(tracker.reviewed, id, now),
    name: copyName(tracker.name, existingNames),
    roster,
    situation: syncSituation(blankSituation(), roster),
    settings: tracker.settings,
  };
}

/**
 * State after using one chosen action or bonus action: spends its slot (at the level the DM
 * chose), daily use or recharge, never below 0, and sets concentration for a concentration spell
 * (replacing any current one). Throws when the choice doesn't fit the monster, since spending
 * the wrong resource silently would corrupt the tracker.
 */
function spend(state: EncounterState, reviewed: ReviewedMonster, chosen: ChosenOption | null): EncounterState {
  if (chosen === null) return state;
  if (chosen.abilityId === null) {
    if (chosen.slotLevel !== undefined) throw new Error(`apply: slot level given for basic action "${chosen.name}"`);
    return state;
  }
  const ability = abilityOf(reviewed, chosen.abilityId);
  const { uses } = ability;
  if (uses.kind !== "slot" && chosen.slotLevel !== undefined) {
    throw new Error(`apply: slot level given for "${ability.name}", which doesn't use spell slots`);
  }

  const next: EncounterState = { ...state };
  switch (uses.kind) {
    case "at-will":
      break;
    case "per-day": {
      const left = state.perDay[ability.id];
      if (left === undefined) throw new Error(`apply: no daily-use counter for "${ability.name}"`);
      next.perDay = { ...state.perDay, [ability.id]: Math.max(0, left - 1) };
      break;
    }
    case "recharge":
      next.recharge = { ...state.recharge, [ability.id]: "spent" };
      break;
    case "slot": {
      const level = chosen.slotLevel;
      if (level === undefined || level < uses.level) {
        throw new Error(`apply: "${ability.name}" needs a slot level of ${uses.level} or higher`);
      }
      const left = state.slots[String(level)];
      if (left === undefined) throw new Error(`apply: the monster has no level ${level} spell slots`);
      next.slots = { ...state.slots, [String(level)]: Math.max(0, left - 1) };
      break;
    }
    default: {
      const unreachable: never = uses;
      return unreachable;
    }
  }
  if (ability.concentration) next.concentration = { abilityId: ability.id, name: ability.name };
  return next;
}

/** Whether the monster's turn this round is already applied: the newest log entry is for the current round. */
export function turnTaken(tracker: Tracker): boolean {
  return tracker.log.at(-1)?.round === tracker.state.round;
}

/** The tracker without its undo point. */
function withoutUndo(tracker: Tracker): Tracker {
  const { beforeApply: _dropped, ...rest } = tracker;
  return rest;
}

/** An attack roll when the ability has one (a rider save is part of the hit), else its save, else no roll. */
function rollKind(ability: Ability): RollKind | undefined {
  if (ability.attack) return "attack";
  if (ability.save) return "save";
  return undefined;
}

function abilityOf(reviewed: ReviewedMonster, abilityId: string): Ability {
  const ability = reviewed.abilities.find((a) => a.id === abilityId);
  if (!ability) throw new Error(`apply: the monster has no ability "${abilityId}"`);
  return ability;
}

/**
 * The rolls one chosen action or bonus action makes: one per Multiattack attack that has a target,
 * else one per target. An ability with no attack roll or save, or a basic action, makes none.
 */
function rollsFor(reviewed: ReviewedMonster, chosen: ChosenAction | null): TurnRoll[] {
  if (chosen === null || chosen.abilityId === null) return [];
  if (chosen.attackTargets !== undefined) {
    return chosen.attackTargets.flatMap(({ abilityId, name, targetId }) => {
      const kind = rollKind(abilityOf(reviewed, abilityId));
      return kind === undefined || targetId === null ? [] : [{ name, targetId, kind }];
    });
  }
  const ability = abilityOf(reviewed, chosen.abilityId);
  const kind = rollKind(ability);
  return kind === undefined ? [] : chosen.targetIds.map((targetId) => ({ name: ability.name, targetId, kind }));
}

/**
 * Applies what the DM actually chose (never the recommendation): spends resources, updates
 * concentration, pushes a turn-log entry for the current round and carries the situation forward.
 * HP and the round are untouched: damage is a manual edit and the round advances in `startTurn`.
 * Keeps what it changed as the undo point. Throws when this round's turn is already applied, since
 * a second Apply would spend the monster's resources twice.
 */
export function apply(tracker: Tracker, choice: ApplyChoice): Tracker {
  if (turnTaken(tracker)) throw new Error(`apply: round ${tracker.state.round}'s turn is already applied. Start turn first, or undo it`);
  const { action, bonusAction } = choice;
  const state = spend(spend(tracker.state, tracker.reviewed, action), tracker.reviewed, bonusAction);

  const entry: TurnLogEntry = {
    round: tracker.state.round,
    moveBefore: choice.moveBefore,
    actionId: action?.key ?? null,
    actionName: action?.name ?? "None",
    targetIds: action?.targetIds ?? [],
    bonusActionId: bonusAction?.key ?? null,
    bonusActionName: bonusAction?.name ?? "None",
    bonusTargetIds: bonusAction?.targetIds ?? [],
    moveAfter: choice.moveAfter,
    recommended: choice.recommended,
    rolls: [...rollsFor(tracker.reviewed, action), ...rollsFor(tracker.reviewed, bonusAction)],
    downed: [],
    conditions: {},
    carried: {},
    downedFrom: {},
  };
  if (action?.attackTargets !== undefined) entry.attackTargets = action.attackTargets;
  if (action?.clusterId !== undefined) entry.clusterId = action.clusterId;
  if (action?.slotLevel !== undefined) entry.slotLevel = action.slotLevel;
  if (bonusAction?.slotLevel !== undefined) entry.bonusSlotLevel = bonusAction.slotLevel;

  const { slots, perDay, recharge, concentration } = tracker.state;
  return { ...tracker, state, situation: choice.situation, log: [...tracker.log, entry], beforeApply: { slots, perDay, recharge, concentration } };
}

/** Whether `undoLastTurn` can run: this round's turn is applied and Start turn hasn't been pressed since. */
export function canUndo(tracker: Tracker): boolean {
  return turnTaken(tracker) && tracker.beforeApply !== undefined;
}

/**
 * Takes back this round's Apply: drops its log entry and puts the slots, daily uses, recharge and
 * concentration back as they were just before it. What the entry's results put on the Players card
 * (its carried conditions and Downed) comes back off, as × and Downed off would. Everything else
 * (HP, the monster's conditions, legendary counters, the rest of the situation) keeps its current
 * value. Throws when `canUndo` is false.
 */
export function undoLastTurn(tracker: Tracker): Tracker {
  const { beforeApply } = tracker;
  const entry = tracker.log.at(-1);
  if (beforeApply === undefined || entry === undefined || !turnTaken(tracker)) throw new Error("undoLastTurn: nothing to undo this round");
  const uncarried = Object.entries(entry.carried).reduce(
    (situation, [playerId, conditions]) => conditions.reduce((s, c) => uncarryCondition(s, playerId, c), situation),
    tracker.situation,
  );
  const situation = Object.entries(entry.downedFrom).reduce((s, [playerId, from]) => restoreApparentHp(s, playerId, from), uncarried);
  return { ...withoutUndo(tracker), state: { ...tracker.state, ...beforeApply }, situation, log: tracker.log.slice(0, -1) };
}

/** One recharge roll made by `startTurn`, shown to the DM. */
export interface RechargeRoll {
  readonly abilityId: string;
  readonly name: string;
  readonly roll: number;
  readonly min: number;
  readonly recharged: boolean;
}

/**
 * Starts the monster's next turn: moves the round on and refills legendary actions (5e: they come
 * back at the start of its turn; Legendary Resistance is per day, so it doesn't). In auto mode it
 * rolls a d6 for each spent recharge ability, in ability order; manual mode leaves recharge to the DM.
 * Drops the undo point.
 */
export function startTurn(tracker: Tracker, rng: () => number): { tracker: Tracker; rolls: RechargeRoll[] } {
  const { reviewed, state } = tracker;
  const recharge = { ...state.recharge };
  const rolls: RechargeRoll[] = [];
  if (tracker.settings.rechargeMode === "auto") {
    for (const a of reviewed.abilities) {
      if (a.uses.kind !== "recharge" || recharge[a.id] !== "spent") continue;
      const roll = 1 + Math.floor(rng() * 6);
      const recharged = roll >= a.uses.min;
      if (recharged) recharge[a.id] = "available";
      rolls.push({ abilityId: a.id, name: a.name, roll, min: a.uses.min, recharged });
    }
  }
  // The new round can't undo the last one's Apply: its recharge rolls would no longer add up.
  const next = withState(withoutUndo(tracker), { round: state.round + 1, recharge, legendaryActionsLeft: legendaryActionMax(reviewed) });
  return { tracker: next, rolls };
}

/** Each player the turn's action and bonus action targeted, once, in the order they were targeted. */
export function touchedPlayers(entry: TurnLogEntry): string[] {
  return [...new Set([...entry.targetIds, ...entry.bonusTargetIds])];
}

/** Log entry `i`; throws when there is none. */
function entryAt(tracker: Tracker, i: number, caller: string): TurnLogEntry {
  const entry = tracker.log[i];
  if (entry === undefined) throw new Error(`${caller}: there is no log entry ${i}`);
  return entry;
}

/** Tracker with log entry `i` replaced by `update(entry)`; throws when there is no entry `i`. */
function updateEntry(tracker: Tracker, i: number, caller: string, update: (entry: TurnLogEntry) => TurnLogEntry): Tracker {
  const next = update(entryAt(tracker, i, caller));
  return { ...tracker, log: tracker.log.map((e, j) => (j === i ? next : e)) };
}

/** Records roll `r` of log entry `i`: true = Hit or Failed save, false = Miss or Saved, undefined clears it. */
export function recordRoll(tracker: Tracker, i: number, r: number, landed: boolean | undefined): Tracker {
  return updateEntry(tracker, i, "recordRoll", (entry) => {
    if (entry.rolls[r] === undefined) throw new Error(`recordRoll: log entry ${i} has no roll ${r}`);
    const rolls = entry.rolls.map((roll, k) => {
      if (k !== r) return roll;
      const { landed: _cleared, ...rest } = roll;
      return landed === undefined ? rest : { ...rest, landed };
    });
    return { ...entry, rolls };
  });
}

/** Throws unless log entry `i` touched `playerId` (`touchedPlayers`); returns the players it touched. */
function touchedOrThrow(entry: TurnLogEntry, i: number, playerId: string, caller: string): string[] {
  const touched = touchedPlayers(entry);
  if (!touched.includes(playerId)) throw new Error(`${caller}: log entry ${i} didn't touch player "${playerId}"`);
  return touched;
}

/** The player's row, or undefined when they are no longer in the situation (only the log record changes then). */
function rowOf(situation: Situation, playerId: string): PlayerTurn | undefined {
  return situation.players.find((p) => p.playerId === playerId);
}

/** `record` with `value` added to the end of `key`'s list. */
function withListed<T>(record: Readonly<Record<string, T[]>>, key: string, value: T): Record<string, T[]> {
  return { ...record, [key]: [...(record[key] ?? []), value] };
}

/** `record` with `value` taken out of `key`'s list; a key left with none drops out. */
function withoutListed<T>(record: Readonly<Record<string, T[]>>, key: string, value: T): Record<string, T[]> {
  const { [key]: current = [], ...others } = record;
  const rest = current.filter((v) => v !== value);
  return rest.length === 0 ? others : { ...others, [key]: rest };
}

/** Takes a condition a log entry carried back off the player's row, if the row is still there. */
function uncarryCondition(situation: Situation, playerId: string, condition: Condition): Situation {
  const row = rowOf(situation, playerId);
  return row === undefined ? situation : updatePlayerTurn(situation, { ...row, conditions: row.conditions.filter((c) => c !== condition) });
}

/** Puts back the apparent HP Downed replaced, unless the DM has changed it since (it is no longer "down"). */
function restoreApparentHp(situation: Situation, playerId: string, from: ApparentHp): Situation {
  const row = rowOf(situation, playerId);
  return row === undefined || row.apparentHp !== "down" ? situation : updatePlayerTurn(situation, { ...row, apparentHp: from });
}

/**
 * Turns Downed on or off for one player the turn touched. The list stays in `touchedPlayers` order.
 * On sets the player's apparent HP to "down" and remembers what it was (unless they were already
 * down); off puts that back through `restoreApparentHp`.
 */
export function recordDowned(tracker: Tracker, i: number, playerId: string, on: boolean): Tracker {
  const before = entryAt(tracker, i, "recordDowned");
  const row = rowOf(tracker.situation, playerId);
  const from = before.downedFrom[playerId];
  const setsDown = on && row !== undefined && row.apparentHp !== "down" && !before.downed.includes(playerId);
  const logged = updateEntry(tracker, i, "recordDowned", (entry) => {
    const touched = touchedOrThrow(entry, i, playerId, "recordDowned");
    const downed = new Set(entry.downed);
    if (on) downed.add(playerId);
    else downed.delete(playerId);
    const { [playerId]: _restored, ...others } = entry.downedFrom;
    const downedFrom = setsDown ? { ...entry.downedFrom, [playerId]: row.apparentHp } : on ? entry.downedFrom : others;
    return { ...entry, downed: touched.filter((id) => downed.has(id)), downedFrom };
  });
  if (setsDown) return { ...logged, situation: updatePlayerTurn(logged.situation, { ...row, apparentHp: "down" }) };
  if (!on && from !== undefined) return { ...logged, situation: restoreApparentHp(logged.situation, playerId, from) };
  return logged;
}

/** The most conditions one turn can give one player, so their chips fit on the line beside the name. */
export const MAX_TURN_CONDITIONS = 3;

/**
 * Adds a condition the turn gave one player it touched, and puts it on their row unless they already
 * have it (the entry then records it in `carried`). Throws when the player already has it from this
 * turn, or already has `MAX_TURN_CONDITIONS`.
 */
export function addCondition(tracker: Tracker, i: number, playerId: string, condition: Condition): Tracker {
  const row = rowOf(tracker.situation, playerId);
  const carries = row !== undefined && !row.conditions.includes(condition);
  const logged = updateEntry(tracker, i, "addCondition", (entry) => {
    touchedOrThrow(entry, i, playerId, "addCondition");
    const current = entry.conditions[playerId] ?? [];
    if (current.includes(condition)) throw new Error(`addCondition: player "${playerId}" already has ${condition} from log entry ${i}`);
    if (current.length >= MAX_TURN_CONDITIONS) {
      throw new Error(`addCondition: a turn gives a player at most ${MAX_TURN_CONDITIONS} conditions, and "${playerId}" has ${current.length}`);
    }
    const next = { ...entry, conditions: withListed(entry.conditions, playerId, condition) };
    return carries ? { ...next, carried: withListed(entry.carried, playerId, condition) } : next;
  });
  return carries ? { ...logged, situation: updatePlayerTurn(logged.situation, { ...row, conditions: [...row.conditions, condition] }) } : logged;
}

/**
 * Removes a condition the turn gave one player; a player left with none drops out of `conditions`.
 * If this entry carried it to their row, it comes off the row too.
 */
export function removeCondition(tracker: Tracker, i: number, playerId: string, condition: Condition): Tracker {
  const wasCarried = (entryAt(tracker, i, "removeCondition").carried[playerId] ?? []).includes(condition);
  const logged = updateEntry(tracker, i, "removeCondition", (entry) => {
    const current = entry.conditions[playerId] ?? [];
    if (!current.includes(condition)) throw new Error(`removeCondition: player "${playerId}" has no ${condition} from log entry ${i}`);
    return { ...entry, conditions: withoutListed(entry.conditions, playerId, condition), carried: withoutListed(entry.carried, playerId, condition) };
  });
  return wasCarried ? { ...logged, situation: uncarryCondition(logged.situation, playerId, condition) } : logged;
}

/** Sets log entry `i`'s note; an empty note removes it. */
export function recordNote(tracker: Tracker, i: number, note: string): Tracker {
  return updateEntry(tracker, i, "recordNote", (entry) => {
    const { note: _replaced, ...rest } = entry;
    return note === "" ? rest : { ...rest, note };
  });
}

// Manual DM edits. Counters are clamped to [0, max]; a slot level or ability the monster doesn't
// have throws, since the tracker must never gain a resource the statblock doesn't give.

const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n));

function withState(tracker: Tracker, patch: Partial<EncounterState>): Tracker {
  return { ...tracker, state: { ...tracker.state, ...patch } };
}

export function setHp(tracker: Tracker, hp: number): Tracker {
  return withState(tracker, { hp: clamp(hp, tracker.state.hpMax) });
}

export function setSlots(tracker: Tracker, level: number, remaining: number): Tracker {
  const max = slotMax(tracker.reviewed)[String(level)];
  if (max === undefined) throw new Error(`setSlots: the monster has no level ${level} spell slots`);
  return withState(tracker, { slots: { ...tracker.state.slots, [String(level)]: clamp(remaining, max) } });
}

export function setPerDay(tracker: Tracker, abilityId: string, remaining: number): Tracker {
  const max = perDayMax(tracker.reviewed)[abilityId];
  if (max === undefined) throw new Error(`setPerDay: "${abilityId}" has no daily uses`);
  return withState(tracker, { perDay: { ...tracker.state.perDay, [abilityId]: clamp(remaining, max) } });
}

export function setRecharge(tracker: Tracker, abilityId: string, value: "available" | "spent"): Tracker {
  if (!tracker.reviewed.abilities.some((a) => a.id === abilityId && a.uses.kind === "recharge")) {
    throw new Error(`setRecharge: "${abilityId}" has no recharge`);
  }
  return withState(tracker, { recharge: { ...tracker.state.recharge, [abilityId]: value } });
}

export function setConditions(tracker: Tracker, conditions: readonly Condition[]): Tracker {
  return withState(tracker, { conditions: [...new Set(conditions)] });
}

export function setConcentration(tracker: Tracker, concentration: EncounterState["concentration"]): Tracker {
  if (concentration !== null && !tracker.reviewed.abilities.some((a) => a.id === concentration.abilityId)) {
    throw new Error(`setConcentration: the monster has no ability "${concentration.abilityId}"`);
  }
  return withState(tracker, { concentration });
}

/** Sets whichever settings are given; the rest keep their values. Morale is rounded, then clamped to [0, 100]. */
export function setSettings(tracker: Tracker, patch: Partial<Settings>): Tracker {
  const settings = { ...tracker.settings, ...patch };
  return { ...tracker, settings: { ...settings, morale: clamp(Math.round(settings.morale), 100) } };
}

/** Sets whichever legendary counters are given; the other keeps its value. */
export function setLegendary(tracker: Tracker, counters: { readonly actions?: number; readonly resistance?: number }): Tracker {
  const { reviewed, state } = tracker;
  return withState(tracker, {
    legendaryActionsLeft: counters.actions === undefined ? state.legendaryActionsLeft : clamp(counters.actions, legendaryActionMax(reviewed)),
    legendaryResistanceLeft: counters.resistance === undefined ? state.legendaryResistanceLeft : clamp(counters.resistance, legendaryResistanceMax(reviewed)),
  });
}
