"use client";

import { MOVEMENT_LABELS, movementLabel } from "@/lib/decide/explain";
import { canUndo, recordNote, recordPlayerResult, recordRoll, touchedPlayers, undoLastTurn } from "@/lib/encounter/state";
import {
  PlayerResultSchema,
  type AttackTarget,
  type Player,
  type PlayerResult,
  type RollKind,
  type Tracker,
  type TurnLogEntry,
} from "@/lib/encounter/types";
import { Badge, Button, InfoTip, Panel, ToggleChip, inputClass, labelClass } from "./ui";

/** The two sides of a roll's switch: the roll landed (Hit, Failed save) or didn't (Miss, Saved). */
const ROLL_LABELS: Record<RollKind, { landed: string; missed: string }> = {
  attack: { landed: "Hit", missed: "Miss" },
  save: { landed: "Failed", missed: "Saved" },
};

const PLAYER_RESULT_LABEL: Record<PlayerResult, string> = { downed: "Downed", effect: "Effect" };

// What each per-player result means. Both only record what happened; neither changes the player's row.
const PLAYER_RESULT_TIP: Record<PlayerResult, string> = {
  downed:
    "This turn dropped the player to 0 HP. It's kept in the log, and the advisor sees it on the next turns. It doesn't change their HP under Players this turn, so set that to Down yourself.",
  effect:
    "Something besides damage stuck to the player this turn, like a condition, a spell's effect or a rider such as poisoned or deafened. Say which in the note.",
};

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
 * Effect, and the note emit the whole new tracker (`recordRoll`, `recordPlayerResult`,
 * `recordNote`), which the caller saves. Pressing a roll's picked side again clears it. The newest
 * entry offers Undo until Start turn is pressed (`canUndo`).
 */
export function TurnLog({ tracker, onChange }: { tracker: Tracker; onChange: (tracker: Tracker) => void }) {
  const { log, roster } = tracker;
  // Newest first, keeping each entry's index in the log for `recordResult`.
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
                onPlayerResult={(playerId, result, on) => onChange(recordPlayerResult(tracker, i, playerId, result, on))}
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
  onPlayerResult,
  onNote,
  onUndo,
}: {
  entry: TurnLogEntry;
  roster: readonly Player[];
  /** `landed` undefined clears roll `r`. */
  onRoll: (r: number, landed: boolean | undefined) => void;
  onPlayerResult: (playerId: string, result: PlayerResult, on: boolean) => void;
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
        // Relative, so each chip's tip opens full width under the list (InfoTip).
        <section className="relative mt-2" aria-label={`Players after round ${entry.round}`}>
          <h4 className="text-xs font-semibold text-stone-600">After the turn</h4>
          <ul className="mt-1 grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1">
            {touched.map((playerId) => {
              const player = targetName(playerId, roster);
              return (
                <li key={playerId} className="contents">
                  <span>{player}</span>
                  <span className="flex gap-1" role="group" aria-label={`${player} after the turn`}>
                    {PlayerResultSchema.options.map((result) => (
                      // As on the Battlefield's terrain chips: the tip overlaps the chip's right edge and is a
                      // sibling, not inside the chip, so tapping it doesn't press the chip.
                      <span key={result} className="flex items-center">
                        <ToggleChip className="pr-8" pressed={entry[result].includes(playerId)} onToggle={(on) => onPlayerResult(playerId, result, on)}>
                          {PLAYER_RESULT_LABEL[result]}
                        </ToggleChip>
                        <span className="-ml-7 flex">
                          <InfoTip label={PLAYER_RESULT_LABEL[result]}>{PLAYER_RESULT_TIP[result]}</InfoTip>
                        </span>
                      </span>
                    ))}
                  </span>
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
