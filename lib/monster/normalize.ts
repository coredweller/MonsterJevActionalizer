/**
 * Template-drift detection and auto-fixes (PLAN.md "Validation and fixing"). Pure: shared by
 * the fix screen and `npm run check:monsters`.
 *
 * Every fix is a recorded Change with a stable id (`<kind>:<path>`). Reverting a change re-runs
 * the normalizer on the original input with that id skipped, so the other fixes stay applied.
 * Nothing is added that isn't in the source except blank defaults and values derived by rule
 * (proficiency bonus from CR, modifier from score, initiative from Dexterity). Unknown keys are
 * kept and listed. General and legendary monsters get exactly the same treatment for the fields
 * they share; only the legendary-only fields depend on the kind.
 */
import type { ZodIssue } from "zod";
import { CHALLENGE_RATING, GeneralMonsterBodySchema, LegendaryMonsterBodySchema, abilityModifier, classify, type MonsterKind } from "./schema";

export const CHANGE_KINDS = [
  "fill-default",
  "coerce-number",
  "compute-modifier",
  "compute-initiative",
  "rename-key",
  "wrap-legendary-actions",
  "fill-cr",
  "coerce-cr",
  "derive-pb",
  "flag-unknown-key",
  "move-to-notes",
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface Change {
  id: string;
  kind: ChangeKind;
  path: string[];
  before: unknown;
  after: unknown;
  message: string;
}

export interface FieldError {
  path: string[];
  message: string;
  /** For type errors: the type zod expected ("number", "string", "object", …). */
  expected?: string;
}

export interface NormalizeOptions {
  /** Used to read the CR from `<Name>.CR<n>.<edition>.json`. */
  filename?: string;
  /** CR supplied by the DM when the filename has none. */
  cr?: string;
  /** Change ids the DM reverted. */
  skip?: string[];
  /** Unknown-key paths the DM asked to move into Notes. */
  moveToNotes?: string[][];
}

export interface NormalizeResult {
  input: unknown;
  options: NormalizeOptions;
  fixed: unknown;
  kind: MonsterKind;
  changes: Change[];
  errors: FieldError[];
  unknownKeys: string[][];
  needsCr: boolean;
  /** Why the filename's CR couldn't be read (e.g. `CR0.5`), shown when the DM is asked for the CR. */
  crProblem: string | null;
}

/** Every monster has these, general or legendary. */
const SHARED_KEYS = [
  "CharacterName",
  "Level",
  "Race",
  "Class",
  "Alignment",
  "HP",
  "AC",
  "Speed",
  "Size",
  "Initiative",
  "AbilityScores",
  "SavingThrows",
  "Skills",
  "Senses",
  "Languages",
  "DamageVulnerabilities",
  "DamageResistances",
  "DamageImmunities",
  "ConditionImmunities",
  "ChallengeRating",
  "ProficiencyBonus",
  "SpecialTraits",
  "Actions",
  "BonusActions",
  "Reactions",
  "Equipment",
  "Notes",
] as const;

const LEGENDARY_ONLY_KEYS = ["LegendaryTraits", "LegendaryActions", "MythicTrait", "MythicActions", "LairActions", "RegionalEffects"] as const;

const ABILITY_NAMES = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"] as const;
const EQUIPMENT_KEYS = ["Armor", "Weapons", "Other"] as const;

/**
 * Blank defaults filled when a key is missing. Core values (name, HP, AC, Level, Speed, scores) are
 * never filled; CR, PB and Initiative are filled from the filename or by rule, further down.
 */
const SHARED_DEFAULTS: Record<string, () => unknown> = {
  Race: () => "",
  Size: () => "",
  Class: () => "",
  Alignment: () => "",
  SavingThrows: () => ({}),
  Skills: () => ({}),
  Senses: () => "",
  Languages: () => "",
  DamageVulnerabilities: () => "",
  DamageResistances: () => "",
  DamageImmunities: () => "",
  ConditionImmunities: () => "",
  SpecialTraits: () => ({}),
  Actions: () => ({}),
  BonusActions: () => ({}),
  Reactions: () => ({}),
  Equipment: () => ({ Armor: "", Weapons: "", Other: "" }),
  Notes: () => "",
};

/** Never includes LegendaryTraits' template "Legendary Resistance (3/Day)": Legendary Resistance is never invented. */
const LEGENDARY_DEFAULTS: Record<string, () => unknown> = {
  LegendaryTraits: () => ({}),
  LairActions: () => ({}),
  RegionalEffects: () => [],
  MythicTrait: () => ({ Name: "", Description: "" }),
  MythicActions: () => ({ Description: "", Options: {} }),
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function withPluralVariants(canonical: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of canonical) {
    const n = norm(key);
    out[n] = key;
    if (n.endsWith("ies")) out[`${n.slice(0, -3)}y`] = key;
    else if (n.endsWith("s")) out[n.slice(0, -1)] = key;
    else out[`${n}s`] = key;
  }
  return out;
}

/** Near-miss key → canonical key, compared after lowercasing and dropping spaces, underscores and hyphens. */
export const ALIASES = {
  topLevel: {
    ...withPluralVariants([...SHARED_KEYS, ...LEGENDARY_ONLY_KEYS]),
    name: "CharacterName",
    hitpoints: "HP",
    armorclass: "AC",
    abilities: "AbilityScores",
    stats: "AbilityScores",
    saves: "SavingThrows",
    traits: "SpecialTraits",
    challenge: "ChallengeRating",
    cr: "ChallengeRating",
    pb: "ProficiencyBonus",
    proficiency: "ProficiencyBonus",
  } as Record<string, string>,
  equipment: { ...withPluralVariants(EQUIPMENT_KEYS), armour: "Armor", armours: "Armor" } as Record<string, string>,
  abilityScores: {
    ...withPluralVariants(ABILITY_NAMES),
    str: "Strength",
    dex: "Dexterity",
    con: "Constitution",
    int: "Intelligence",
    wis: "Wisdom",
    cha: "Charisma",
  } as Record<string, string>,
  abilityScore: { score: "Score", modifier: "Modifier", mod: "Modifier" } as Record<string, string>,
};

/** Standard proficiency bonus by CR: [highest CR in band, bonus]. */
export const PB_BY_CR: ReadonlyArray<readonly [number, number]> = [
  [4, 2],
  [8, 3],
  [12, 4],
  [16, 5],
  [20, 6],
  [24, 7],
  [28, 8],
  [30, 9],
];

function crValue(cr: string): number | undefined {
  const t = cr.trim();
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(t);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : undefined;
}

export function proficiencyBonusForCr(cr: string): number | undefined {
  const v = crValue(cr);
  if (v === undefined) return undefined;
  // Past the book table (CR 30), continue its pattern: +1 every 4 CR.
  return PB_BY_CR.find(([max]) => v <= max)?.[1] ?? Math.ceil(v / 4) + 1;
}

const DECIMAL_FRACTIONS: Record<string, string> = { "0.5": "1/2", "0.25": "1/4", "0.125": "1/8" };

/** A CR as it's stored: "1/2" for 0.5, ".5" or "0.5"; "5" for 5 or "05". Undefined if it isn't a CR. */
export function canonicalCr(value: unknown): string | undefined {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : undefined;
  if (text === undefined) return undefined;
  if (/^\d+$/.test(text)) return String(Number(text));
  const decimal = DECIMAL_FRACTIONS[text.startsWith(".") ? `0${text}` : text];
  if (decimal !== undefined) return decimal;
  return text !== "" && CHALLENGE_RATING.test(text) ? text : undefined;
}

/** `/` can't go in a filename, so fractional CRs are spelled as words. */
const FILENAME_FRACTIONS: Record<string, string> = { eighth: "1/8", quarter: "1/4", half: "1/2" };

/**
 * The CR part of `<Name>.CR<n>.<edition>.json`: `CR0`…`CR30`, `CREighth`, `CRQuarter` or `CRHalf`.
 * Anything else after `.CR` is a problem to report, never a CR to guess (`CR0.5` is not CR 0).
 */
export function crFromFilename(filename: string | undefined): { cr: string } | { problem: string } | undefined {
  if (!filename || !/\.CR/i.test(filename)) return undefined;
  const token = /\.CR(.+?)\.(?:(?:2014|2024)\.)?json$/i.exec(filename)?.[1] ?? "";
  const cr = FILENAME_FRACTIONS[token.toLowerCase()] ?? canonicalCr(token);
  if (cr !== undefined) return { cr };
  return {
    problem: `The filename's CR "${token}" isn't one this app reads. Use a whole number (CR5), CREighth, CRQuarter or CRHalf, e.g. Wolf.CRQuarter.2024.json.`,
  };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const isNumericString = (v: unknown): v is string => typeof v === "string" && /^\s*-?\d+\s*$/.test(v);
const signed = (n: number) => (n >= 0 ? `+${n}` : String(n));
/** The ability's printed modifier ("+2" or 2), else the one its score gives. */
function statedModifier(score: Obj): number | undefined {
  const m = score.Modifier;
  if (typeof m === "number" && Number.isInteger(m)) return m;
  if (typeof m === "string" && /^[+-]?\d+$/.test(m.trim())) return Number(m.trim());
  return typeof score.Score === "number" ? abilityModifier(score.Score) : undefined;
}
const preview = (v: unknown) => (typeof v === "string" ? `"${v}"` : JSON.stringify(v));

/** Rename a key in place, keeping its position. */
function renameKey(obj: Obj, from: string, to: string): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(obj)) out[k === from ? to : k] = v;
  return out;
}

