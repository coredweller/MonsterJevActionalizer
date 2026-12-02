"use client";

import { MOVEMENT_LABELS, movementLabel } from "@/lib/decide/explain";
import {
  MAX_TURN_CONDITIONS,
  addCondition,
  canUndo,
  recordDowned,
  recordNote,
  recordRoll,
  removeCondition,
  touchedPlayers,
  undoLastTurn,
} from "@/lib/encounter/state";
import {
  type AttackTarget,
  type Condition,
  type Player,
  type RollKind,
  type Tracker,
  type TurnLogEntry,
} from "@/lib/encounter/types";
import { ConditionChip, ConditionSelect } from "./PlayerRow";
import { Badge, Button, InfoTip, Panel, ToggleChip, inputClass, labelClass } from "./ui";

/** The two sides of a roll's switch: the roll landed (Hit, Failed save) or didn't (Miss, Saved). */
const ROLL_LABELS: Record<RollKind, { landed: string; missed: string }> = {
  attack: { landed: "Hit", missed: "Miss" },
  save: { landed: "Failed", missed: "Saved" },
};

// Downed is logged and also sets the player's row to Down (`recordDowned`); turning it off puts the row back.
const DOWNED_TIP =
  "This turn dropped the player to 0 HP. It's kept in the log, and the advisor sees it on the next turns. It also sets their HP under Players this turn to Down; turning it off puts their HP back.";

/** A target's name; a player since removed from the roster stays in the log as "removed player". */
function targetName(id: string, roster: readonly Player[]): string {
  const player = roster.find((p) => p.id === id);
  return player === undefined ? "removed player" : player.name || "Unnamed player";
}

const targetNames = (ids: readonly string[], roster: readonly Player[]) => ids.map((id) => targetName(id, roster)).join(", ");

/**
 * A Multiattack's name, then one line per attack in attack order ("Claw → Ann"). Back-to-back attacks
 * of the same name on the same player share a line ("Claw ×2 → Ann"). Names sit in a column so the
 * arrows line up, and a line never wraps mid-attack.
 */
