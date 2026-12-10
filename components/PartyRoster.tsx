"use client";

import { useState, type FormEvent } from "react";
import { groupNamed } from "@/lib/encounter/groups";
import { PlayerSchema, type Player, type PlayerGroup } from "@/lib/encounter/types";
import { Button, NumberField, Panel, inputClass, labelClass } from "./ui";

const RoleSchema = PlayerSchema.shape.role;
type Role = Player["role"];
const ROLE_LABEL: Record<Role, string> = { melee: "Melee", ranged: "Ranged", caster: "Caster", healer: "Healer" };

/** "Caster · Wizard · AC 13": a player's role, then class and AC when known. */
function describePlayer(player: Player): string {
  return [ROLE_LABEL[player.role], player.class, player.ac === undefined ? "" : `AC ${player.ac}`].filter((part) => part !== "").join(" · ");
}

interface PartyRosterProps {
  /** The tracker's monster, named in the "Start here" line shown while the party is empty. */
  readonly monsterName: string;
  readonly roster: readonly Player[];
  readonly onChange: (roster: Player[]) => void;
  /** The saved player groups, so saving under a name already used can ask before replacing it. */
  readonly groups: readonly PlayerGroup[];
  /** Saves the roster as the group `name`. Called only with a non-blank name, and after the DM agrees to any replacement. */
  readonly onSaveGroup: (name: string) => void;
}

/**
 * The tracker's party roster, in the sidebar under the trackers. Each player is a one-line summary;
 * Edit opens their fields in place, one player at a time. Controlled: every edit emits the whole new
 * roster, which the caller saves on the tracker. Removing a player asks first, then drops their
 * situation row when the situation is next synced with the roster (`syncSituation`). Save as group opens
 * a name field in place; a name already saved asks before replacing that group. While the party is empty,
 * the panel is ringed and says to start here, since the turn planner stays locked until it has a player.
 */
export function PartyRoster({ monsterName, roster, onChange, groups, onSaveGroup }: PartyRosterProps) {
  // The player whose fields are open, or null. An id no longer in the roster opens nothing.
  const [editingId, setEditingId] = useState<string | null>(null);
  // The group name being typed while Save as group is open, or null when it's closed.
  const [groupName, setGroupName] = useState<string | null>(null);
  // The last group saved from here, shown until the next save is started.
  const [savedAs, setSavedAs] = useState<string | null>(null);

  function openSave() {
    setGroupName("");
    setSavedAs(null);
  }

  function save(e: FormEvent) {
    e.preventDefault();
    const name = (groupName ?? "").trim();
    if (name === "") return;
    const existing = groupNamed(groups, name);
    if (existing && !window.confirm(`Replace the saved group "${existing.name}" with this party?`)) return;
    onSaveGroup(name);
    setGroupName(null);
    setSavedAs(name);
  }

  function update(next: Player) {
    onChange(roster.map((p) => (p.id === next.id ? next : p)));
  }

  function add() {
    const player: Player = { id: crypto.randomUUID(), name: `Player ${roster.length + 1}`, role: "melee", class: "" };
    onChange([...roster, player]);
    setEditingId(player.id);
  }

  function remove(player: Player) {
    const name = player.name || "this unnamed player";
    if (!window.confirm(`Remove ${name}? Their zone, HP, conditions and groups in the current situation go too.`)) return;
    onChange(roster.filter((x) => x.id !== player.id));
    setEditingId(null);
  }

  function setAc(player: Player, ac: number | undefined) {
    const { ac: _previous, ...rest } = player;
    update(ac === undefined ? rest : { ...rest, ac });
  }

  const empty = roster.length === 0;

  return (
    // The ring is on a wrapper because Panel clips its own overflow. `accent-party` gives the ring the panel's blue.
    <div className={empty ? "accent-party rounded-md ring-4 ring-(--accent) ring-offset-2 ring-offset-paper" : undefined}>
      <Panel
        title="Party"
        accent="party"
        actions={
          groupName === null && (
            <Button onClick={openSave} disabled={empty}>
              Save as group
            </Button>
          )
        }
      >
        <div className="space-y-2">
          {groupName !== null && (
            <form onSubmit={save} className="space-y-2 rounded-md border border-(--accent) bg-(--accent-soft) p-2">
              <label className={labelClass}>
                Group name
                <input className={inputClass} value={groupName} onChange={(e) => setGroupName(e.target.value)} autoFocus />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <Button onClick={() => setGroupName(null)}>Cancel</Button>
                <Button type="submit" variant="primary" disabled={groupName.trim() === ""}>
                  Save
                </Button>
              </div>
            </form>
          )}
          {savedAs !== null && (
            <p role="status" className="text-sm text-stone-600">
              Saved as {savedAs}.
            </p>
          )}
          {empty ? (
            <>
              <p className="rounded-md bg-blue-900 p-2 text-sm text-white">
                Start here: add the players {monsterName} is fighting. The turn planner opens up once there&apos;s one.
              </p>
              <p className="text-sm text-stone-500">No players yet.</p>
            </>
          ) : (
            // A summary row is 3rem + 2px (a 2.75rem Edit button, 0.25rem padding, a 1px border top and bottom) with
            // 0.5rem between rows, so this shows five rows in full and the rest scroll. An open player is taller.
            <ul className="max-h-[calc(17rem+10px)] space-y-2 overflow-y-auto">
              {roster.map((p) => (
                <li key={p.id}>
                  {p.id === editingId ? (
                    <div className="space-y-2 rounded-md border border-(--accent) bg-(--accent-soft) p-2">
                      <label className={labelClass}>
                        Name
                        <input className={inputClass} value={p.name} onChange={(e) => update({ ...p, name: e.target.value })} />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className={labelClass}>
                          Role
                          <select className={inputClass} value={p.role} onChange={(e) => update({ ...p, role: RoleSchema.parse(e.target.value) })}>
                            {RoleSchema.options.map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABEL[r]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <NumberField label="AC" optional value={p.ac} placeholder="?" onChange={(ac) => setAc(p, ac)} />
                      </div>
                      <label className={labelClass}>
                        Class
                        <input className={inputClass} value={p.class} onChange={(e) => update({ ...p, class: e.target.value })} />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <Button variant="danger" aria-label={`Remove ${p.name || "unnamed player"}`} onClick={() => remove(p)}>
                          Remove
                        </Button>
                        <Button variant="primary" onClick={() => setEditingId(null)}>
                          Done
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-1 rounded-md border border-(--accent-line) py-0.5 pl-2">
                      <div className="min-w-0">
                        <span className="block truncate font-semibold text-(--accent-strong)">{p.name || "Unnamed player"}</span>
                        <span className="block text-xs text-stone-600">{describePlayer(p)}</span>
                      </div>
                      <Button variant="ghost" aria-label={`Edit ${p.name || "unnamed player"}`} onClick={() => setEditingId(p.id)}>
                        Edit
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <Button variant="primary" className="w-full" onClick={add}>
            Add player
          </Button>
        </div>
      </Panel>
    </div>
  );
}
