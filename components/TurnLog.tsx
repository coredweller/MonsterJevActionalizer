"use client";

import { MOVEMENT_LABELS, movementLabel } from "@/lib/decide/explain";
import { canUndo, recordResult, undoLastTurn } from "@/lib/encounter/state";
import { TurnResultSchema, type AttackTarget, type Player, type TurnLogEntry, type TurnResult, type Tracker } from "@/lib/encounter/types";
import { Badge, Button, Panel, ToggleChip, inputClass, labelClass } from "./ui";

const RESULT_LABEL: Record<TurnResult, string> = { hit: "Hit", miss: "Miss", downed: "Downed", effect: "Effect" };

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
 * The tracker's turn log, newest first. Controlled: picking a result or typing a note emits the
 * whole new tracker through `recordResult`, which the caller saves. Pressing the picked result
 * again clears it. The newest entry offers Undo until Start turn is pressed (`canUndo`).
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
                onRecord={(result, note) => onChange(recordResult(tracker, i, result, note))}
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
  onRecord,
  onUndo,
}: {
  entry: TurnLogEntry;
  roster: readonly Player[];
  onRecord: (result: TurnResult | undefined, note?: string) => void;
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

      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={`Result for round ${entry.round}`}>
        {TurnResultSchema.options.map((r) => (
          <ToggleChip key={r} pressed={entry.result === r} onToggle={(on) => onRecord(on ? r : undefined)}>
            {RESULT_LABEL[r]}
          </ToggleChip>
        ))}
      </div>
      <label className={`${labelClass} mt-2`}>
        Note
        <input className={inputClass} value={entry.note ?? ""} placeholder="Optional" onChange={(e) => onRecord(entry.result, e.target.value)} />
      </label>
    </article>
  );
}
