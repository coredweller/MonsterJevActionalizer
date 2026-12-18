# Monster fixtures

Put real monster JSONs here, laid out like the blank templates in `../templates/` (`blankGeneralTemplate.json` / `blankLegendaryTemplate.json`). General and legendary monsters share every field; the legendary template only adds the legendary ones.

The `extract.ts` tests read every `*.json` file in this folder.

New fixtures must pass `npm run check:monsters` with zero changes.

## Naming
`<MonsterName>.CR<n>.<edition>.json`, where the name is PascalCase, `<n>` is the challenge rating and edition is `2014` or `2024`:

- `TunnelWasp.CR5.2014.json`
- `MaestroDrazzuk.CR10.2014.json`

The edition in the filename tells the tests which statblock wording to expect. The normalizer reads `ChallengeRating` from the `.CR<n>.` part when the JSON doesn't have one.

## Authored test monsters
Most fixtures are real monsters supplied by the DM. Three were written for test coverage. Each one says so in its `Notes`:

- `AshenWarpriest.CR5.2014.json`: leveled bonus-action spells next to leveled action spells (one leveled spell per turn), a bonus attack that depends on taking the Attack action, a trait-granted bonus action, and concentration spells.
- `BriarthornHag.CR7.2024.json`: the only authored 2024-wording fixture. It has attack rolls and saving throws in 2024 wording, Spellcasting as an action with no slots, an X/Day bonus-action spell, a Trigger/Response reaction, 2024 Legendary Resistance wording, and one non-SRD spell that must be marked unknown.
- `MirewardenKethra.CR9.2014.json`: the only fixture with lair actions (three save-based effects), alongside legendary actions and a recharge breath weapon. She is also the only one with a mythic trait, Mythic Actions and regional effects. That text is original, in the book's form; nothing is copied from *Mythic Odysseys of Theros*, which isn't SRD.

## SRD monsters
- `HalfDragon.CR5.2024.json`: the SRD 5.2.1 Half-Dragon, the first 2024 general fixture. It has Multiattack, a 2024 attack roll, a Dexterity Saving Throw cone with Recharge 5–6, a `BonusActions` entry (Leap) and a resistance. Its Draconic Origin damage type is the GM's choice, and the fixture picks Fire. Its `Notes` record that choice and the CC BY 4.0 attribution.

## Broken copies for manual testing
`broken/` holds monsters that are broken on purpose, for the fix screen in
[manual-test-checklist.md](../../specs/001-monster-turn-advisor/manual-test-checklist.md). The tests and
`check:monsters` only read the `*.json` files directly in this folder, so they skip `broken/`.

- `broken/ZarielithBroken.CR10.2014.json`: Zarielith with a string `Level`, `"Legendary Actions"` (with a space) and a
  singular `Equipment.Weapon`. It gets exactly four fixes.

## Most useful monsters
- A general monster whose bonus action is in `SpecialTraits` (e.g. *Nimble Escape*)
- A legendary monster with a recharge ability (e.g. a breath weapon) and legendary actions
- A spellcaster with spell slots (2014) or at-will / X/day spells (2024)
- Anything with Multiattack, an area effect, or an X/day ability
