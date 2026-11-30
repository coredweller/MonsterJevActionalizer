/**
 * draft.ts: the DM's picks on the recommendation card (T056) and the ApplyChoice built from them.
 * Runs on the spread-party scenario: Wren is down (not targetable), Kell and Iso are clustered,
 * Shatter is a leveled area spell (levels 2–5), Dominate Person has a single legal level (5).
 */
import { describe, expect, it } from "vitest";
import { buildScenario } from "@/fixtures/jev/scenarios";
import { buildClusters } from "@/lib/decide/clusters";
import {
  type Draft,
  allAttacksTo,
  attackCounts,
  attackRows,
  buildChoice,
  chipTargets,
  outOfReach,
  setAttackTarget,
  initialDraft,
  optionKind,
  optionSubtitle,
  pickerTiles,
  rankKeys,
  rankedOptions,
  recommendationProblem,
  runnerUp,
  sameDraft,
  searchRows,
  switchPick,
  targetMode,
  usesTilePicker,
} from "@/lib/decide/draft";
import { rankOptions } from "@/lib/decide/questions";
import type { ActionPick, BlockedRecommendation, Recommendation } from "@/lib/decide/types";
import { apply } from "@/lib/encounter/state";
import type { Condition, Tracker } from "@/lib/encounter/types";
import { type Option, buildLegalOptions } from "@/lib/monster/options";

const { tracker, situation } = buildScenario("spread-party");
const options = buildLegalOptions(tracker.reviewed, tracker.state, situation, tracker.settings.temperament);
const clusters = buildClusters(situation);

function withConditions(conditions: Condition[]): { tracker: Tracker; options: ReturnType<typeof buildLegalOptions> } {
  const held = { ...tracker, state: { ...tracker.state, conditions } };
  return { tracker: held, options: buildLegalOptions(held.reviewed, held.state, situation, held.settings.temperament) };
}

function option(list: readonly Option[], key: string): Option {
  const found = list.find((o) => o.key === key);
  if (!found) throw new Error(`No option ${key}`);
  return found;
}

function recommendation(edit: { action?: ActionPick; bonusAction?: ActionPick } = {}): Recommendation {
  return {
    moveBefore: "hold",
    action: { key: "spell_shatter", targetIds: ["iso", "kell"], clusterId: "cluster_1", slotLevel: 3 },
    bonusAction: { key: "bon_unsettling_words", targetIds: ["bree"], clusterId: "cluster_2" },
    moveAfter: "retreat",
    tactic: "control",
    confidence: "medium",
    probabilities: {},
    nouls: {},
    warnings: [],
    plan: { lead: "", detail: "" },
    targetP: { actions: {}, bonusActions: {} },
    adjustments: [],
    ...edit,
  };
}

const UNPICKED = { key: null, targetIds: [], clusterId: null, slotLevel: null, attackTargets: [] };

describe("initialDraft", () => {
  it("starts from the recommendation, targets in situation order, with no group on the bonus action", () => {
    expect(initialDraft(recommendation(), options, situation)).toEqual({
      moveBefore: "hold",
      action: { key: "spell_shatter", targetIds: ["kell", "iso"], clusterId: "cluster_1", slotLevel: 3, attackTargets: [] },
      bonus: { key: "bon_unsettling_words", targetIds: ["bree"], clusterId: null, slotLevel: null, attackTargets: [] },
      moveAfter: "retreat",
    });
  });

  it("by hand: nothing picked except no bonus action", () => {
    expect(initialDraft(null, options, situation)).toEqual({
      moveBefore: null,
      action: UNPICKED,
      bonus: { ...UNPICKED, key: "none" },
      moveAfter: null,
    });
  });

  it("blocked: no action or bonus action, movement fixed to hold only when code picks it", () => {
    const stunned = withConditions(["stunned"]).options;
    expect(initialDraft(null, stunned, situation)).toEqual({ moveBefore: "hold", action: UNPICKED, bonus: UNPICKED, moveAfter: "hold" });
    const incapacitated = withConditions(["incapacitated"]).options;
    expect(initialDraft(null, incapacitated, situation)).toEqual({ moveBefore: null, action: UNPICKED, bonus: UNPICKED, moveAfter: null });
  });
});

