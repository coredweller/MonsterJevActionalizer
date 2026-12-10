"use client";

import { useState } from "react";
import type { Player, PlayerGroup } from "@/lib/encounter/types";
import { Button, Panel } from "./ui";

/** The tracker that was selected when Add monster was pressed, whose party the new monster can share. */
interface PartySource {
  readonly name: string;
  readonly roster: readonly Player[];
}

interface PartyPickerProps {
  /** The new monster's name, for the question. */
  readonly monsterName: string;
  /** Null when no tracker was selected. */
  readonly sameAs: PartySource | null;
  readonly groups: readonly PlayerGroup[];
  /** Called only after the DM confirms. */
  readonly onDeleteGroup: (id: string) => void;
  /** Creates the tracker with this party (empty for "No players yet"). */
  readonly onStart: (roster: readonly Player[]) => void;
  readonly onBack: () => void;
}

/** Which card is picked: the selected tracker's party, a saved group by id, or nobody. */
type Pick = { readonly kind: "same" } | { readonly kind: "group"; readonly id: string } | { readonly kind: "none" };

const playerNames = (players: readonly Player[]) => players.map((p) => p.name || "Unnamed player").join(", ");

const cardClass = "flex min-h-11 flex-1 cursor-pointer items-start gap-3 rounded-md border p-3 text-sm";
const cardState = (on: boolean) => (on ? "border-2 border-(--accent) bg-(--accent-soft)" : "border-stone-300 bg-white hover:bg-(--accent-soft)");

/**
 * The step after the review that picks who a new monster fights: the party of the tracker that was selected,
 * a saved group, or no one yet. It starts on the selected tracker's party, or on no one when none was selected.
 * The players are handed over as they are, ids kept, so the same player in two monsters' parties is one player.
 */
export function PartyPicker({ monsterName, sameAs, groups, onDeleteGroup, onStart, onBack }: PartyPickerProps) {
  const [picked, setPicked] = useState<Pick>(sameAs ? { kind: "same" } : { kind: "none" });
  // A picked group that has since been deleted falls back to the default card.
  const pickedGroup = picked.kind === "group" ? groups.find((g) => g.id === picked.id) : undefined;
  const current: Pick = picked.kind === "group" && pickedGroup === undefined ? (sameAs ? { kind: "same" } : { kind: "none" }) : picked;

  function remove(group: PlayerGroup) {
    if (!window.confirm(`Delete the saved group "${group.name}"? Monsters already using its players keep them.`)) return;
    onDeleteGroup(group.id);
  }

  function start() {
    switch (current.kind) {
      case "same":
        if (sameAs === null) throw new Error("PartyPicker: 'same party' picked with no selected tracker");
        return onStart(sameAs.roster);
      case "group":
        if (pickedGroup === undefined) throw new Error(`PartyPicker: group "${current.id}" isn't saved`);
        return onStart(pickedGroup.players);
      case "none":
        return onStart([]);
    }
  }

  return (
    <Panel title={`Who is ${monsterName} fighting?`} accent="party">
      <fieldset className="space-y-3">
        <legend className="sr-only">Party for {monsterName}</legend>
        <div className="grid gap-2 md:grid-cols-2">
          {sameAs && (
            <label className={`${cardClass} ${cardState(current.kind === "same")}`}>
              <input type="radio" name="party" className="mt-1" checked={current.kind === "same"} onChange={() => setPicked({ kind: "same" })} />
              <span>
                <span className="block font-semibold">Same party as {sameAs.name}</span>
                <span className="block text-stone-600">{sameAs.roster.length === 0 ? "No players" : playerNames(sameAs.roster)}</span>
              </span>
            </label>
          )}
          {groups.map((g) => {
            const on = current.kind === "group" && current.id === g.id;
            return (
              <div key={g.id} className="flex items-stretch gap-1">
                <label className={`${cardClass} ${cardState(on)}`}>
                  <input type="radio" name="party" className="mt-1" checked={on} onChange={() => setPicked({ kind: "group", id: g.id })} />
                  <span className="min-w-0">
                    <span className="block font-semibold">{g.name}</span>
                    <span className="block text-stone-600">{playerNames(g.players)}</span>
                  </span>
                </label>
                <Button variant="danger" aria-label={`Delete group ${g.name}`} onClick={() => remove(g)}>
                  Delete
                </Button>
              </div>
            );
          })}
          <label className={`${cardClass} ${cardState(current.kind === "none")}`}>
            <input type="radio" name="party" className="mt-1" checked={current.kind === "none"} onChange={() => setPicked({ kind: "none" })} />
            <span>
              <span className="block font-semibold">No players yet</span>
              <span className="block text-stone-600">Add them in the Party panel</span>
            </span>
          </label>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onBack}>Back to review</Button>
          <Button variant="primary" onClick={start}>
            Start tracker
          </Button>
        </div>
      </fieldset>
    </Panel>
  );
}
