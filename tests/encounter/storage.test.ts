import { describe, expect, it } from "vitest";
import { createTracker } from "@/lib/encounter/state";
import { EMPTY_STORE, parse, serialize } from "@/lib/encounter/storage";
import { ability, handReviewed } from "../helpers/reviewed";

const tracker = createTracker(handReviewed("TunnelWasp", [ability({ id: "act_sting", name: "Sting" })]), "t1", "2026-10-03T00:00:00.000Z");

describe("storage", () => {
  it("round-trips a store, saved player groups included, through serialize and parse", () => {
    const groups = [{ id: "g1", name: "The Wardens", players: [{ id: "p1", name: "Ann", role: "melee" as const, class: "Fighter", ac: 18 }] }];
    const store = { version: 1 as const, selectedId: "t1", trackers: [tracker], groups };
    const result = parse(serialize(store));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.store).toEqual(store);
  });

  it("loads an older save without player groups as having none", () => {
    const result = parse(JSON.stringify({ version: 1, selectedId: "t1", trackers: [tracker] }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.store.groups).toEqual([]);
  });

  it("loads an older save's log entry, dropping its turn-level result and Effect, and starting it with no rolls or conditions", () => {
    const oldEntry = {
      round: 1,
      moveBefore: "hold",
      actionId: "act_sting",
      actionName: "Sting",
      targetIds: ["p1"],
      bonusActionId: null,
      bonusActionName: "None",
      moveAfter: "hold",
      result: "downed",
      effect: ["p1"],
      note: "dropped Ann",
      recommended: true,
    };
    const result = parse(JSON.stringify({ version: 1, selectedId: "t1", trackers: [{ ...tracker, log: [oldEntry] }] }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const entry = result.store.trackers[0]?.log[0];
    expect(entry).not.toHaveProperty("result");
    expect(entry).toMatchObject({ actionName: "Sting", note: "dropped Ann", rolls: [], downed: [], conditions: {} });
    expect(entry).not.toHaveProperty("effect");
  });

  it("returns the empty default for a missing value", () => {
    expect(parse(null)).toEqual({ ok: true, store: EMPTY_STORE });
  });

  it.each([
    ["invalid JSON", "{not json"],
    ["a wrong version", JSON.stringify({ version: 2, selectedId: null, trackers: [] })],
    ["schema-invalid data", JSON.stringify({ version: 1, selectedId: null, trackers: [{ id: "x" }] })],
  ])("returns { ok: false, empty, raw } for %s", (_, text) => {
    const result = parse(text);
    expect(result).toEqual({ ok: false, empty: { version: 1, selectedId: null, trackers: [], groups: [] }, raw: text });
  });
});