describe("recommendationProblem", () => {
  it("is null when the recommendation fits the local options", () => {
    expect(recommendationProblem(recommendation(), options, clusters, situation)).toBeNull();
  });

  it("names every part that isn't legal now", () => {
    // Grappled: speed 0, so "hold" is the only movement and the recommendation's "retreat" isn't legal.
    const grappled = withConditions(["grappled"]).options;
    const rec = recommendation({
      action: { key: "spell_shatter", targetIds: ["zed"], clusterId: "cluster_9", slotLevel: 1 },
      bonusAction: { key: "bon_gone" },
    });
    expect(recommendationProblem(rec, grappled, clusters, situation)).toBe(
      'not legal now: movement "retreat", action slot level 1, action group "cluster_9", action target zed, bonus action "bon_gone"',
    );
  });

  it("checks a blocked recommendation against the local block", () => {
    const blockedByCode: BlockedRecommendation = { blocked: { reason: "Stunned", movementBy: "code" }, moveBefore: "hold", moveAfter: "hold" };
    expect(recommendationProblem(blockedByCode, withConditions(["stunned"]).options, clusters, situation)).toBeNull();
    expect(recommendationProblem(blockedByCode, withConditions(["incapacitated"]).options, clusters, situation)).toBe(
      "it disagrees about who picks the movement",
    );
    expect(recommendationProblem(blockedByCode, options, clusters, situation)).toBe(
      "it says the monster can't act, but this turn's options say it can",
    );
    expect(recommendationProblem(recommendation(), withConditions(["stunned"]).options, clusters, situation)).toBe(
      "it picks an action, but the monster can't act",
    );
  });
});

describe("switchPick", () => {
  const recommended = initialDraft(recommendation(), options, situation).action;

  it("clears the pick for no selection", () => {
    expect(switchPick(null, options.actions, recommended)).toEqual(UNPICKED);
  });

  it("restores the recommendation's targets, group and slot when switching back to it", () => {
    expect(switchPick("spell_shatter", options.actions, recommended)).toBe(recommended);
  });

  it("starts another option fresh, filling in a slot level only when there is one", () => {
    expect(switchPick("spell_fear", options.actions, recommended)).toEqual({ ...UNPICKED, key: "spell_fear" });
    expect(switchPick("spell_dominate_person", options.actions, recommended)).toEqual({ ...UNPICKED, key: "spell_dominate_person", slotLevel: 5 });
    expect(switchPick("spell_shatter", options.actions, null)).toEqual({ ...UNPICKED, key: "spell_shatter" });
  });
});

describe("targetMode", () => {
  it("aims an area action at a group, an area bonus action at players, and a no-target option at nothing", () => {
    const shatter = option(options.actions, "spell_shatter");
    expect(targetMode(shatter, "action")).toBe("cluster");
    expect(targetMode(shatter, "bonus")).toBe("players");
    expect(targetMode(option(options.actions, "spell_charm_person"), "action")).toBe("players");
    expect(targetMode(option(options.actions, "dash"), "action")).toBe("none");
  });
});

describe("sameDraft", () => {
  it("compares every pick, including target order", () => {
    const a = initialDraft(recommendation(), options, situation);
    expect(sameDraft(a, { ...a })).toBe(true);
    expect(sameDraft(a, { ...a, moveAfter: "hold" })).toBe(false);
    expect(sameDraft(a, { ...a, bonus: { ...a.bonus, targetIds: ["kell"] } })).toBe(false);
    const twoTargets: Draft = { ...a, action: { ...a.action, targetIds: ["kell", "iso"] } };
    expect(sameDraft(twoTargets, { ...a, action: { ...a.action, targetIds: ["iso", "kell"] } })).toBe(false);
  });
});

