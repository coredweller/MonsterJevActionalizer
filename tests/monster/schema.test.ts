import { describe, expect, it } from "vitest";
import {
  GeneralMonsterBodySchema,
  LegendaryMonsterBodySchema,
  abilityModifier,
  classify,
  parseMonster,
} from "@/lib/monster/schema";
import { loadMonsterFixture, loadMonsterFixtures } from "../helpers/fixtures";

describe("monster schema", () => {
  it.each(loadMonsterFixtures().map((f) => [f.file, f] as const))("%s parses with the schema classify picks", (_, f) => {
    const kind = classify(f.raw);
    const schema = kind === "legendary" ? LegendaryMonsterBodySchema : GeneralMonsterBodySchema;
    const result = schema.safeParse(f.raw);
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    const parsed = parseMonster(f.raw);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.kind).toBe(kind);
  });

  it("classifies the legendary fixtures as legendary and the rest as general", () => {
    const legendary = loadMonsterFixtures()
      .filter((f) => classify(f.raw) === "legendary")
      .map((f) => f.name);
    expect(legendary.sort()).toEqual(["BriarthornHag", "MaestroDrazzuk", "MirewardenKethra", "Zarielith"]);
  });

  it('accepts Modifier as "+3", 3 or missing, and normalises it to a number', () => {
    const base = loadMonsterFixture("TunnelWasp").raw as Record<string, unknown>;
    const scores = (Modifier: unknown) => ({
      ...base,
      AbilityScores: {
        Strength: Modifier === undefined ? { Score: 16 } : { Score: 16, Modifier },
        Dexterity: { Score: 15, Modifier: "+2" },
        Constitution: { Score: 18, Modifier: 4 },
        Intelligence: { Score: 3 },
        Wisdom: { Score: 12, Modifier: "+1" },
        Charisma: { Score: 5, Modifier: "-3" },
      },
    });
    for (const m of ["+3", 3, undefined]) {
      const r = GeneralMonsterBodySchema.safeParse(scores(m));
      expect(r.success).toBe(true);
      if (!r.success) continue;
      expect(r.data.AbilityScores.Strength.Modifier).toBe(3);
      expect(r.data.AbilityScores.Intelligence.Modifier).toBe(-4);
      expect(r.data.AbilityScores.Charisma.Modifier).toBe(-3);
    }
  });

  it("computes abilityModifier as floor((score - 10) / 2)", () => {
    expect(abilityModifier(10)).toBe(0);
    expect(abilityModifier(11)).toBe(0);
    expect(abilityModifier(9)).toBe(-1);
    expect(abilityModifier(3)).toBe(-4);
    expect(abilityModifier(20)).toBe(5);
  });

  it("does not treat a general body with BonusActions as legendary", () => {
    const raw = { ...(loadMonsterFixture("TunnelWasp").raw as object), BonusActions: { Dash: "Dashes." } };
    expect(classify(raw)).toBe("general");
  });

  it.each([["LegendaryActions"], ["Legendary Actions"], ["Legendary_Actions"], ["LegendaryTraits"], ["LairActions"], ["MythicTrait"]])(
    "classifies a body with %s as legendary",
    (key) => {
      const raw = { ...(loadMonsterFixture("TunnelWasp").raw as object), [key]: {} };
      expect(classify(raw)).toBe("legendary");
    },
  );

  it('fails a strict parse when Level is "5"', () => {
    const raw = { ...(loadMonsterFixture("TunnelWasp").raw as object), Level: "5" };
    expect(GeneralMonsterBodySchema.safeParse(raw).success).toBe(false);
  });
});

/** A general body with every shared field set, built from a fixture so the core fields are real. */
function sharedBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...(loadMonsterFixture("TunnelWasp").raw as object),
    Size: "Large",
    Initiative: "+2 (12)",
    DamageVulnerabilities: "",
    DamageResistances: "Fire",
    DamageImmunities: "",
    ConditionImmunities: "",
    ChallengeRating: "5",
    ProficiencyBonus: "+3",
    BonusActions: { Leap: "The wasp jumps up to 30 feet by spending 10 feet of movement." },
    Reactions: { Parry: "Trigger: The wasp is hit by a melee attack. Response: It adds 2 to its AC." },
    ...overrides,
  };
}

