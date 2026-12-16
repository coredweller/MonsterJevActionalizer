# MonsterJevActionalizer: plan

## Context
A DM running a 5e fight wants help deciding what a monster does on its turn. The app does four things:
- loads the monster's stat-block JSON
- tracks that monster's encounter state across rounds
- takes a quick per-turn description of the battlefield
- asks **Jev** for this turn's **movement intent**, **Action**, **Bonus Action** and **target(s)**

The DM can override any part before applying it.

Jev is TypeSafe AI's System One model (`jev-latest`, `POST https://api.typesafe.ai/v1/systemone`). It **does not generate text**. It takes `{state, model, questions}` and returns calibrated answers to typed `choice`, `noul` or `score` questions. This shapes the whole design:
- Code works out the legal options. Jev only picks between them.
- Jev judges each question on its own, so code enforces rules consistency afterwards.
- Explanations are templates filled with Jev's probabilities.

Reference implementation for calling Jev: `F:\Projects\AI\typesafe-assist\smart-assistant\prototype\`.

## Scope (v1)
- Runs **locally** on the DM's laptop (`npm run dev`). The layout must still work on a tablet. No auth and no deployment.
- **One monster per tracker.** For five goblins, use five trackers (Duplicate makes this quick).
- The app **decides** only the monster's own turn. **Legendary actions, reactions and lair actions** (initiative 20) appear as reminders in the tracker's statblock and are not decided.
- **No second LLM.** Low confidence shows the alternatives. We'll revisit this if the output isn't good enough.
- **Out of scope for now:**
  - loading monsters from the DandDTemplateParser database (it needs a new JSON endpoint there, since `GET /monsters/:id` returns only HTML)
  - a condition rules engine
  - maps or grids
  - exporting a session

## Stack
Next.js (App Router), TypeScript, npm, Tailwind and hand-rolled components. The API key is used only in a server route. All state is kept in `localStorage`, with no database. Tests use Vitest; behaviour only a browser shows (saving, what the page displays) uses Playwright in `e2e/`.

**Why this stack:** the app is mostly UI, and its backend is one route (`/api/decide`) that exists to keep `TYPESAFE_API_KEY` out of the browser. Next.js puts the UI and that route in one project, with one `npm run dev`, and the UI and server share types and zod schemas without a separate package. A standalone API server such as Fastify would only pay off with several clients or a real backend, and v1 has neither. If that changes (for example, the DandDTemplateParser integration grows), the fallback is Vite + React with a small separate API.

## Structure
```
app/
  page.tsx                  – layout: sidebar (trackers + party) | settings + monster statblock | players this turn | battlefield + recommendation + turn log
  useTrackers.ts            – the only localStorage access (try/catch, empty default)
  api/decide/route.ts       – server: build request → call Jev → interpret → Recommendation
lib/jev/
  types.ts                  – copy of prototype/src/types.ts lines 10–76 (wire types, MAX_CHOICE_OPTIONS, OPTION_NONE);
                              response types inferred from zod
  client.ts                 – port of prototype/server.ts proxy(): Bearer auth, 20s timeout per attempt, one retry on 408/429/5xx/529 or a timeout (as api.py);
                              worst case ≈ 45 s, inside the 60 s turn budget (SC-001)
lib/monster/
  schema.ts                 – zod schemas for real 5e stat blocks: shared fields + legendary-only fields (Modifier optional)
  types.ts                  – zod schemas + inferred types for extracted abilities and the reviewed monster
  normalize.ts              – template-drift detection + auto-fixes → { fixed, changes[], errors[] } (pure, shared with the script)
  extract.ts                – text extraction, 2014 + 2024 wording (see "Reading the statblock")
  spells.ts                 – SRD spell table lookup
  options.ts                – legal candidates for this turn
lib/encounter/
  types.ts                  – zod schemas + inferred types for Tracker, EncounterState, Situation, TurnLog…
  state.ts                  – reducers: create (with a starting party), duplicate, startTurn, apply, recordResult, manual edits
  groups.ts                 – saved player groups: save (replacing one of the same name), find by name, delete
  storage.ts                – pure serialize/parse of saved trackers and player groups (zod-validated, empty default on bad data);
                              the localStorage calls themselves live in app/useTrackers.ts, wrapped in try/catch
lib/decide/
  constants.ts              – confidence and consistency thresholds as named constants
  clusters.ts               – groups players from "clustered with"
  questions.ts              – builds the question set (noul()/choice() helpers, as in prototype/src/questions.ts)
  interpret.ts              – probabilities → Recommendation, consistency rules, confidence buckets
  explain.ts                – template plan line (tactic, its aim, the target reason)
data/
  srd-spells.json           – SRD spells: level, casting time, range, area, save/attack, damage/effect, concentration