describe("buildChoice", () => {
  it("lists what is still to pick, in card order", () => {
    expect(buildChoice(initialDraft(null, options, situation), options, clusters, situation, false)).toEqual({
      ok: false,
      missing: ["Move before", "Action", "Move after"],
    });
    const noSlot: Draft = { moveBefore: "hold", action: { ...UNPICKED, key: "spell_shatter" }, bonus: { ...UNPICKED, key: "none" }, moveAfter: "hold" };
    expect(buildChoice(noSlot, options, clusters, situation, false)).toEqual({ ok: false, missing: ["Action slot level"] });
  });

  it("aims an area action at the group's members and logs the group; no bonus action is null", () => {
    const draft: Draft = {
      moveBefore: "closeIn",
      action: { key: "spell_shatter", targetIds: [], clusterId: "cluster_1", slotLevel: 4, attackTargets: [] },
      bonus: { ...UNPICKED, key: "none" },
      moveAfter: "hold",
    };
    expect(buildChoice(draft, options, clusters, situation, true)).toEqual({
      ok: true,
      choice: {
        moveBefore: "closeIn",
        action: { key: "spell_shatter", name: "Shatter", abilityId: "spell_shatter", slotLevel: 4, targetIds: ["kell", "iso"], clusterId: "cluster_1" },
        bonusAction: null,
        moveAfter: "hold",
        situation,
        recommended: true,
      },
    });
  });

  it("allows an area action with no group, players for a bonus action, and any player as a target, downed included (F18)", () => {
    const draft: Draft = {
      moveBefore: "hold",
      action: { key: "spell_shatter", targetIds: [], clusterId: null, slotLevel: 2, attackTargets: [] },
      bonus: { key: "bon_unsettling_words", targetIds: ["wren"], clusterId: null, slotLevel: null, attackTargets: [] },
      moveAfter: "hold",
    };
    const built = buildChoice(draft, options, clusters, situation, false);
    if (!built.ok) throw new Error(`expected a choice, missing ${built.missing.join(", ")}`);
    expect(built.choice.action).toEqual({ key: "spell_shatter", name: "Shatter", abilityId: "spell_shatter", slotLevel: 2, targetIds: [] });
    expect(built.choice.bonusAction).toEqual({ key: "bon_unsettling_words", name: "Unsettling Words", abilityId: "bon_unsettling_words", targetIds: ["wren"] });
  });

  it("gives a basic action no ability and no targets", () => {
    const draft: Draft = { moveBefore: "hold", action: { ...UNPICKED, key: "dash", targetIds: ["kell"] }, bonus: { ...UNPICKED, key: "none" }, moveAfter: "hold" };
    const built = buildChoice(draft, options, clusters, situation, false);
    if (!built.ok) throw new Error("expected a choice");
    expect(built.choice.action).toEqual({ key: "dash", name: "Dash", abilityId: null, targetIds: [] });
  });

  it("throws on a key that isn't a legal option", () => {
    const draft: Draft = { moveBefore: "hold", action: { ...UNPICKED, key: "act_gone" }, bonus: { ...UNPICKED, key: "none" }, moveAfter: "hold" };
    expect(() => buildChoice(draft, options, clusters, situation, false)).toThrow('"act_gone" is not a legal action');
  });

  it("blocked: needs only the movement, and builds no action or bonus action", () => {
    const incapacitated = withConditions(["incapacitated"]).options;
    const start = initialDraft(null, incapacitated, situation);
    expect(buildChoice(start, incapacitated, clusters, situation, false)).toEqual({ ok: false, missing: ["Move before", "Move after"] });
    const built = buildChoice({ ...start, moveBefore: "retreat", moveAfter: "takeCover" }, incapacitated, clusters, situation, false);
    expect(built).toEqual({
      ok: true,
      choice: { moveBefore: "retreat", action: null, bonusAction: null, moveAfter: "takeCover", situation, recommended: false },
    });
  });

  it("builds a choice apply accepts, spending the picked slot", () => {
    const draft: Draft = {
      moveBefore: "hold",
      action: { key: "spell_shatter", targetIds: [], clusterId: "cluster_1", slotLevel: 5, attackTargets: [] },
      bonus: { ...UNPICKED, key: "none" },
      moveAfter: "hold",
    };
    const built = buildChoice(draft, options, clusters, situation, false);
    if (!built.ok) throw new Error("expected a choice");
    const after = apply(tracker, built.choice);
    expect(after.log).toHaveLength(tracker.log.length + 1);
    expect(after.log.at(-1)).toMatchObject({ actionId: "spell_shatter", slotLevel: 5, clusterId: "cluster_1", recommended: false });
  });
});