describe("monster schema: general and legendary share every field but the legendary ones", () => {
  it("keeps a general monster's shared fields, BonusActions and Reactions included", () => {
    const r = GeneralMonsterBodySchema.safeParse(sharedBody());
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    if (!r.success) return;
    expect(r.data.BonusActions).toEqual({ Leap: "The wasp jumps up to 30 feet by spending 10 feet of movement." });
    expect(r.data.Reactions).toHaveProperty("Parry");
    expect(r.data.DamageResistances).toBe("Fire");
    expect(r.data.ChallengeRating).toBe("5");
    expect(r.data.Size).toBe("Large");
    expect(r.data.Initiative).toBe("+2 (12)");
  });

  it.each(["Size", "Initiative", "DamageVulnerabilities", "DamageResistances", "DamageImmunities", "ConditionImmunities", "ChallengeRating", "ProficiencyBonus", "BonusActions", "Reactions"])(
    "requires %s on a general monster",
    (key) => {
      const raw = sharedBody();
      delete raw[key];
      expect(GeneralMonsterBodySchema.safeParse(raw).success).toBe(false);
    },
  );

  it.each([["Tiny"], ["Small"], ["Medium"], ["Large"], ["Huge"], ["Gargantuan"], ["Medium or Small"], [""]])("accepts Size %j", (size) => {
    expect(GeneralMonsterBodySchema.safeParse(sharedBody({ Size: size })).success).toBe(true);
  });

  it.each([["large"], ["Big"], ["Medium or"], ["Large beast"]])("rejects Size %j", (size) => {
    expect(GeneralMonsterBodySchema.safeParse(sharedBody({ Size: size })).success).toBe(false);
  });

  it.each([["+5 (15)"], ["-1 (9)"], ["+0 (10)"]])("accepts Initiative %j", (initiative) => {
    expect(GeneralMonsterBodySchema.safeParse(sharedBody({ Initiative: initiative })).success).toBe(true);
  });

  it.each([["+5"], ["5 (15)"], [""], [5]])("rejects Initiative %j", (initiative) => {
    expect(GeneralMonsterBodySchema.safeParse(sharedBody({ Initiative: initiative })).success).toBe(false);
  });

  it.each([["0"], ["1/8"], ["1/4"], ["1/2"], ["1"], ["17"], ["30"], ["31"], ["100"], [""]])("accepts ChallengeRating %j", (cr) => {
    expect(GeneralMonsterBodySchema.safeParse(sharedBody({ ChallengeRating: cr })).success).toBe(true);
  });

  // Decimals are accepted on load, but the normalizer stores them as fractions, so the schema only takes fractions.
  it.each([["0.5"], ["1/3"], ["1.5"], ["Half"], ["-1"]])("rejects ChallengeRating %j", (cr) => {
    expect(GeneralMonsterBodySchema.safeParse(sharedBody({ ChallengeRating: cr })).success).toBe(false);
  });

  it("accepts Level 0 and rejects a negative or fractional Level", () => {
    expect(GeneralMonsterBodySchema.safeParse(sharedBody({ Level: 0 })).success).toBe(true);
    expect(GeneralMonsterBodySchema.safeParse(sharedBody({ Level: -1 })).success).toBe(false);
    expect(GeneralMonsterBodySchema.safeParse(sharedBody({ Level: 0.5 })).success).toBe(false);
  });

  it("requires MythicActions on a legendary monster and keeps its intro and options", () => {
    const legendary = loadMonsterFixture("Zarielith").raw as Record<string, unknown>;
    const mythic = { Description: "If the mythic trait is active, it can use the options below as legendary actions.", Options: { Swipe: "Makes two Claw attacks." } };
    const raw = { ...sharedBody(), ...legendary, Size: "Large", Initiative: "+2 (12)", DamageVulnerabilities: "", MythicActions: mythic };
    const r = LegendaryMonsterBodySchema.safeParse(raw);
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    if (r.success) expect(r.data.MythicActions).toEqual(mythic);
    const { MythicActions: _omitted, ...without } = raw;
    expect(LegendaryMonsterBodySchema.safeParse(without).success).toBe(false);
  });

  it("classifies a body with MythicActions as legendary", () => {
    expect(classify({ ...sharedBody(), MythicActions: { Description: "", Options: {} } })).toBe("legendary");
  });
});