class Recorder {
  readonly changes: Change[] = [];
  constructor(private readonly skip: ReadonlySet<string>) {}

  /** Records and applies a change unless the DM reverted it. Returns whether it was applied. */
  apply(kind: ChangeKind, path: string[], before: unknown, after: unknown, message: string, mutate: () => void): boolean {
    const id = `${kind}:${path.join("/")}`;
    if (this.skip.has(id)) return false;
    mutate();
    this.changes.push({ id, kind, path, before, after, message });
    return true;
  }
}

function renameAliases(obj: Obj, table: Record<string, string>, canonical: readonly string[], parentPath: string[], rec: Recorder): Obj {
  let out = obj;
  for (const key of Object.keys(obj)) {
    if (canonical.includes(key)) continue;
    const target = table[norm(key)];
    if (!target || target in out) continue;
    rec.apply("rename-key", [...parentPath, key], key, target, `Renamed "${[...parentPath, key].join(".")}" to "${target}".`, () => {
      out = renameKey(out, key, target);
    });
  }
  return out;
}

function errorsFor(kind: MonsterKind, body: unknown): FieldError[] {
  const schema = kind === "legendary" ? LegendaryMonsterBodySchema : GeneralMonsterBodySchema;
  const result = schema.safeParse(body);
  return result.success
    ? []
    : result.error.issues.map((i: ZodIssue) => ({
        path: i.path.map(String),
        message: i.message,
        ...(i.code === "invalid_type" ? { expected: String(i.expected) } : {}),
      }));
}