describe('Multiattack targets per attack (PLAN.md "Multiattack targets")', () => {
  // The scenario's Multiattack is Maestro's Blade ×2, reach 5 ft: Kell and Iso can be reached after moving, Wren and Bree can't.
  const multiattack = option(options.actions, "act_multiattack");
  const recommendIso = recommendation({ action: { key: "act_multiattack", targetIds: ["iso"] } });
  const start = initialDraft(recommendIso, options, situation);
  const draftWith = (attackTargets: (string | null)[]): Draft => ({ ...start, action: { ...start.action, attackTargets } });

  it("aims a parsed Multiattack attack by attack, an unparsed one at players", () => {
    expect(targetMode(multiattack, "action")).toBe("attacks");
    const { attacks: _parsed, ...unparsed } = multiattack;
    expect(targetMode(unparsed, "action")).toBe("players");
  });

  it("spells out each attack, numbering a repeated name, with that attack's own range", () => {
    expect(attackRows(multiattack)).toEqual([
      {
        abilityId: "act_maestro_s_blade",
        name: "Maestro's Blade",
        label: "Maestro's Blade 1",
        summary: expect.any(String),
        range: multiattack.attacks?.[0]?.range,
      },
      {
        abilityId: "act_maestro_s_blade",
        name: "Maestro's Blade",
        label: "Maestro's Blade 2",
        summary: expect.any(String),
        range: multiattack.attacks?.[0]?.range,
      },
    ]);
    const scorpionLike: Option = {
      ...multiattack,
      attacks: [
        { abilityId: "act_claw", name: "Claw", count: 2, summary: "", range: { kind: "noTarget" } },
        { abilityId: "act_sting", name: "Sting", count: 1, summary: "", range: { kind: "noTarget" } },
      ],
    };
    expect(attackRows(scorpionLike).map((r) => r.label)).toEqual(["Claw 1", "Claw 2", "Sting"]);
    expect(attackRows(option(options.actions, "spell_shatter"))).toEqual([]);
  });

  it("starts every attack on the recommended target; by hand, on nobody", () => {
    expect(start.action.attackTargets).toEqual(["iso", "iso"]);
    expect(switchPick("act_multiattack", options.actions, null).attackTargets).toEqual([null, null]);
    expect(switchPick("act_multiattack", options.actions, start.action)).toBe(start.action);
  });

  it("sets one attack's target, or every attack's", () => {
    const split = setAttackTarget(start.action, 1, "kell");
    expect(split.attackTargets).toEqual(["iso", "kell"]);
    expect(setAttackTarget(split, 0, null).attackTargets).toEqual([null, "kell"]);
    expect(allAttacksTo(split, "iso").attackTargets).toEqual(["iso", "iso"]);
    expect(() => setAttackTarget(split, 2, "kell")).toThrow("attack 2");
  });

  it("counts attacks per player for the pills, in situation order, leaving out attacks with no target", () => {
    expect(attackCounts(["iso", "kell", "iso", null], situation)).toEqual([
      { playerId: "kell", count: 1 },
      { playerId: "iso", count: 2 },
    ]);
    expect(attackCounts([null, null], situation)).toEqual([]);
  });

  it("an attack can't reach a player it can't hit this turn, even after moving", () => {
    const [blade] = attackRows(multiattack);
    if (!blade) throw new Error("expected an attack row");
    expect(["wren", "kell", "iso", "bree"].map((id) => outOfReach(blade.range, id))).toEqual([true, false, false, true]);
    expect(outOfReach({ kind: "unknown", possibleTargetIds: ["kell"] }, "bree")).toBe(true);
    expect(outOfReach({ kind: "unknown", possibleTargetIds: ["kell"] }, "kell")).toBe(false);
    expect(outOfReach({ kind: "noTarget" }, "kell")).toBe(false);
  });

  it("a split differs from the recommendation; putting every attack back doesn't", () => {
    expect(sameDraft(start, draftWith(["iso", "kell"]))).toBe(false);
    expect(sameDraft(start, draftWith(["iso", "iso"]))).toBe(true);
  });

  it("builds each attack's target, and the distinct players hit as targetIds, out-of-reach and unaimed attacks allowed", () => {
    const built = buildChoice(draftWith(["bree", null]), options, clusters, situation, false);
    if (!built.ok) throw new Error(`expected a choice, missing ${built.missing.join(", ")}`);
    expect(built.choice.action).toEqual({
      key: "act_multiattack",
      name: "Multiattack",
      abilityId: "act_multiattack",
      targetIds: ["bree"],
      attackTargets: [
        { abilityId: "act_maestro_s_blade", name: "Maestro's Blade", targetId: "bree" },
        { abilityId: "act_maestro_s_blade", name: "Maestro's Blade", targetId: null },
      ],
    });
    const twoPlayers = buildChoice(draftWith(["iso", "kell"]), options, clusters, situation, false);
    if (!twoPlayers.ok) throw new Error("expected a choice");
    expect(twoPlayers.choice.action?.targetIds).toEqual(["kell", "iso"]);
    expect(
      apply(tracker, twoPlayers.choice)
        .log.at(-1)
        ?.attackTargets?.map((a) => a.targetId),
    ).toEqual(["iso", "kell"]);
  });
});

