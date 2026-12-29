# Mega Seeds in Android 2.41.0

Fight Pit pays Level Up seeds. Killer Asteroid pays Attack, Defence and Speed seeds.
The three stat seeds can be crafted into a Level Up seed. Direct use of all four
currently returns HTTP 400 with error code `FAILED` from `session/use-item`.
A player with all four stacks full cannot use this recipe to clear space.

## Reproduce the trace

Use the [PHP research checkout](https://github.com/Project-Pocket-Mortys/PHP/tree/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251)
with the extracted ARM64 split, Il2CppDumper script.json, REA 6.8.0 and Ghidra
12.1.4 prepared in default WSL. From the Node repository root run

```powershell
wsl.exe -- bash pocket_mortys_nodejs/tools/inspect-seeds.sh ../pocket-mortys-php-server
cd pocket_mortys_nodejs
node --test test/arena-restart.test.js test/raid.test.js
```

The PHP wrapper checks libil2cpp.so SHA-256
`ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`.
Inspect node-seed-artifact.json and node-seed-bonus.json under its ignored
.research directory. The script checks all six RVAs and that decompilation
returned text. Review the operations manually when changing builds.

## Campaign observations

| ARM64 RVA | Routine | Behavior |
| --- | --- | --- |
| 0x166a6ec | ItemDefs.ApplyStatIncreaseItemToMorty | Level calls IncrementLevel with the XP reset flag set. Other seeds pass the integer effect to AddStateBonus. |
| 0x166ac80 | MortyDefs.IncrementLevel | Fails at 100. Below 100 it adds one level and sets XP to GetXPTarget for the new level when flagged. Living Mortys gain the change in maximum HP. Fainted Mortys stay down. |
| 0x166af70 | MortyData.AddStateBonus | Adds to both the bonus and displayed stat. Attack uses offsets 0x70 and 0x44, defence 0x74 and 0x48, speed 0x78 and 0x4c. No clamp appears in this routine. |
| 0x166f974 | MortyData.SetLevel | Adds each bonus after computing the level-scaled stat from base, IV and EV. |

## Multiplayer gaps

MPItemDefs.CanItemBeApplyedToMorty (0x176a44c) allows selection by default
for this category. MPItemDefs.GetItemUsedResultText (0x176a6ec) checks
positive itemEffectValue for stat increases and isSuccess for level results.
See the [item evidence](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/remaining-item-evidence.md).
Neither establishes multiplayer gains, stacking limits or XP handling.

Node growth.validate recomputes stats from IVs and EVs. Updating only the
displayed stat would break validation on subsequent growth. Before enabling
direct use, establish the multiplayer policy, persist any permanent bonuses
through leveling and evolution, and test XP, pending attacks, HP, AP, status,
maximum level and concurrent last-item use in one transaction per request.

The Fight Pit restart test checks five earned Level Up seeds and the starter
after rejection. The raid test crafts to make room, claims rewards, tries all
four seeds on the awarded Morty and logs back in to compare stock and state.
These exercise the isolated Node server. Unity presentation remains unverified.