export function normalize(input: unknown, options: NormalizeOptions = {}): NormalizeResult {
  const base = { input, options };
  if (!isObj(input)) {
    return {
      ...base,
      fixed: input,
      kind: "general",
      changes: [],
      errors: [{ path: [], message: "A monster must be a JSON object." }],
      unknownKeys: [],
      needsCr: false,
      crProblem: null,
    };
  }

  const rec = new Recorder(new Set(options.skip ?? []));
  let b: Obj = structuredClone(input);

  // 1. Rename near-miss keys.
  b = renameAliases(b, ALIASES.topLevel, [...SHARED_KEYS, ...LEGENDARY_ONLY_KEYS], [], rec);
  if (isObj(b.Equipment)) b.Equipment = renameAliases(b.Equipment, ALIASES.equipment, EQUIPMENT_KEYS, ["Equipment"], rec);
  if (isObj(b.AbilityScores)) {
    const scores = renameAliases(b.AbilityScores, ALIASES.abilityScores, ABILITY_NAMES, ["AbilityScores"], rec);
    for (const name of ABILITY_NAMES) {
      const s = scores[name];
      if (isObj(s)) scores[name] = renameAliases(s, ALIASES.abilityScore, ["Score", "Modifier"], ["AbilityScores", name], rec);
    }
    b.AbilityScores = scores;
  }

  const kind = classify(b);

  // 2. Wrap a flat legendary-actions map, keeping the real action names as Options.
  if (kind === "legendary" && isObj(b.LegendaryActions) && !("Options" in b.LegendaryActions)) {
    const flat = b.LegendaryActions;
    const usesKey = Object.keys(flat).find((k) => ["legendaryactionuses", "uses"].includes(norm(k)));
    const uses = usesKey !== undefined ? String(flat[usesKey]) : "3";
    const options: Obj = {};
    for (const [k, v] of Object.entries(flat)) if (k !== usesKey) options[k] = v;
    const wrapped = { "Legendary Action Uses": uses, Options: options };
    rec.apply(
      "wrap-legendary-actions",
      ["LegendaryActions"],
      flat,
      wrapped,
      `Wrapped the legendary actions as { "Legendary Action Uses": "${uses}", Options } (${Object.keys(options).length} options).`,
      () => {
        b.LegendaryActions = wrapped;
      },
    );
  }

  // 3. Fill missing keys with blank defaults: the shared ones on every monster, the legendary ones too when legendary.
  const defaults = kind === "legendary" ? { ...SHARED_DEFAULTS, ...LEGENDARY_DEFAULTS } : SHARED_DEFAULTS;
  for (const [key, make] of Object.entries(defaults)) {
    if (key === "Equipment" && isObj(b.Equipment)) {
      const equipment = b.Equipment;
      const missing = EQUIPMENT_KEYS.filter((k) => !(k in equipment));
      if (missing.length === 0) continue;
      const after = { ...equipment, ...Object.fromEntries(missing.map((k) => [k, ""])) };
      rec.apply("fill-default", ["Equipment"], equipment, after, `Filled blank Equipment.${missing.join(", Equipment.")}.`, () => {
        b.Equipment = after;
      });
      continue;
    }
    if (key in b) continue;
    const value = make();
    rec.apply("fill-default", [key], undefined, value, `Added missing ${key} as ${preview(value)}.`, () => {
      b[key] = value;
    });
  }

  // 4. Challenge rating and proficiency bonus, the same for both kinds.
  let needsCr = false;
  let crProblem: string | null = null;
  if (!("ChallengeRating" in b)) {
    const fromFilename = crFromFilename(options.filename);
    if (fromFilename && "problem" in fromFilename) crProblem = fromFilename.problem;
    const cr = options.cr ?? (fromFilename && "cr" in fromFilename ? fromFilename.cr : undefined);
    if (cr === undefined) needsCr = true;
    else
      rec.apply("fill-cr", ["ChallengeRating"], undefined, cr, `Set ChallengeRating to "${cr}" from ${options.cr ? "the CR you entered" : "the filename"}.`, () => {
        b.ChallengeRating = cr;
      });
  }
  const writtenCr = b.ChallengeRating;
  const storedCr = canonicalCr(writtenCr);
  if (writtenCr !== storedCr && storedCr !== undefined)
    rec.apply("coerce-cr", ["ChallengeRating"], writtenCr, storedCr, `Changed ChallengeRating from ${preview(writtenCr)} to "${storedCr}".`, () => {
      b.ChallengeRating = storedCr;
    });
  if (!("ProficiencyBonus" in b) && typeof b.ChallengeRating === "string") {
    const pb = proficiencyBonusForCr(b.ChallengeRating);
    if (pb !== undefined)
      rec.apply("derive-pb", ["ProficiencyBonus"], undefined, signed(pb), `Set ProficiencyBonus to "${signed(pb)}" from CR ${b.ChallengeRating}.`, () => {
        b.ProficiencyBonus = signed(pb);
      });
    else if (b.ChallengeRating === "")
      rec.apply("fill-default", ["ProficiencyBonus"], undefined, "", `Added missing ProficiencyBonus as "" (no CR given).`, () => {
        b.ProficiencyBonus = "";
      });
  }

  // 5. Coerce numeric strings.
  for (const key of ["Level", "AC"]) {
    const v = b[key];
    if (isNumericString(v))
      rec.apply("coerce-number", [key], v, Number(v), `Changed ${key} from "${v}" to the number ${Number(v)}.`, () => {
        b[key] = Number(v);
      });
  }
  if (isObj(b.AbilityScores)) {
    const scores = b.AbilityScores;
    for (const name of ABILITY_NAMES) {
      const s = scores[name];
      if (!isObj(s) || !isNumericString(s.Score)) continue;
      const v = s.Score;
      rec.apply("coerce-number", ["AbilityScores", name, "Score"], v, Number(v), `Changed ${name} score from "${v}" to the number ${Number(v)}.`, () => {
        scores[name] = { ...s, Score: Number(v) };
      });
    }

    // 6. Compute missing modifiers from scores.
    for (const name of ABILITY_NAMES) {
      const s = scores[name];
      if (!isObj(s) || typeof s.Score !== "number" || s.Modifier !== undefined) continue;
      const mod = signed(abilityModifier(s.Score));
      rec.apply("compute-modifier", ["AbilityScores", name, "Modifier"], undefined, mod, `Computed ${name} modifier ${mod} from score ${s.Score}.`, () => {
        scores[name] = { ...s, Modifier: mod };
      });
    }
  }

  // 7. Initiative from the Dexterity modifier: the 2014 rule, since 2014 stat blocks don't print it.
  // A 2024 stat block prints its own (sometimes with PB added), which is kept as it is.
  if (!("Initiative" in b) && isObj(b.AbilityScores) && isObj(b.AbilityScores.Dexterity)) {
    const mod = statedModifier(b.AbilityScores.Dexterity);
    if (mod !== undefined) {
      const initiative = `${signed(mod)} (${10 + mod})`;
      rec.apply("compute-initiative", ["Initiative"], undefined, initiative, `Computed Initiative ${initiative} from the Dexterity modifier.`, () => {
        b.Initiative = initiative;
      });
    }
  }

  // 8. Move unknown keys into Notes, only where the DM asked.
  for (const path of options.moveToNotes ?? []) {
    const parent = path.length === 1 ? b : isObj(b[path[0]]) ? (b[path[0]] as Obj) : undefined;
    const key = path[path.length - 1];
    if (!parent || !(key in parent) || path.length > 2) continue;
    const value = parent[key];
    const line = `${path.join(".")}: ${typeof value === "string" ? value : JSON.stringify(value)}`;
    rec.apply("move-to-notes", path, value, line, `Moved unknown key "${path.join(".")}" into Notes.`, () => {
      delete parent[key];
      b.Notes = typeof b.Notes === "string" && b.Notes.length > 0 ? `${b.Notes}\n${line}` : line;
    });
  }

  // 9. Flag unknown keys (kept as-is).
  const allowed: readonly string[] = kind === "legendary" ? [...SHARED_KEYS, ...LEGENDARY_ONLY_KEYS] : SHARED_KEYS;
  const unknownKeys: string[][] = Object.keys(b)
    .filter((k) => !allowed.includes(k))
    .map((k) => [k]);
  if (isObj(b.Equipment))
    for (const k of Object.keys(b.Equipment)) if (!(EQUIPMENT_KEYS as readonly string[]).includes(k)) unknownKeys.push(["Equipment", k]);

  return { ...base, fixed: b, kind, changes: rec.changes, errors: errorsFor(kind, b), unknownKeys, needsCr, crProblem };
}