describe("chipTargets: tapping a target chip", () => {
  const charm = option(options.actions, "spell_charm_person");
  const shatter = option(options.actions, "spell_shatter");

  it("replaces the target of a single-target option, or clears it", () => {
    expect(charm.singleTarget).toBe(true);
    expect(chipTargets(charm, ["kell"], "iso", true, situation)).toEqual(["iso"]);
    expect(chipTargets(charm, ["kell"], "kell", false, situation)).toEqual([]);
  });

  it("adds or removes a player for any other option, in situation order", () => {
    expect(shatter.singleTarget).toBe(false);
    expect(chipTargets(shatter, ["iso"], "kell", true, situation)).toEqual(["kell", "iso"]);
    expect(chipTargets(shatter, ["kell", "iso"], "kell", false, situation)).toEqual(["iso"]);
  });
});

describe("rankKeys and runnerUp", () => {
  const keys = ["hold", "closeIn", "reachOther", "retreat", "takeCover"];
  const dist = { hold: 0.39, closeIn: 0.2, reachOther: 0.39, retreat: 0.02 };

  it("ranks most probable first, ties in legal order, a missing key as 0", () => {
    expect(rankKeys(keys, dist)).toEqual([
      { key: "hold", p: 0.39 },
      { key: "reachOther", p: 0.39 },
      { key: "closeIn", p: 0.2 },
      { key: "retreat", p: 0.02 },
      { key: "takeCover", p: 0 },
    ]);
  });

  it("the runner-up is the most probable key other than the pick, never a zero", () => {
    expect(runnerUp(keys, dist, "hold")).toEqual({ key: "reachOther", p: 0.39 });
    expect(runnerUp(keys, dist, "reachOther")).toEqual({ key: "hold", p: 0.39 });
    expect(runnerUp(["none", "bon_x"], { none: 1, bon_x: 0 }, "none")).toBeNull();
    expect(runnerUp(["none"], { none: 1 }, "none")).toBeNull();
  });
});