scripts/
  check-monsters.ts         – `npm run check:monsters [--fix]`: runs normalize.ts over fixtures/monsters/*.json
  build-srd-spells.ts       – generates data/srd-spells.json from the SRD 5.1 (CC BY 4.0)
  record-jev.ts             – `npm run record:jev`: records one live Jev response per scenario into fixtures/jev/
  build-skill.ts            – `npm run build:skill`: zips skill/ + templates + redistributable fixtures into dist/
skill/
  monster-statblock/        – hand-written Claude skill for DMs (SKILL.md, references/wording.md); see "Claude skill"
components/                 – TrackerSidebar, MonsterLoader, FixScreen, ReviewScreen, MonsterStatblock (shared by review
                              and tracker), PartyPicker (the new-monster party step), EncounterTracker, PartyRoster, SituationForm, PlayerRow, RecommendationCard, TurnLog
fixtures/
  monsters/                 – real monster JSONs supplied by the DM, plus two authored test monsters
                              (AshenWarpriest 2014, BriarthornHag 2024; see fixtures/monsters/README.md)
  jev/                      – recorded Jev responses for interpret tests; scenarios.ts defines the recorded scenarios;
                              derived/ holds edited copies (with `derivedFrom`) that exercise each consistency rule
```

## Monster input
The JSON layout started from the DandDTemplateParser templates (`fixtures/templates/`), but **the source of truth is how 5e stat blocks really look**: the SRD 5.1 (2014) and SRD 5.2.1 (2024). DandDTemplateParser is no longer a reference. That matters because its general template leaves out fields every real stat block can have, such as Bonus Actions, Reactions, resistances, CR and PB.

**One rule: general and legendary monsters are read exactly the same way. A legendary monster only adds fields.**
- **Shared fields** (both kinds):
  - the core: `CharacterName`, `Level`, `Race`, `Class`, `Alignment`, `HP`, `AC`, `Speed`, `AbilityScores`, `SavingThrows`, `Skills`, `Senses`, `Languages`, `SpecialTraits`, `Actions`, `Equipment` and `Notes`
  - `Size`, `Initiative`, `DamageVulnerabilities`, `DamageResistances`, `DamageImmunities`, `ConditionImmunities`, `ChallengeRating`, `ProficiencyBonus`, `BonusActions` and `Reactions`
- **Legendary only:** `LegendaryTraits`, `LegendaryActions`, `MythicTrait`, `MythicActions`, `LairActions` and `RegionalEffects`.

**Mythic monsters** (*Mythic Odysseys of Theros*, 2014) have two parts:
- A **mythic trait** among the monster's traits (`MythicTrait { Name, Description }`), for example one that grants temporary hit points once the monster first drops to 0 HP.
- A **Mythic Actions** section after Legendary Actions, in the same shape: an intro paragraph, then named options, with costs in the names (`"Web of Hair (Costs 2 Actions)"`). The intro is real rules text, e.g. "If Arasta's mythic trait is active, she can use the options below as legendary actions, as long as she has temporary hit points from her Armor of Spiders", so it is stored, not generated.

`MythicActions` is `{ "Description": string, Options: Record<name, text> }`, filled as `{ "Description": "", Options: {} }` when missing. The DandDTemplateParser template had only `MythicTrait`, which left mythic actions nowhere to go.
- Every code path that treats the two kinds differently for a shared field is a bug, and gets flagged and fixed.

The monster is pasted or uploaded, then goes through **validation and fixing** (below) before the review screen. A monster counts as legendary if it has legendary content (see Classify below). `Modifier` is optional, and the app computes it if it's missing.

Every ability section is a `Record<name, freeTextDescription>`: `Actions`, `BonusActions`, `Reactions`, `SpecialTraits`, `LegendaryTraits`, `LegendaryActions.Options` and `LairActions`. `HP` and `Speed` are strings, e.g. `"135 (18d10 + 36)"` and `"30 ft., fly 60 ft."`.

A bonus action can sit in `BonusActions` (2024 books, and many 2014 ones) or in trait text, like the 2014 goblin's *Nimble Escape: "…can take the Disengage or Hide action as a bonus action."* The extractor reads both, for both kinds of monster. In the same way, a reaction can be a `Reactions` entry or an `Actions` entry that starts "As a reaction, …".

**Size** (`Size`, a string). This is the first word of the stat block's header line: 2014 `Tiny beast, unaligned`, 2024 `Large Beast, Unaligned`.
- Allowed values: `Tiny`, `Small`, `Medium`, `Large`, `Huge` or `Gargantuan`, or an option pair as 2024 prints it (`Medium or Small`; 37 SRD 5.2.1 stat blocks have it).
- It is separate from `Race`, which holds the creature type and tags (`Humanoid (Human)`).
- A missing `Size` is filled as `""`, meaning "not given". It is never guessed from `Race` or `Notes`.

**Initiative** (`Initiative`, a string as 2024 prints it: `"+5 (15)"`, the modifier followed by the Initiative score).
- **2014** stat blocks don't print initiative. A monster rolls a Dexterity check (SRD 5.1, "Initiative"), so its modifier is its Dexterity modifier.
- **2024** prints `Initiative +5 (15)`. The modifier is "typically equal to its Dexterity modifier, but some monsters have additional modifiers, such as Proficiency Bonus" (SRD 5.2.1, "Parts of a Stat Block"). The score is 10 + the modifier, for DMs who don't roll.
  - Example: the Half-Dragon has Dex +2 and PB +3, and prints `Initiative +5 (15)`.
- So a missing `Initiative` is filled from the Dexterity modifier, e.g. `"+2 (12)"`. This is recorded as a revertible auto-fix, like `Modifier` from `Score`. It's the 2014 rule, and on a 2024 monster the DM can see the fix and correct it.
- A printed value is kept as is, and must match `^[+-]\d+ \(\d+\)$`.
- The app shows it in the statblock but doesn't roll it.

**Damage vulnerabilities** (`DamageVulnerabilities`, a string such as `"Bludgeoning"`). 2014 prints `Damage Vulnerabilities bludgeoning` (the Skeleton) and 2024 prints `Vulnerabilities Fire`. A missing value is filled as `""`.

2024 prints damage and condition immunities on one line, separated by a semicolon: `Immunities Poison, Psychic; Charmed`. They are stored split: `DamageImmunities: "Poison, Psychic"` and `ConditionImmunities: "Charmed"`.

**Challenge rating.** Real CRs are 0, 1/8, 1/4 and 1/2, then whole numbers 1–30 (SRD 5.1 and 5.2.1; decimals are never printed).
- `ChallengeRating` is stored as a string the way the book prints it, fractions included: `"0"`, `"1/8"`, `"1/4"`, `"1/2"` or `"5"`.
  - Any whole number is allowed, including homebrew above 30.
  - Decimals are accepted on load (`"0.5"`, `".5"`, `"0.25"`, `"0.125"`, or the number `0.5`), and the normalizer stores them as fractions (`coerce-cr`, revertible). Whole numbers given as numbers become strings.
  - Above CR 30, the proficiency bonus continues the table's +1 every 4 CR.
- `Level` is always a whole number, 0 or more. It is the CR for CR 1 and up, and 0 for CR 0, 1/8, 1/4 and 1/2.
- The filename `<Name>.CR<n>.<edition>.json` spells fractions as words, because `/` can't go in a filename: `CREighth` = 1/8, `CRQuarter` = 1/4, `CRHalf` = 1/2.
  - Decimals work too (`CR0.5`), and so does any whole number.
  - CR 0 is `CR0`, as with the SRD Bat (`Bat.CR0.2024.json`).
  - Any other `CR` text in the filename (`CR1.5`, `CR1-4`) is reported, never misread. Before this change, `Bat.CR0.5.…` was silently read as CR 0.
- 2024's `CR None` (creatures created by spells) isn't supported.

### Validation and fixing (new uploads)
Real monster JSONs drift from the templates in predictable ways. Auditing the first fixtures turned up:
- an empty `Equipment: {}`
- `Level` as a string
- `"Legendary Actions"` written with a space
- `Equipment.Weapon` instead of `Weapons`
- general monsters with a legendary-actions block tacked on

So every upload goes through **parse JSON → `normalize.ts` → zod validate → fix screen → review screen**.

- **Classify:** a monster is legendary if it has `LegendaryActions` or a known alias (`"Legendary Actions"`, `Legendary_Actions`), or any of `LegendaryTraits`, `LairActions`, `MythicTrait` or `MythicActions`. Otherwise it's general.
- **Auto-fixes**, each one recorded as a human-readable change:
  - Fill missing keys with blank defaults, e.g. `Equipment: {}` → `{ Armor: "", Weapons: "", Other: "" }`.
    - The shared keys are filled the same way on both kinds, so a general monster gets empty `BonusActions`, `Reactions` and resistance strings.
    - On legendary monsters, the legendary-only keys are filled as well.
  - Fill `ChallengeRating` from the filename (`*.CR<n>.*`) on **both** kinds, or ask the DM for it. Then derive `ProficiencyBonus` from CR using the standard table.
  - Coerce numeric strings to numbers for `Level`, `AC` and `Score`. Compute a missing `Modifier` from `Score`, and a missing `Initiative` from the Dexterity modifier.
  - Rename near-miss keys from an alias table (spacing, case, singular/plural): `Legendary Actions` → `LegendaryActions`, `Weapon` → `Weapons`, `Saving Throws` → `SavingThrows`, and so on.
  - Wrap a flat legendary-actions map as `{ "Legendary Action Uses": "3", Options: {...} }`, keeping the real action names as the `Options` keys.
  - There is no "upgrade to the legendary template" step and no moving of "as a bonus action" traits into `BonusActions`. Both kinds already share those fields, and the extractor reads trait-granted bonus actions where they are.
- **Never invented:** mechanics that aren't in the source, i.e. no Legendary Resistance, no resistances or immunities, and no actions. Unknown keys are kept and flagged. They move into `Notes` only if the DM chooses that.
- **Fix screen:**
  - Lists every auto-fix. The DM can accept or revert each one.
  - Shows the remaining zod errors per field, which the DM edits inline.
  - Lets the DM continue only once the monster validates.
  - Offers the fixed JSON for download, so the DM can update their source file.
- **Fixtures:** `npm run check:monsters` runs the same normalizer over `fixtures/monsters/`, and `--fix` rewrites the files. New fixtures must pass it with zero changes, and `fixtures/monsters/README.md` should say so.

### Making general and legendary the same (done before the Claude skill)
The audit found these places where a shared field is handled differently for the two kinds. Each one is fixed test-first:

| Where | Today | Fix |
|---|---|---|
| `schema.ts` | The general schema has no resistances, CR, PB, `BonusActions` or `Reactions`. No schema has `Size`, `Initiative` or `DamageVulnerabilities`. `Level` accepts negative numbers. | Make all of these shared fields. Validate `Size` and `Initiative` as described above. `Level` is a whole number ≥ 0. |
| `normalize.ts` `LEGENDARY_ONLY_KEYS` / `LEGENDARY_SCALAR_KEYS` | The shared keys count as legendary-only, so a general monster's `Reactions` is flagged as an unknown key. | Split the keys into shared and legendary-only. |
| `normalize.ts` defaults, CR and PB (steps 3–5) | Blanks, CR and PB are filled only when legendary. | Fill them for both kinds. `needsCr` applies to both. |
| `normalize.ts` upgrade and move-bonus-action (steps 3 and 6) | A general monster with legendary content is "upgraded", and its bonus-action traits are moved. | Remove both: there is nothing to upgrade any more. |
| `normalize.ts` `crFromFilename` | `CR0.5` is read as 0, and fractions can't be written. | Accept `CR<whole>`, `CREighth`, `CRQuarter`, `CRHalf` and the three decimals. Report anything else. |
| `extract.ts` `extractAbilities` | `BonusActions` and `Reactions` are read only for legendary monsters. | Read them for both kinds. Only `LegendaryTraits`, `LegendaryActions` and `LairActions` stay legendary-only. |
| `describe.ts` | General monsters show only Traits and Actions. | Bonus Actions and Reactions sections for both kinds. |
| `describe.ts` (bug from before this work) | Legendary monsters never show `MythicTrait` or `RegionalEffects`, so they are invisible on the card. Mythic actions have no field. | The Mythic Trait becomes a Traits entry, so the card and the extractor read it like any trait. A **Mythic Actions** section follows Legendary Actions: the stored intro, then the options. Regional Effects get their own section at the end, one entry per effect. All three are legendary-only fields, so the rule holds. |
| `extract.ts`, `types.ts` | Mythic actions aren't extracted. | Mythic action options are extracted like legendary actions (category `legendary`, source `MythicActions`). The tracker shows them as reminders, and they are never decided, like legendary actions. Tracking whether the mythic trait is active is out of scope. |
| `MonsterStatblock.tsx` | Resistances, immunities, CR and PB are shown only for legendary monsters. Size, initiative and vulnerabilities aren't shown. Level is always shown. | The card layout below. |
| `fixtures/templates/` | The blank templates are DandDTemplateParser's. | Rewrite both to the one rule: shared fields in both, legendary fields only in the legendary one. |
| `MonsterLoader.tsx` | The CR prompt says "has legendary content but no challenge rating". | Same prompt for both kinds. |
| `fixtures/monsters/` (all fixtures) | The new shared keys are missing. | `check:monsters --fix`. Then fill `Size` by hand where the source says it (e.g. Giant Scorpion: Large, from its `Notes`), and leave it `""` where it doesn't. |
| `CLAUDE.md`, the `schema.ts` header | They say general monsters have no `BonusActions`, and they cite DandDTemplateParser as the schema source. | Reword both to the one rule above. |

**The card** (`MonsterStatblock.tsx`, the same for the review screen and the tracker) follows the book layout. Blank fields are left out.
- **Header line:** Size, then `Race`, then alignment, e.g. *Large Beast, unaligned*.
- **Armor Class line:** Initiative sits beside it, as 2024 prints it: **Armor Class** 18 **Initiative** +5 (15).
- **Defenses, in book order, for both kinds:** **Damage Vulnerabilities** → **Damage Resistances** → **Damage Immunities** → **Condition Immunities**.
- **Challenge:** if `ChallengeRating` is set, show **Challenge** 1/4 (Proficiency Bonus +2) and hide Level. If only `Level` is set, show **Level** instead.
- **Sections, for both kinds:** Traits, Actions, Bonus Actions and Reactions. A legendary monster also gets Legendary Actions, Mythic Actions, Lair Actions and Regional Effects. Its Mythic Trait is listed among its Traits.

**Testing the card:**
- `describe.ts` changes get Vitest tests first: sections for both kinds, the Mythic Trait as a trait, Mythic Actions after Legendary Actions, and Regional Effects.
- What the card displays gets a Playwright test in `e2e/`. Load the Half-Dragon (general) and check for Size in the header, Initiative beside AC, Damage Resistances, Challenge without Level, and the Bonus Actions section. Load Mirewarden Kethra (legendary) and check for its Mythic Trait among the Traits, the Mythic Actions section and Regional Effects.
- No fixture has a mythic trait, mythic actions or regional effects yet. All three are added to **Mirewarden Kethra**, an authored test monster that already has lair actions, and her `Notes` and the fixtures README say so.
  - They follow the book form shown above: a mythic trait, then a Mythic Actions intro and options with costs.
  - The text is original. No published mythic text is copied, because Theros isn't SRD.

These are already the same for both kinds and stay as they are:
- `legendaryResistanceMax` reads `SpecialTraits` for both.
- `legendaryActionMax` is 0 for a general monster, because `LegendaryActions` is a legendary-only field.

After this, the SRD 5.2.1 **Half-Dragon (CR 5)** is added as `fixtures/monsters/HalfDragon.CR5.2024.json`, the first 2024 general fixture.
- It has Multiattack, a 2024 attack roll, a Dexterity Saving Throw Cone, Recharge 5–6, a `BonusActions` entry (Leap) and a resistance.
- Its "Draconic Origin" damage type is the GM's choice. The fixture picks **Fire**, one of the listed options, so the damage parses. `Notes` records the choice and the CC BY 4.0 attribution for SRD 5.2.1.

## Reading the statblock (`extract.ts`)
The extractor handles both 2014 and 2024 wording:

| Thing | 2014 | 2024 |
|---|---|---|
| Attack | `Melee Weapon Attack: +4 to hit, reach 5 ft.` | `Melee Attack Roll: +4, reach 5 ft.` |
| Save | `must make a DC 15 Dexterity saving throw` | `Dexterity Saving Throw: DC 15` |
| Spellcasting | trait with slots per level | action with at-will / X/day, no slots |

It also extracts:
- ranged attack ranges (`range 80/320 ft.`)
- damage dice and type
- area (`60-foot cone`)
- `Recharge 5–6` and `(X/Day)`
- the Multiattack composition
- a bonus action in trait text: `"as a bonus action"`, `"uses its/your bonus action"`, `"can use a bonus action"` (Cunning Action), but not `"can't use its bonus action"`
- `parseHp`, which takes the leading integer
- `parseSpeed`, which builds a map of movement modes

Spells are looked up by name in `data/srd-spells.json`, ignoring a trailing uses suffix such as `(2/Day)`. A spell that isn't in the table is marked **unknown**, and its level is left empty, never guessed. The DM must enter it on the review screen before confirming.

**Review screen, shown after loading.** Every extracted entry is listed with:
- its category (action / bonus action / reaction / passive)
- its uses (at will / X per day / recharge N–6)
- its attack or save, range, area and damage
- the spell slots per level
- any spells marked unknown, for the DM to fill in

The DM confirms or fixes each one, and the result is saved with the tracker. Anything left unparsed stays as raw text in Jev's state.

## Claude skill for writing monsters (`skill/`, `npm run build:skill`)
DMs need monster JSON that loads cleanly *and* that the extractor can read. A JSON that only matches the schema can still lose its mechanics, for example an attack written as prose with no to-hit. So the app ships a downloadable Claude skill that DMs add to **claude.ai or Claude Desktop chat**. It assumes no code execution, so it has no validator script.

**What the skill does.** It has two modes and covers both editions:
- **Design:** Claude interviews the DM (concept, edition, CR, general or legendary, the abilities they want) and writes the monster. It does **not balance to CR** and carries no CR tables. The numbers are the DM's. Where the DM leaves one open, Claude proposes a value and labels it as a suggestion to confirm.
- **Convert:** the DM pastes an existing statblock (homebrew, notes, a PDF they own) and Claude transcribes it. It never invents mechanics, the same rule as the normalizer. Anything that doesn't fit the template goes into `Notes` and is pointed out to the DM.
- **Arithmetic is always checked:** modifiers come from scores, and each average matches its dice (`13 (2d8 + 4)`). That keeps the statblock consistent with itself and isn't balancing.
- **Output:** one ```` ```json ```` block, plus the filename `<Name>.CR<n>.<edition>.json`. The DM saves it under that name and uploads it, or pastes it.
- **Writes what the app expects** ("Monster input" above):
  - The keys, exactly as spelled. General and legendary monsters share every field, and legendary monsters only add the legendary ones.
  - `HP`, `Speed` and `Legendary Action Uses` are strings.
  - `ChallengeRating` is always set, as printed (`"1/4"`), because a pasted JSON has no filename to read the CR from.
  - `Level` is the CR as a whole number, 0 below CR 1.
  - `Size` and `Initiative` are filled from the header and the 2024 Initiative line. For 2014, initiative is the Dexterity modifier.
  - A 2024 `Immunities` line is split into damage immunities and condition immunities.
  - The filename spells fractional CRs as words (`Wolf.CRQuarter.2024.json`).
  - Ability text uses the wording in "Reading the statblock" above.
- **No Jev:** the skill is user-facing, so it names the app (Monster Turn Advisor) and never Jev.

**Files.** `skill/monster-statblock/` holds the hand-written parts:
- `SKILL.md`
- `references/wording.md`: example ability lines for each edition, in fenced blocks tagged by what they show (`attack-2014`, `save-2024`, `recharge` …)

`npm run build:skill` (`scripts/build-skill.ts`) builds `dist/monster-statblock-skill.zip` (`dist/` is gitignored). The zip holds:
- the hand-written files above
- `references/templates/`: copies of both blank templates from `fixtures/templates/`
- `references/examples/`: copies of the fixtures we may redistribute, which are only SRD or authored monsters and never the DM's book monsters:
  - `GiantScorpion.CR3.2014` (SRD 5.1, general)
  - `AshenWarpriest.CR5.2014` (authored, general)
  - `HalfDragon.CR5.2024` (SRD 5.2.1, general)
  - `MirewardenKethra.CR9.2014` (authored, legendary, lair actions)
  - `BriarthornHag.CR7.2024` (authored, legendary)
- `ATTRIBUTION.md`: the official CC BY 4.0 statements for SRD 5.1 and SRD 5.2.1, word for word.

The build fails if an example is missing or if `normalize` reports any change or error for it, so the zip never teaches a format the app would fix.

**Drift guard:** `tests/monster/skill-wording.test.ts` runs every tagged block in `wording.md` through the `extract.ts` parsers, so an extractor change that breaks the skill's wording fails the tests.

**Not in this step:** hosting the zip in the app, a validator script, and a "copy problems for Claude" button on the fix screen.

## Trackers (sidebar, localStorage)
A tracker belongs to one monster. It holds:
- the reviewed monster
- the encounter state
- the party roster
- the turn log
- its settings

Saved player groups (see Situation form) are kept in the same saved store as the trackers, under a `groups` list that defaults to empty, so older saves still load.

**Duplicate** creates a copy ("Goblin 2") with the same statblock, roster and settings, and fresh state, situation and log.

**Delete** removes a tracker, after the DM confirms.

**Collapsed list:** while a tracker is selected, the sidebar lists only that one. "Show all (n)" opens the rest, and picking, adding or duplicating a monster collapses the list again.

**Hiding the sidebar:** from `xl` up, a slim tab (‹) on the sidebar's right edge, in the gap before the monster column, hides the whole sidebar, so the monster, players and battlefield columns share its width. Hidden, the tab (›) stays at the page's left edge and brings the sidebar back. The tab is attached to the Trackers panel, level with its top, and scrolls with it; hidden, it stays at that same height. Below `xl` the sidebar is already a drawer, so the tab isn't shown there. Whether it's hidden isn't saved.

**Long lists scroll:** the trackers list and the party roster each show **5 rows**, then scroll inside their panel instead of growing down the page. Tracker names truncate to one line so every row is the same height. A player opened for editing is taller, so fewer rows fit while it's open.

**Encounter state:**
- current and max HP
- slots remaining per level
- X/day uses remaining
- recharge abilities: available or spent
- legendary actions left
- Legendary Resistance uses
- the monster's conditions
- whether it's concentrating, and on what
- the round number

**Settings:**
- **Temperament:** mindless / feral / cunning / tactical genius. Suggested from INT (≤3 / 4–7 / 8–13 / 14+).
- **Morale:** a slider from cowardly to fanatical, starting in the middle.
- **Recharge mode:** auto or manual, defaulting to auto.

**Start turn** moves the round on, refills legendary actions (5e: they come back at the start of the monster's turn; Legendary Resistance is per day and doesn't), and rolls a d6 for each spent recharge ability (auto mode) and shows the roll.

**One turn per round:** the monster's turn is taken once its round has a turn-log entry. After that, Apply is refused, and the Battlefield panel disables Recommend and shows its own red **Start turn** button beside it, so the DM never has to hunt for the next step. Until Apply, Recommend stays enabled, so the DM can edit the situation and ask again.

**Undo last turn** (on the newest log entry, until Start turn is pressed) removes that entry and puts back what its Apply changed: slots, daily uses, recharge and concentration, as they were just before Apply. It also takes back what that entry's results put on the Players card (the conditions it added and its Downed), the same way × and turning Downed off do. HP, the monster's conditions, legendary counters and the rest of the situation are left as they are, since Apply never touched them.

**Tracker layout:** the settings (temperament, morale, recharge mode) and the monster's conditions are always shown, directly above the monster card. The card is the same statblock as the review screen, with each live counter beside what it tracks: HP on the Hit Points line, daily uses and recharge under their abilities, slots and **"Concentrating on"** in the Spellcasting box, Legendary Resistance under the traits, and legendary actions left in the Legendary Actions section.

**Reminders** (legendary actions and their options, reactions, lair actions) are the statblock's own sections, so they show from round 1 on, since the first round is played without pressing Start turn.

**Turn log:** each turn records the action, target, move and slot actually used, plus the results the DM notes. For a Multiattack it also records which player each attack targeted ("Claw → Ann, Claw → Bo, Sting → Ann"). The **last 3 turns** go into Jev's state.

**Turn results** are recorded in two parts, since a roll and a player's state are different things:
- **Rolls:** one line per roll the turn made, each with its own two-way switch. That is one line per Multiattack attack (a "Claw ×2" line splits into two, since the claws can land differently), one per player caught in an area effect, one per target of a multi-target spell, and the bonus action's own lines. The switch comes from the ability: **Hit / Miss** when it has an attack roll (an attack with a rider save is still Hit / Miss), **Failed / Saved** when it only has a save. An ability with neither, such as an unknown spell or a buff, gets no switch. Pressing the picked side again clears it.
- **After the turn:** each player the turn touched, listed once, on two lines. Line 1 is the player's name followed by the conditions the turn gave them, as the same coloured chips the Players card uses; × on a chip removes it. Line 2 has the same "Pick one" conditions dropdown as the Players card, a **Downed** toggle and a count ("2 / 3"). A player can get at most **3 conditions per turn**, so the chips always fit on the name's line; at 3 the dropdown greys out to "3 max". Anything else that stuck, such as a spell effect that isn't a condition, goes in the note.

**Results carry to the Players card**, so the next turn is decided on them:
- Picking a condition also adds it to that player's row, unless they already have it. × on the log's chip takes it off the row again, but only if this entry added it: a condition the player already had stays. The entry remembers which conditions it added.
- **Downed** on sets the player's apparent HP to "down" and remembers what it was. Downed off puts that back, unless the DM has changed apparent HP since (it is no longer "down"), in which case the row is left alone. A player already "down" is left alone and nothing is remembered.
- A player no longer in the situation (removed from the roster) gets the log record only.
- Edits made on the Players card itself never change the log.

A turn with no action and no targets has no result lines, only the note. Turn-level results from older saves are dropped when they load, since they can't be split per attack or per player, and so is an older turn's Effect toggle, since it doesn't name a condition. The rest of the entry is kept.

## Situation form
**Party roster** (saved per tracker, in the sidebar under the trackers): name, role (melee / ranged / caster / healer), class, and AC if known. Each player is a one-line summary; Edit opens their fields in place. Below `xl` the sidebar is a drawer, so on a tablet the party is one tap away.

**Saved player groups:** a group is a named copy of a party (its players' name, role, class and AC), saved with the trackers in localStorage. Groups exist so a new monster can start with a party the DM has already typed in. They are copies: a tracker never links to a group, so editing a monster's party never changes a saved group, and editing a group never changes a monster's party.
- **Save as group** sits in the Party panel's header. It opens a name field in place, with Save and Cancel. It saves the tracker's current roster as a group, keeping each player's id. A blank name is refused. If a group with that name already exists (case ignored), Save asks before replacing it, which is how a group gets updated: start from it, edit the party, save under the same name. Per-turn fields (zone, HP, conditions, cover) are never saved in a group.
- An empty party can't be saved, so Save as group is disabled with no players.

**Picking the party for a new monster** (Add monster): after the review, one more step asks "Who is <monster> fighting?" before the tracker is created. The options are radio cards:
- **Same party as <the tracker that was selected when Add monster was pressed>**, listing its players. Picked by default.
- One card per saved group, listing its players, with Delete (asks first).
- **No players yet**, picked by default when no tracker was selected.

**Start tracker** creates the tracker with that party, and **Back to review** returns to the review screen. The review's confirm button reads **Continue to party**. Players are copied with their ids kept, as Duplicate already does, so a player in two monsters' parties is the same player. The step is always shown, even for the first monster when "No players yet" is the only option. Duplicate doesn't show the step, since it already copies the party.

**With no players in the party**, the Party panel is where to start, and the turn planner waits for it:
- The Party panel is ringed in blue, with a "Start here: add the players <monster> is fighting" line above "No players yet".
- Players this turn, and the column with Battlefield, Recommendation and Turn Log, are greyed out and `inert` (no clicks, no Tab, hidden from screen readers). Each has a line over it saying why: "Add a player in the Party panel first." (below `xl`: "Open Trackers and add a player first.") and "Recommendations need at least one player to target."
- The monster panel stays usable, but its Start turn button is greyed out and does nothing. Hover, keyboard focus or a tap shows "Start turn works once the party has at least one player". It's `aria-disabled` rather than disabled, so it can still take focus and show the tip.
- Below `xl`, where the Party panel is in the drawer, the header's Trackers button is ringed with a dot, and screen readers hear "The party has no players yet. Add them in the Party panel."
- Everything unlocks as soon as the first player is added.

**Where the form sits:** the per-turn player fields are their own "Players this turn" column. Allies, terrain, DM notes and Recommend form a "Battlefield" panel directly above the recommendation it produces. On a tablet the statblock fills the left and the two stack on the right.

**Player rows** are collapsible. The first line always shows the name and AC, then HP, cover and "hit you". Open adds the zone as a one-tap strip with exact feet at its end, conditions as a "Pick one" dropdown whose picks become removable chips (three columns of two beside it, one colour per condition), and "with" toggles.

**Per-turn player fields**, which **carry over** from the last turn so the DM edits only what changed:
- **zone:** engaged / near / far / very far, with an optional exact distance in feet
- apparent HP: healthy / bloodied / near down / down
- conditions
- cover
- whether they hit the monster last round
- **clustered with** (other players standing close together)

**Also on the form:**
- allies present, and how many
- terrain checkboxes: difficult terrain, chokepoint, escape route, flying not possible (flying is assumed possible unless ticked)
- free-text DM notes

Each zone has a default distance, used only when no exact distance is given: engaged = within 5 ft, near = within 30 ft, far = within 60 ft, very far = more than 60 ft. Code uses these distances for range checks. Entering an exact distance moves the zone to the one it falls in (e.g. 33 ft. → far), and tapping a zone the distance doesn't fall in clears the distance, so the two never disagree. The exact-feet field takes digits only.

## Legal options (`options.ts`, deterministic)
- **Hard blocks (Q11):**
  - If the monster is incapacitated, stunned, paralyzed, petrified or unconscious, it gets no action and no bonus action. The recommendation says so, and Jev isn't called that turn.
    - Stunned, paralyzed, petrified or unconscious: movement is "hold" only.
    - Incapacitated alone: the monster can still move, so the DM picks the movement by hand.
  - If its speed is 0 (grappled or restrained), it gets no movement intents except "hold".
  - All other conditions go to Jev as context only.
- **Actions:** the monster's actions (including Multiattack), limited to what's still available: recharge abilities must be charged, X/day abilities must have uses left, and slot spells need a slot at or above their level. At-will and X/day spells come from the Spellcasting entry. Dash, Dodge, Disengage, Hide and Help are always offered.
- **Bonus actions:** `BonusActions` entries, trait-granted bonus actions and bonus-action spells, plus `none`.
- **Movement intents:** hold / close in on the target / reach another target / retreat / take cover / fly up. Reach another target is offered only when at least two players can be targeted. Fly up is offered only if the monster has a fly speed and flying is possible. When flying isn't possible, the fly speed doesn't count toward how far the monster can move.
- **Range:** for each option, code works out whether some target is in range now, or in range after moving, from the zones and speed. Out-of-range options are flagged in the state but still offered. Difficult terrain halves the ground speeds (not the fly speed) when working out "after moving".
- **Total cover:** a player behind total cover can't be the target of a single-target option, so they are left out of its range lists and target choices, even after moving (the DM updates cover next turn). Area options still count them.
- **Downed players** (apparent HP "down"): only feral and tactical-genius monsters may target them. For mindless and cunning monsters, downed players are left out of every target choice, including the target code picks itself. They still count toward clusters.
- **Limit:** options are capped at `MAX_CHOICE_OPTIONS` (255).

## Questions to Jev (one batched request per turn)
The state sent to Jev includes:
- the reviewed monster
- the encounter state
- the temperament and morale
- the situation
- the computed legal options, flagged for range
- the last 3 log entries

Questions use index keys (e.g. `target__3`), as in the prototype's `material__3`.

| Key | Type | Question |
|---|---|---|
| `tactic` | choice | aggressive / focus weakest / focus biggest threat / control / defensive / flee |
| `move_before` | choice | the movement intents |
| `action` | choice | the legal actions. Each criterion is a one-line summary: to-hit/DC, damage, range, area |
| `bonus_action` | choice | the legal bonus actions plus `none` |
| `move_after` | choice | the movement intents |
| `target__<i>` | choice | the players, for each of the top candidate single-target actions and bonus actions |
| `cluster__<i>` | choice | the clusters, for each of the top candidate area-effect options (the number caught is shown) |
| `multiattack_fallback` | noul | switch the remaining attacks to another adjacent target if the primary drops? |
| `slot_level__<i>` | choice | the slot levels still available at or above the spell's base level, for each candidate leveled spell |
| `should_retreat` | noul | break off now, given HP, morale and temperament? |
| `spend_resource` | noul | is this worth a limited resource now (slot, recharge or daily use)? |

"Top candidates" means the 3–4 options most likely to be picked. Code chooses them before the request, based on range and availability, because Jev answers all questions in parallel.

## Interpretation (`interpret.ts`)
Code reads the `probabilities` distributions, not just `choice`, because the prototype found that `choice` isn't always the highest-probability option. Probabilities within 1e-9 of each other count as tied. A tie goes to Jev's `choice` if it is one of the tied keys, otherwise to the first in legal-option order.

**Consistency rules:**
- A bonus action that depends on the Attack action (e.g. an off-hand attack) is dropped if the chosen action isn't an attack.
- **One leveled spell per turn.** If the action and the bonus action are both leveled spells, the one with the lower probability is replaced by its best alternative.
- If the chosen action or bonus action is out of range and `move_before` doesn't bring a target into reach, the app picks the next-best option that is in range.
- **Innate spells** (at-will or X/day, no slot) count as leveled spells for the rule above when their level is 1 or higher, taken from the SRD table or the DM's review.
- If `should_retreat` is high (≥ 0.60), Disengage or Dash is preferred, with retreat as the movement.
- **Concentration:** if the monster is already concentrating and picks another concentration spell, the pick stands (code never swaps it), with a warning saying which spell it drops. Recasting the spell it already holds gets its own warning: recasting restarts the spell and spends another slot or use. Each warning offers a **keep** alternative: the most probable option for that part that isn't a concentration spell and passes the standing rules (in reach after move_before, never two leveled spells, never an attack-dependent bonus action without an attack). By hand, with no probabilities, the alternative comes from code ranking.
- If `spend_resource` is low, a pick that uses a resource is replaced by the most probable option that uses none.

**Confidence:** high ≥ 0.85, medium ≥ 0.60, otherwise "DM's call".

## Recommendation card
- **Shows:**
  - a plan line at the top: the confidence badge, then the tactic with its probability, what that tactic aims at, and why this target or group (a template, e.g. "Aggressive (71%): deal as much damage as it can this turn. Sefa is the likeliest target (94%).")
  - one row per part (move before → action, with its target, group or slot → bonus action → move after). Each row is a dropdown of every legal choice, most probable first with its probability. A part with only one choice is plain text.
  - beside each row, a chip with its runner-up and that probability, so the alternatives are always visible (low confidence must show them). Tapping it swaps the pick. A changed row is marked **Changed**, and its chip then offers the recommended pick back.
  - the action section (its row plus its target, group and slot rows) on a soft blue panel, so it stands out from the movement rows.
  - **long action lists:** with more than 10 legal actions, the action dropdown and its runner-up chip give way to:
    - three tiles: the recommended pick first (so it is always one tap away, even when a rule replaced Jev's favourite), then the two likeliest others, each with its probability, a bar and a one-line kind ("Spell · 5th level · concentration"). By hand, the tiles come from code ranking, without probabilities.
    - a **Search all N actions** button that opens a search panel: a name box, kind chips (All / Abilities / Spells / Basic) and the matching rows, most probable first. With nothing typed and no chip, it lists the next five likeliest after the tiles. A pick made from search shows under the tiles, marked **Changed**.
    - the bonus action keeps its dropdown at any length.
  - target chips with each player's probability, whenever Jev was asked about that option's targets (not only for the recommended pick, so switching keeps them). A single-target option takes **one** player: tapping a chip replaces the current target.
  - **Multiattack targets:** a Multiattack whose attacks were parsed has no target chips. Instead it shows one pill per player it hits, with how many attacks that player takes and their probability ("Sefa ×3 68%"), and an **Assign** button. The recommendation still names one target, so every attack starts on it.
    - Assign opens a sheet with one row per attack, in statblock order ("Claw 1", "Claw 2", "Sting"), each with its to-hit and damage and one button per player. One tap sets that attack's target. Reach is checked per attack, from that attack's own reach or range (a Longsword row and a Longbow row can differ). A player that attack can't reach this turn, even after moving, is labelled **Out of reach** but can still be picked (the DM has the final say). Each attack is checked against the monster's full speed on its own, not one shared movement budget. **All to <recommended player>** puts every attack back.
    - On a phone the sheet rises from the bottom; on wider screens it is a centred dialog. Done closes it.
    - A split differs from the recommendation, so the action is marked **Changed** and Apply logs it as not recommended.
    - A Multiattack whose attacks couldn't be parsed keeps the single-target chips.
  - the concentration warnings for the DM's *current* picks, not just the recommendation's, so they update as rows are switched (by hand too). Each one sits directly under the action or bonus action row it concerns, as a bold orange banner. Each warning has a chip, e.g. "Keep Suggestion: Multiattack 22%", that swaps that part to the keep alternative.
- **Override:** every part can be switched to any legal option.
- **Apply** takes what the DM *actually* chose. It:
  - spends the slot, recharge or use
  - updates concentration
  - writes a turn-log entry (the DM then records the result)
  - carries the situation forward
  - is refused if this round's turn is already applied (see **One turn per round**)
- **If the Jev call fails:** the app shows the error, keeps the legal options, and lets the DM pick by hand and apply.
- **Reminders:** legendary actions left and their options, reactions, and lair actions (initiative 20), shown in the tracker's statblock.

## Env
- `TYPESAFE_API_KEY`: required. The DM puts it in `.env.local` themselves.
- `TYPESAFE_BASE_URL`: defaults to `https://api.typesafe.ai`.
- `JEV_MODEL`: defaults to `jev-latest`.

`.env.example` is committed. `.env.local` is gitignored.

## Claude tooling (from ClaudeCore)
Copy these from `F:\Projects\AI\ClaudeCore\.claude\` into this repo's `.claude/`:

| Bring in | Why |
|---|---|
| `agents/typescript-expert.md` | The core language: strict types, zod-inferred types, the async Jev client |
| `agents/react-expert.md` | The components (TrackerSidebar, FixScreen, ReviewScreen…). Remove its outdated PropTypes/defaultProps bullet. |
| `skills/code-reviewer/` + `agents/code-reviewer.md` | Reviews diffs against a checklist and a fixed output format, and already comes with evals |
| `rules/*.md` (4 files) | Core behaviors, code standards and the verification and reporting rules |
| `hooks/pre-edit-protect-sensitive.sh`, `stop-secret-scan.sh`, `pre-bash-guard.sh`, `post-edit-format.sh` + their `settings.json` entries | Protect `.env.local` (which holds `TYPESAFE_API_KEY`), scan for leaked keys, block destructive commands and run Prettier after edits. Trim `permissions.allow` to npm, npx and git. |

**Not brought in:**
- `skills/typescript-api`: it's built on Fastify and Drizzle. Next.js route handlers replace Fastify's server model, and the app has no database. Its zod-first and Vitest conventions still apply.
- `security-reviewer`: the app is local-only with one server route, and ClaudeCore's own latest commit questions whether this agent is useful.
- `css-expert`: we use Tailwind.
- `agentic-ai-*`: these cover Python and LangChain, and Jev isn't an LLM agent.
- `ui-standards-*` and `accessibility-auditor`: these are Flutter-specific.
- Everything else targets another language, a database or infrastructure.

## Verification
1. **Unit tests (Vitest):**
   - `extract.ts`: 2014 and 2024 wording, and trait-granted bonus actions, against the monsters in `fixtures/monsters/` (supplied by the DM, plus the authored AshenWarpriest and the 2024-wording BriarthornHag).
   - `options.ts`: recharge spent, slots used up, incapacitated, speed 0, range from zones, fly speed.
   - `interpret.ts`: the consistency rules, using recorded responses in `fixtures/jev/`.
   - `state.ts`: Apply spends what was chosen, Duplicate resets state, the log keeps the last 3 turns, recharge rolls work, each roll and each touched player's Downed is recorded and cleared on its own, a touched player gets at most 3 conditions per turn, the log's conditions and Downed carry to the player's row and come back off it (only what the entry added), and Undo takes them back.
   - `normalize.ts`: one case per known drift. That covers an empty Equipment block, a string `Level`, the `"Legendary Actions"` alias, `Weapon` → `Weapons`, and a general monster with a flat legendary-actions block, classified legendary, with CR and proficiency bonus filled in. A fixed monster must then pass zod, and normalizing an already-valid monster must produce zero changes.
   - Fixtures: every `fixtures/monsters/*.json` passes strict zod validation with zero normalizer changes.
2. **Browser tests (Playwright, `npm run test:e2e`):** the real app in Chromium. Monsters are loaded through the loader UI, and no test calls Jev.
   - `encounter.spec.ts`: encounter edits and turn results survive a reload, and an unreadable save shows the storage warning and an empty app.
3. **Manual test:** run `npm run dev` and upload a deliberately broken monster. Check that the fix screen lists the changes, that reverting a change works, and that the review screen loads. Then load a fixture monster and go through the review screen. Then play these scenarios:
   - a lone player engaged in melee
   - a spread-out party with a downed caster and two clustered players (expect a cluster pick for an area effect)
   - the monster at low HP with a cowardly morale and an escape route (expect a retreat)
   - a caster that's concentrating, casting a leveled spell (check the concentration warning and the slot level)
   - the Ashen Warpriest with leveled spells available as both its action and its bonus action (expect at most one leveled spell, and the War Priest bonus attack only when the action is an attack)

   In each, check that the recommendations make sense, that an override followed by Apply updates the tracker, and that the log feeds the next turn.
4. **Cost and speed:** log token usage and latency from each response, and confirm there's exactly one Jev request per recommended turn, and none when the monster is hard-blocked.

## Follow-ups
- Load monsters from the DandDTemplateParser database. This needs a `GET /monsters/:id/json` endpoint added there.
- A one-time Jev classification call when a monster loads, to back up the regex extraction.
- An LLM narration or tiebreak step, if showing the alternatives turns out not to be enough.
- Deciding legendary actions.
- Exporting and importing a session.
