"use client";

/**
 * The ONLY localStorage access in the app. Every getItem/setItem is wrapped in try/catch;
 * unreadable data is kept under the `.corrupt` key and the app starts empty.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { deleteGroup as withoutGroup, saveGroup as withGroup } from "@/lib/encounter/groups";
import { parse, serialize, type Store } from "@/lib/encounter/storage";
import type { Player, PlayerGroup, Tracker } from "@/lib/encounter/types";
import { errorText, log } from "@/lib/log";

export const STORAGE_KEY = "mja.v1.trackers";
export const CORRUPT_KEY = "mja.v1.trackers.corrupt";

function emptyStore(): Store {
  return { version: 1, selectedId: null, trackers: [], groups: [] };
}

function load(): { store: Store; warning: string | null } {
  let text: string | null;
  try {
    text = window.localStorage.getItem(STORAGE_KEY);
  } catch (e) {
    log.error("storage.read_failed", { error: errorText(e) });
    return { store: emptyStore(), warning: "Saved trackers can't be read in this browser. Changes won't be kept." };
  }
  const result = parse(text);
  if (result.ok) return { store: result.store, warning: null };
  try {
    window.localStorage.setItem(CORRUPT_KEY, result.raw);
  } catch (e) {
    // Best effort: the warning below still tells the DM their data wasn't loaded.
    log.error("storage.corrupt_backup_failed", { error: errorText(e) });
  }
  return {
    store: result.empty,
    warning: `Saved trackers were unreadable, so the app started empty. The old data is kept under "${CORRUPT_KEY}".`,
  };
}

export interface UseTrackers {
  loaded: boolean;
  trackers: Tracker[];
  selected: Tracker | null;
  select: (id: string | null) => void;
  upsert: (tracker: Tracker) => void;
  remove: (id: string) => void;
  groups: PlayerGroup[];
  /** Saves `roster` as the group `name`, replacing a group of that name. The caller asks the DM first. */
  saveGroup: (name: string, roster: readonly Player[]) => void;
  deleteGroup: (id: string) => void;
  storageWarning: string | null;
  dismissWarning: () => void;
}

export function useTrackers(): UseTrackers {
  const [store, setStore] = useState<Store>(emptyStore);
  const [loaded, setLoaded] = useState(false);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const skipNextSave = useRef(true);

  useEffect(() => {
    const { store: initial, warning } = load();
    setStore(initial);
    setStorageWarning(warning);
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    // Don't write back what was just loaded (that would overwrite nothing useful, or a corrupt blob's slot).
    if (skipNextSave.current) {
      skipNextSave.current = false;
      return;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, serialize(store));
    } catch (e) {
      log.error("storage.save_failed", { trackers: store.trackers.length, error: errorText(e) });
      setStorageWarning("Couldn't save trackers (storage full or blocked). This session still works, but changes may be lost on reload.");
    }
  }, [store, loaded]);

  const select = useCallback((id: string | null) => setStore((s) => ({ ...s, selectedId: id })), []);

  const upsert = useCallback((tracker: Tracker) => {
    setStore((s) => {
      const exists = s.trackers.some((t) => t.id === tracker.id);
      return {
        ...s,
        trackers: exists ? s.trackers.map((t) => (t.id === tracker.id ? tracker : t)) : [...s.trackers, tracker],
      };
    });
  }, []);

  const remove = useCallback((id: string) => {
    setStore((s) => {
      const trackers = s.trackers.filter((t) => t.id !== id);
      return { ...s, trackers, selectedId: s.selectedId === id ? (trackers[0]?.id ?? null) : s.selectedId };
    });
  }, []);

  const saveGroup = useCallback((name: string, roster: readonly Player[]) => {
    // The id is made outside the updater, so a re-run updater (React Strict Mode) saves the same group.
    const id = crypto.randomUUID();
    setStore((s) => ({ ...s, groups: withGroup(s.groups, name, roster, id) }));
  }, []);

  const deleteGroup = useCallback((id: string) => setStore((s) => ({ ...s, groups: withoutGroup(s.groups, id) })), []);

  const dismissWarning = useCallback(() => setStorageWarning(null), []);

  const selected = store.trackers.find((t) => t.id === store.selectedId) ?? null;
  return { loaded, trackers: store.trackers, selected, select, upsert, remove, groups: store.groups, saveGroup, deleteGroup, storageWarning, dismissWarning };
}
