/**
 * Saved player groups: named copies of a party, so a new monster can start with it. All pure: ids are parameters.
 */
import type { Player, PlayerGroup } from "./types";

const groupKey = (name: string) => name.trim().toLowerCase();

/** The saved group called `name`, trimmed and ignoring case, so Save as group can ask before replacing it. */
export function groupNamed(groups: readonly PlayerGroup[], name: string): PlayerGroup | undefined {
  return groups.find((g) => groupKey(g.name) === groupKey(name));
}

/**
 * Saves `roster` (copied, ids kept) as the group `name`, trimmed. A group with that name, ignoring case, is
 * replaced in place and keeps its id; otherwise the group is added with `id`. Throws on a blank name or an empty roster.
 */
export function saveGroup(groups: readonly PlayerGroup[], name: string, roster: readonly Player[], id: string): PlayerGroup[] {
  const trimmed = name.trim();
  if (trimmed === "") throw new Error("saveGroup: a group needs a name");
  if (roster.length === 0) throw new Error(`saveGroup: "${trimmed}" has no players`);
  const existing = groupNamed(groups, trimmed);
  if (existing === undefined) return [...groups, { id, name: trimmed, players: [...roster] }];
  return groups.map((g) => (g.id === existing.id ? { id: g.id, name: trimmed, players: [...roster] } : g));
}

/** Removes the saved group `id`. Throws when it isn't saved, since the picker only offers saved groups. */
export function deleteGroup(groups: readonly PlayerGroup[], id: string): PlayerGroup[] {
  if (!groups.some((g) => g.id === id)) throw new Error(`deleteGroup: no saved group "${id}"`);
  return groups.filter((g) => g.id !== id);
}