/** Undo one change: re-run on the original input with it skipped; every other change stays applied. */
export function revert(result: NormalizeResult, changeId: string): NormalizeResult {
  const skip = [...new Set([...(result.options.skip ?? []), changeId])];
  return normalize(result.input, { ...result.options, skip });
}

/** Move an unknown key into Notes as "<key>: <value>". Only ever done on the DM's request. */
export function moveUnknownToNotes(result: NormalizeResult, path: string[]): NormalizeResult {
  return normalize(result.input, { ...result.options, moveToNotes: [...(result.options.moveToNotes ?? []), path] });
}

/** Undo a revert. */
export function reapply(result: NormalizeResult, changeId: string): NormalizeResult {
  return normalize(result.input, { ...result.options, skip: (result.options.skip ?? []).filter((id) => id !== changeId) });
}

/**
 * The DM's inline edit of a field in the fixed monster. The edit goes into the original input
 * (mapping renamed keys back to their source spelling) so every recorded change stays revertible.
 */
export function editField(result: NormalizeResult, path: string[], value: unknown): NormalizeResult {
  if (!isObj(result.input) || path.length === 0) return result;
  const renames = result.changes.filter((c) => c.kind === "rename-key");
  const inputPath = path.map((seg, i) => {
    const parent = path.slice(0, i);
    const rename = renames.find((c) => c.after === seg && c.path.length === i + 1 && c.path.slice(0, i).join("/") === parent.join("/"));
    return rename ? String(rename.before) : seg;
  });
  const input: Obj = structuredClone(result.input);
  let node: Obj = input;
  for (const seg of inputPath.slice(0, -1)) {
    if (!isObj(node[seg])) node[seg] = {};
    node = node[seg] as Obj;
  }
  node[inputPath[inputPath.length - 1]] = value;
  return normalize(input, result.options);
}

/**
 * A monster saved with a tracker before the current field set: fill what it lacks the same way an
 * upload would. Its CR, if it never had one, is "not given" (`""`), so the card shows its Level.
 */
export function upgradeSavedMonster(saved: unknown): unknown {
  if (!isObj(saved) || !isObj(saved.body)) return saved;
  return { ...saved, body: normalize(saved.body, { cr: "" }).fixed };
}

/** Re-run with a CR the DM entered (when `needsCr`). */
export function withCr(result: NormalizeResult, cr: string): NormalizeResult {
  return normalize(result.input, { ...result.options, cr });
}
