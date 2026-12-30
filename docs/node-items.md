# Party items and wild battle items

The Node world route and default wild battles use the existing tables. Campaign wild item tests use the [campaign profile](node-wild.md) with migrations 001 through 007. This work leaves the bot, PvP and event resolvers unchanged.

## Android interfaces

On December 30, Unity 2.41.0 sent a Serum request from Your Items
after retreating from Moving Mortys. The account was OCCUPIED, so the
previous WORLD check returned 409. With the fix, the same menu used a
Sensational Serum after combat. The server returned 200, the starter
went from 10 to 21 HP and Unity removed the depleted stack. The synthetic
trainer was restored on the updated disposable launcher before retesting.
Local confirmation screenshot SHA-256 is
`38cd02c6486fbc6c75b518c7c5deba9afc570b1fa53cc83751b607d054236615`.
Run `node --test --test-name-pattern=MortyPad test/items.test.js` for
combat, ownership and stock checks.

* [World item contract](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/use-item-contract.md). POST /session/use-item accepts session_id, owned_morty_id and item_id. Success supplies both IDs, is_success, effect_value, one full updated instance in owned_morties, the absolute stack in owned_items and an empty attacks_to_learn array for restorative items. The [Level Up seed rehearsal](node-mega-seeds.md#level-up-seed-rehearsal) checks attack unlocks on a disposable server. The last use returns quantity zero. Restoratives accept WORLD and the MortyPad menu state OCCUPIED outside combat. The seed rehearsal still requires WORLD. This route has no battle event.
* [Battle item contract](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/battle-item-contract.md). POST /session/battle/move takes type ITEM, move_id for the item and owned_morty_id for a party target. A living active actor can treat a reserve. The private turn result includes the target snapshot immediately after use and the remaining stack. Retaliation hits the active instance. An immediate repeat requires a new ready window. ItemMrMeeseek targets the opponent through the active actor and grants wild victory progression in the campaign profile. ItemMortyChip follows the separate [capture path](node-wild.md).

## Default wild battles

Run `node --test test/legacy-capture.test.js` in pocket_mortys_nodejs with Docker running. These HTTP and private turn checks use the baseline schema. No campaign migrations or switches are required.

Previously, the default wild resolver acknowledged non-chip items without applying them or sending a turn. It now uses the same restorative effects as the world route. One ready permits one item use. The saved roster and HP must agree with the battle. AP restoration also checks the target's move IDs, positions and AP. An unsupported item, missing stock, inapplicable effect or stale target returns HTTP 409 without consuming the turn.

The private ITEM snapshot shows the target immediately after treatment. The subsequent ATTACK shows the active member after the [wild counterattack](node-wild.md#default-node-chip-handling), using the healed HP for direct hits. A revived reserve can replace a lead knocked out on this turn. Inventory, treatment and damage commit together. A Meeseeks Box instead costs one box and wins without a counterattack, capture or campaign XP. Poison Cure and Paralysis Cure can treat the active fighter or a reserve with the corresponding temporary condition. Full Recover clears both flags. An inapplicable cure leaves the item and ready turn available. The item snapshot shows the cure before any counterattack or poison tick. Temporary flags expire when battle ends.

Tests cover concurrent Serum requests, a revived reserve replacing a fainted lead, AP restoration through switching and reload, one Meeseeks victory and rollback after a forced HP write failure. Android playback against Node remains unverified.

## Replacement rules

Only an applicable effect can spend stock. Target and inventory changes share the same transaction. Unknown IDs, insufficient or duplicate stacks, stale battles and invalid targets reject without a charge. World errors use FAILED with HTTP 400 for unsupported or missing inputs, 401 for an invalid session, 404 for a missing owned target and 409 for state conflicts or no effect.

| Items | Effect |
| --- | --- |
| Serum, Great Serum, Sensational Serum, Pure Serum | Restore 20, 50, 200 or all missing HP |
| Easter Egg, Pumpkin, Spicy BBQ Pizza, Breakfast Medley | Restore 30, 30, 200 or 200 HP |
| Halzinger, Pure Halzinger | Revive a fainted instance at half maximum HP rounded down with minimum one, or full HP |
| Plutonic Rock, Pure Plutonic Rock | Add half each equipped move's maximum rounded down, or restore to full AP |
| Poison Cure, Paralysis Cure | Clear only the selected condition |
| Full Recover | Restore living HP and clear both conditions, leaving AP unchanged |

The [percentage policy](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/percentage-restoration-items.md) is an explicit replacement choice. AP comes from Android's static maxima. An outdated maximum alone cannot authorize consumption. The Node schema has no saved world ailments. Temporary conditions remain confined to battle, so world cures with no condition are rejected. Supporting an item effect does not enable selling the item.

## Knockouts and revival

Android 2.41.0 ARM64 campaign ItemDefs.ApplyDamageHPItemToMorty (0x166a31c) passes zero HP for a living target to MortyData.SetHP (0x166a9a8). At zero HP the latter clears both bytes at offsets 0xa0 and 0xa1, identified as isPoisoned and isParalysed by Cpp2IL. ApplyReviveItemToMorty (0x166a5b8) calls SetHP. The separate ReviveFull (0x16710a8) resets modifiers and refills AP. The isolated multiplayer policy follows the ordinary item path.

A Meeseeks Box reports the target's remaining HP as effect_value. For an afflicted target, the item action includes both cleared flags alongside zero HP in defender_morty_datas. The saved encounter and any bot switch roster reflect the same change. Unafflicted knockouts retain the existing HP-only delta. The Android multiplayer animation remains unverified.

To reproduce from the prepared PHP checkout in default WSL, use REA 6.8.0 and the build-specific Ghidra driver. Check the eight method bodies in the ignored output against ARM64 SHA-256 `ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326` and the [campaign modifier evidence](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-crit-native.md).

```bash
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json
bash tools/research/ghidra-targeted.sh "$PWD/.research/node-revive.json" 'ItemDefs\$\$(ApplyDamageHPItemToMorty|ApplyReviveItemToMorty|ApplyPPItemToMorty|ApplyRestoreHPItemToMorty)|MortyData\$\$(ResetAilments|ResetBattleModifiers|ReviveFull|SetHP)'
```

Run `node --test test/growth.test.js test/wild.test.js` from pocket_mortys_nodejs. The fixtures inflict poison with Noxious Fumes and paralysis with Family Tree, then verify item knockouts, repeat submissions and the untouched bot reserve. A separate reserve fixture verifies that Halzinger preserves staged modifiers.

## Verification

From pocket_mortys_nodejs with Node 24, Docker and dependencies installed, run

```powershell
node --test test/shop.test.js test/evolution.test.js test/growth.test.js test/wild.test.js test/effects.test.js test/items.test.js
```

The tests cover rollback, concurrent final stock, sparse attacks, malformed AP, half rounding, no-effect rejection, cure before retaliation, damage-item victory and reserve revival followed by a switch. On Android, verify the last-item inventory merge, AP display after a partial refill, switch selection after revival and the order of cure and retaliation animations. Original multiplayer item rounding and rejection policies remain unverified.

See [Mega Seed evidence and reward tests](node-mega-seeds.md) for the remaining stat and level items.

## Interrupted world item use

See [inventory recovery](node-crafting.md#interrupted-inventory-changes) for optional migration 023, commit verification and retry behavior. Check the target and stack on reload before repeating a request.

## Healing an older active party

An all-fainted party cannot be saved by the deck editor. Previously
`POST /session/heal` treated a valid [older UUID list](node-evolution.md#loading-and-repairing-older-single-id-and-comma-separated-slots)
as an empty deck, leaving no living member to save. Node now uses the
same UUID syntax as the profile for these slots. It verifies the selected
slot and its original text under lock, then requires one exact owned row
per member before restoring HP and AP. It returns the members in saved
order and leaves the deck text unchanged. Battle entry, deck activation
and collection changes retain their existing checks.

Missing or empty slots still return 400 DECK_EMPTY. Invalid members,
duplicates, ambiguous ownership and parties over five return 409 FAILED
without a partial heal. The trainer fields in the successful reply come
from the locked account so a concurrent victory committed before that
lock is reflected in the level, XP, bounds and streak.

Run `node --test test/evolution.test.js test/legacy-capture.test.js` from
the server directory. The tests exercise a fully fainted party, a reserve
in storage, an unrelated trainer, malformed members and a trainer update
between the initial lookup and the account lock. These are Node save
compatibility decisions. No database migration is required.