function AttackLines({ name, attacks, roster }: { name: string; attacks: readonly AttackTarget[]; roster: readonly Player[] }) {
  const lines: { name: string; targetId: string | null; count: number }[] = [];
  for (const a of attacks) {
    const last = lines.at(-1);
    if (last && last.name === a.name && last.targetId === a.targetId) last.count++;
    else lines.push({ name: a.name, targetId: a.targetId, count: 1 });
  }
  return (
    <>
      <span className="font-semibold">{name}</span>
      <ul className="mt-0.5 grid grid-cols-[max-content_max-content] gap-x-2">
        {lines.map((l, i) => (
          <li key={i} className="contents">
            <span className="whitespace-nowrap">{l.count > 1 ? `${l.name} ×${l.count}` : l.name}</span>
            <span className="whitespace-nowrap">→ {l.targetId === null ? "no target" : targetName(l.targetId, roster)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** "Fireball (level 3 slot) → group: Ann, Bo" */
function describePart(name: string, targetIds: readonly string[], slotLevel: number | undefined, group: boolean, roster: readonly Player[]): string {
  const slot = slotLevel === undefined ? "" : ` (level ${slotLevel} slot)`;
  const targets = targetIds.length === 0 ? "" : ` → ${group ? "group: " : ""}${targetNames(targetIds, roster)}`;
  return `${name}${slot}${targets}`;
}

/**
 * The tracker's turn log, newest first. Controlled: each roll's switch, each player's Downed and
 * conditions, and the note emit the whole new tracker (`recordRoll`, `recordDowned`,
 * `addCondition` / `removeCondition`, `recordNote`), which the caller saves. Pressing a roll's picked side again clears it. The newest
 * entry offers Undo until Start turn is pressed (`canUndo`).
 */
export function TurnLog({ tracker, onChange }: { tracker: Tracker; onChange: (tracker: Tracker) => void }) {
  const { log, roster } = tracker;
  // Newest first, keeping each entry's index in the log for the record* reducers.
  const newestFirst = log.map((entry, i) => ({ entry, i })).reverse();
  const undoable = canUndo(tracker);

  return (
    <Panel title="Turn log" accent="monster">
      {log.length === 0 ? (
        <p className="text-sm text-stone-500">No turns yet. Applied turns show here.</p>
      ) : (
        <ol className="space-y-3">
          {newestFirst.map(({ entry, i }) => (
            <li key={i}>
              <Entry
                entry={entry}
                roster={roster}
                onRoll={(r, landed) => onChange(recordRoll(tracker, i, r, landed))}
                onDowned={(playerId, on) => onChange(recordDowned(tracker, i, playerId, on))}
                onAddCondition={(playerId, condition) => onChange(addCondition(tracker, i, playerId, condition))}
                onRemoveCondition={(playerId, condition) => onChange(removeCondition(tracker, i, playerId, condition))}
                onNote={(note) => onChange(recordNote(tracker, i, note))}
                onUndo={undoable && i === log.length - 1 ? () => onChange(undoLastTurn(tracker)) : undefined}
              />
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

function Entry({
  entry,
  roster,
  onRoll,
  onDowned,
  onAddCondition,
  onRemoveCondition,
  onNote,
  onUndo,
}: {
  entry: TurnLogEntry;
  roster: readonly Player[];
  /** `landed` undefined clears roll `r`. */
  onRoll: (r: number, landed: boolean | undefined) => void;
  onDowned: (playerId: string, on: boolean) => void;
  onAddCondition: (playerId: string, condition: Condition) => void;
  onRemoveCondition: (playerId: string, condition: Condition) => void;
  onNote: (note: string) => void;
  /** Present only on the newest entry while it can still be undone. */
  onUndo: (() => void) | undefined;
}) {
  const action =
    entry.actionId === null ? (
      "No action"
    ) : entry.attackTargets ? (
      <AttackLines name={entry.actionName} attacks={entry.attackTargets} roster={roster} />
    ) : (
      describePart(entry.actionName, entry.targetIds, entry.slotLevel, entry.clusterId !== undefined, roster)
    );
  const touched = touchedPlayers(entry);

  return (
    <article className="rounded-md border border-(--accent-line) p-3 text-sm">
      <header className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-(--accent-strong)">Round {entry.round}</h3>
        <span className="flex items-center gap-2">
          {entry.recommended ? <Badge tone="green">Recommended</Badge> : <Badge tone="amber">Overridden</Badge>}
          {onUndo && (
            <Button aria-label={`Undo round ${entry.round}'s turn`} onClick={onUndo}>
              Undo
            </Button>
          )}
        </span>
      </header>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3">
        <dt className="text-stone-600">Action</dt>
        <dd>{action}</dd>
        {entry.bonusActionId !== null && (
          <>
            <dt className="text-stone-600">Bonus</dt>
            <dd>{describePart(entry.bonusActionName, entry.bonusTargetIds, entry.bonusSlotLevel, false, roster)}</dd>
          </>
        )}
        <dt className="text-stone-600">Move</dt>
        <dd>
          {movementLabel(entry.moveBefore)}, then {MOVEMENT_LABELS[entry.moveAfter]}
        </dd>
      </dl>

      {entry.rolls.length > 0 && (
        <section className="mt-2" aria-label={`Rolls for round ${entry.round}`}>
          <h4 className="text-xs font-semibold text-stone-600">Rolls</h4>
          <ul className="mt-1 grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1">
            {entry.rolls.map((roll, r) => {
              const labels = ROLL_LABELS[roll.kind];
              const target = targetName(roll.targetId, roster);
              return (
                <li key={r} className="contents">
                  <span className="whitespace-nowrap">
                    {roll.name} → {target}
                  </span>
                  <span className="flex gap-1" role="group" aria-label={`${roll.name} on ${target}`}>
                    <ToggleChip pressed={roll.landed === true} onToggle={(on) => onRoll(r, on ? true : undefined)}>
                      {labels.landed}
                    </ToggleChip>
                    <ToggleChip pressed={roll.landed === false} onToggle={(on) => onRoll(r, on ? false : undefined)}>
                      {labels.missed}
                    </ToggleChip>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {touched.length > 0 && (
        // Relative, so the Downed tip opens full width under the list (InfoTip).
        <section className="relative mt-2" aria-label={`Players after round ${entry.round}`}>
          <h4 className="text-xs font-semibold text-stone-600">After the turn</h4>
          <ul className="mt-1 flex flex-col gap-2">
            {touched.map((playerId) => {
              const player = targetName(playerId, roster);
              const conditions = entry.conditions[playerId] ?? [];
              const full = conditions.length >= MAX_TURN_CONDITIONS;
              return (
                <li key={playerId} className="flex flex-col gap-1" role="group" aria-label={`${player} after the turn`}>
                  {/* Line 1: the name, then this turn's conditions. At most 3, and the chips shrink and
                      truncate rather than wrap, so they always stay on the name's line. */}
                  <div className="flex min-h-[21px] min-w-0 items-center gap-1">
                    <span className="mr-1 max-w-[40%] shrink-0 truncate font-semibold">{player}</span>
                    {conditions.map((c) => (
                      <ConditionChip key={c} condition={c} owner={player} onRemove={() => onRemoveCondition(playerId, c)} />
                    ))}
                  </div>
                  {/* Line 2: add a condition, Downed, and how many of the 3 are used. */}
                  <div className="flex items-center gap-2">
                    <div className="w-36 shrink-0">
                      <ConditionSelect
                        aria-label={full ? `${player} has the most conditions one turn can add` : `Add a condition to ${player}`}
                        picked={conditions}
                        onPick={(c) => onAddCondition(playerId, c)}
                        {...(full ? { fullLabel: `${MAX_TURN_CONDITIONS} max` } : {})}
                      />
                    </div>
                    {/* As on the Battlefield's terrain chips: the tip overlaps the chip's right edge and is a
                        sibling, not inside the chip, so tapping it doesn't press the chip. */}
                    <span className="flex items-center">
                      <ToggleChip className="pr-8" pressed={entry.downed.includes(playerId)} onToggle={(on) => onDowned(playerId, on)}>
                        Downed
                      </ToggleChip>
                      <span className="-ml-7 flex">
                        <InfoTip label="Downed">{DOWNED_TIP}</InfoTip>
                      </span>
                    </span>
                    <span className="ml-auto text-xs text-stone-600">
                      {conditions.length} / {MAX_TURN_CONDITIONS}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <label className={`${labelClass} mt-2`}>
        Note
        <input className={inputClass} value={entry.note ?? ""} placeholder="Optional" onChange={(e) => onNote(e.target.value)} />
      </label>
    </article>
  );
}
