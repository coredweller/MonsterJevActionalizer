"use client";

import { useEffect, useId, useRef } from "react";
import { allAttacksTo, outOfReach, setAttackTarget, type AttackRow, type PickDraft } from "@/lib/decide/draft";
import { Button } from "./ui";

const pct = (p: number) => `${Math.round(p * 100)}%`;

export interface SheetPlayer {
  id: string;
  name: string;
}

/**
 * PLAN.md "Multiattack targets": one row per attack, each with a button per player. One tap sets that
 * attack's target; tapping the pressed one again leaves the attack without a target. A player the
 * attack can't reach this turn is labelled "Out of reach" but stays pickable (the DM has the final say).
 * A native modal <dialog>: a bottom sheet on a phone, a centred dialog from `md` up. Escape or Done closes it.
 */
export function AttackTargetsSheet({
  open,
  optionName,
  rows,
  players,
  pick,
  recommendedTarget,
  chances,
  onChange,
  onClose,
}: {
  open: boolean;
  optionName: string;
  rows: readonly AttackRow[];
  players: readonly SheetPlayer[];
  pick: PickDraft;
  /** The recommendation's target, offered as "All to …"; null by hand. */
  recommendedTarget: string | null;
  /** The decision model's probability for each player as this option's target, when it was asked. */
  chances: Readonly<Record<string, number>> | undefined;
  onChange: (pick: PickDraft) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const rowId = useId();

  // A modal <dialog> opens and closes only through its methods, so `open` is synced here.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const recommendedName = players.find((p) => p.id === recommendedTarget)?.name;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // Escape closes the dialog itself; `onClose` keeps the card's state in step.
      onClose={onClose}
      className="mx-0 mt-auto mb-0 w-full max-w-none rounded-t-2xl bg-white p-0 text-stone-900 shadow-xl backdrop:bg-stone-900/45 md:m-auto md:max-w-lg md:rounded-2xl"
    >
      <div className="flex flex-col gap-4 px-5 pt-2.5 pb-5">
        <div aria-hidden="true" className="h-1 w-10 self-center rounded-full bg-stone-300 md:hidden" />
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id={titleId} className="text-lg font-bold">
            Who does each attack hit?
          </h2>
          <span className="text-sm text-stone-600">
            {optionName} · {rows.length} attacks
          </span>
        </div>

        <ol className="flex max-h-[60vh] flex-col gap-3.5 overflow-y-auto">
          {rows.map((row, i) => {
            const labelId = `${rowId}-${i}`;
            return (
              <li key={labelId} className="flex flex-col gap-2 border-b border-stone-100 pb-3.5">
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span id={labelId} className="text-sm font-semibold">
                    {row.label}
                  </span>
                  <span className="text-xs text-stone-600">{row.summary}</span>
                </span>
                <div role="group" aria-labelledby={labelId} className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {players.map((p) => {
                    const pressed = pick.attackTargets[i] === p.id;
                    const far = outOfReach(row.range, p.id);
                    const chance = chances?.[p.id];
                    const sub = [far ? "Out of reach" : null, chance === undefined ? null : pct(chance)].filter((s) => s !== null).join(" · ");
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={pressed}
                        className={`flex min-h-13 flex-col items-start justify-center gap-0.5 rounded-lg px-2.5 py-1.5 text-left ${
                          pressed
                            ? "border border-(--accent) bg-(--accent) text-white"
                            : far
                              ? "border border-dashed border-stone-500 bg-stone-50 text-stone-700 hover:bg-stone-100"
                              : "border border-stone-500 bg-white hover:bg-(--accent-soft)"
                        }`}
                        onClick={() => onChange(setAttackTarget(pick, i, pressed ? null : p.id))}
                      >
                        <span className="text-sm font-semibold">{p.name}</span>
                        {sub && <span className="text-xs">{sub}</span>}
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ol>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {recommendedTarget !== null && recommendedName !== undefined ? (
            <button type="button" className="min-h-11 px-1 text-sm text-stone-700 underline" onClick={() => onChange(allAttacksTo(pick, recommendedTarget))}>
              All to {recommendedName} (recommended)
            </button>
          ) : (
            <span />
          )}
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </dialog>
  );
}
