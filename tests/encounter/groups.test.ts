import { describe, expect, it } from "vitest";
import { deleteGroup, groupNamed, saveGroup } from "@/lib/encounter/groups";
import { PlayerGroupSchema, type Player, type PlayerGroup } from "@/lib/encounter/types";

const ANN: Player = { id: "p1", name: "Ann", role: "melee", class: "Fighter", ac: 18 };
const BO: Player = { id: "p2", name: "Bo", role: "caster", class: "Wizard" };
const DEE: Player = { id: "p4", name: "Dee", role: "ranged", class: "Ranger", ac: 15 };

const WARDENS: PlayerGroup = { id: "g1", name: "The Wardens", players: [ANN, BO] };
const TUESDAY: PlayerGroup = { id: "g2", name: "Tuesday table", players: [DEE] };

describe("saveGroup", () => {
  it("adds a new group with the given id, the name trimmed and the players' ids kept", () => {
    const groups = saveGroup([WARDENS], "  Pregens  ", [ANN, DEE], "g3");
    expect(groups).toEqual([WARDENS, { id: "g3", name: "Pregens", players: [ANN, DEE] }]);
    expect(groups.every((g) => PlayerGroupSchema.safeParse(g).success)).toBe(true);
  });

  it("replaces a group of the same name, ignoring case, keeping its id and place", () => {
    const groups = saveGroup([WARDENS, TUESDAY], "the wardens", [ANN, BO, DEE], "g9");
    expect(groups).toEqual([{ id: "g1", name: "the wardens", players: [ANN, BO, DEE] }, TUESDAY]);
  });

  it("copies the roster, so later edits to it don't reach the group", () => {
    const roster = [ANN];
    const [group] = saveGroup([], "Solo", roster, "g1");
    expect(group?.players).not.toBe(roster);
  });

  it("refuses a blank name", () => {
    expect(() => saveGroup([], "   ", [ANN], "g1")).toThrow(/name/);
  });

  it("refuses an empty party", () => {
    expect(() => saveGroup([], "Nobody", [], "g1")).toThrow(/player/);
  });
});

describe("groupNamed", () => {
  it("finds a group by name, trimmed and ignoring case", () => {
    expect(groupNamed([WARDENS, TUESDAY], " TUESDAY TABLE ")).toBe(TUESDAY);
  });

  it("is undefined when no group has that name", () => {
    expect(groupNamed([WARDENS], "Pregens")).toBeUndefined();
  });
});

describe("deleteGroup", () => {
  it("removes the group with that id and keeps the rest in order", () => {
    expect(deleteGroup([WARDENS, TUESDAY], "g1")).toEqual([TUESDAY]);
  });

  it("throws for an id that isn't saved", () => {
    expect(() => deleteGroup([WARDENS], "missing")).toThrow(/missing/);
  });
});