describe("action picker: tiles and search", () => {
  const { abilities } = tracker.reviewed;
  const actions = options.actions;
  const keys = (list: readonly Option[]) => list.map((o) => o.key);
  const dist = {
    spell_dominate_person: 0.31,
    spell_hypnotic_pattern: 0.18,
    act_multiattack: 0.14,
    spell_fear: 0.09,
    act_discordant_strike: 0.07,
    spell_shatter: 0.05,
    spell_greater_invisibility: 0.04,
    act_maestro_s_blade: 0.03,
    spell_vicious_mockery: 0.03,
    spell_suggestion: 0.02,
    spell_dominate_beast: 0.01,
    disengage: 0.01,
  };
  const ranked = rankedOptions(actions, dist, abilities);

  it("uses tiles only for more than 10 options", () => {
    expect(actions).toHaveLength(20);
    expect(usesTilePicker(actions)).toBe(true);
    expect(usesTilePicker(actions.slice(0, 10))).toBe(false);
    expect(usesTilePicker(actions.slice(0, 11))).toBe(true);
  });

  it("ranks by probability, else by code ranking", () => {
    expect(keys(ranked).slice(0, 4)).toEqual(["spell_dominate_person", "spell_hypnotic_pattern", "act_multiattack", "spell_fear"]);
    expect(ranked).toHaveLength(20);
    expect(keys(rankedOptions(actions, undefined, abilities))).toEqual(keys(rankOptions(actions, abilities)));
  });

  it("tiles: the recommended pick first, then the likeliest others", () => {
    expect(keys(pickerTiles(ranked, null))).toEqual(["spell_dominate_person", "spell_hypnotic_pattern", "act_multiattack"]);
    expect(keys(pickerTiles(ranked, "act_multiattack"))).toEqual(["act_multiattack", "spell_dominate_person", "spell_hypnotic_pattern"]);
    // A recommendation from low in the list (e.g. the retreat rule picking Disengage) still gets a tile.
    expect(keys(pickerTiles(ranked, "disengage"))).toEqual(["disengage", "spell_dominate_person", "spell_hypnotic_pattern"]);
  });

  it("kinds: spells, basic actions, other abilities", () => {
    expect(optionKind(option(actions, "spell_vicious_mockery"), abilities)).toBe("spell");
    expect(optionKind(option(actions, "spell_dominate_person"), abilities)).toBe("spell");
    expect(optionKind(option(actions, "dash"), abilities)).toBe("basic");
    expect(optionKind(option(actions, "act_multiattack"), abilities)).toBe("ability");
  });

  it("subtitles: spell level and concentration, cantrip, limited uses, basic action", () => {
    expect(optionSubtitle(option(actions, "spell_dominate_person"), abilities)).toBe("Spell · 5th level · concentration");
    expect(optionSubtitle(option(actions, "spell_shatter"), abilities)).toBe("Spell · 2nd level");
    expect(optionSubtitle(option(actions, "spell_vicious_mockery"), abilities)).toBe("Cantrip");
    expect(optionSubtitle(option(actions, "act_discordant_strike"), abilities)).toBe("Recharge 5–6");
    expect(optionSubtitle(option(actions, "act_multiattack"), abilities)).toBe("At will");
    expect(optionSubtitle(option(actions, "dash"), abilities)).toBe("Basic action");
  });

  it("search with no query or kind: the next likeliest after the tiles", () => {
    const tiles = pickerTiles(ranked, null);
    expect(keys(searchRows(ranked, tiles, "", null, abilities))).toEqual([
      "spell_fear",
      "act_discordant_strike",
      "spell_shatter",
      "spell_greater_invisibility",
      "act_maestro_s_blade",
    ]);
  });

  it("search by name covers every option, tiles too, ignoring case and spaces", () => {
    const tiles = pickerTiles(ranked, null);
    expect(keys(searchRows(ranked, tiles, " DOM ", null, abilities))).toEqual(["spell_dominate_person", "spell_dominate_beast"]);
    expect(searchRows(ranked, tiles, "zzz", null, abilities)).toEqual([]);
  });

  it("search by kind, alone or with a name", () => {
    const tiles = pickerTiles(ranked, null);
    expect(searchRows(ranked, tiles, "", "all", abilities)).toHaveLength(20);
    expect(searchRows(ranked, tiles, "", "spell", abilities)).toHaveLength(12);
    expect(keys(searchRows(ranked, tiles, "", "basic", abilities))).toEqual(["disengage", "dash", "dodge", "hide", "help"]);
    expect(keys(searchRows(ranked, tiles, "dis", "basic", abilities))).toEqual(["disengage"]);
  });
});
