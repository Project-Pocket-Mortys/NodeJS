# Party items and wild battle items

The Node world route and default wild battles use the existing tables. Campaign wild item tests use the [campaign profile](node-wild.md) with migrations 001 through 007. This work leaves the bot, PvP and event resolvers unchanged.

## Android half restores and weekly progress

Android 2.41.0 build 602, isolated Node server, December 30. In Your Items,
select Halzinger for a dazed Unkempt with 23 maximum HP. Reopening the
target picker showed 11/23 HP and disabled a repeat. Stock fell from
10 to 9 and weekly item uses rose from 34 to 35.

Select Plutonic Rock for Birding Man with AP maxima 10, 15, 5, 10.
Starting at 0, 0, 0, 9, MariaDB recorded the following after each use.

| Use | AP in slot order | Rocks left | Weekly uses |
| --- | --- | --- | --- |
| First | 5, 7, 2, 10 | 8 | 36 |
| Second | 10, 14, 4, 10 | 7 | 37 |
| Third | 10, 15, 5, 10 | 6 | 38 |

The fourth selection disabled Use Item with stock and progress unchanged.
These are client checks against the replacement round-down rule. They do
not establish original server rounding. The half restores test in
`test/challenges.test.js` starts at 36 with a synthetic target to exercise
completion, one private event and HTTP 409 for ineffective requests.
Android itself blocked those repeats in the picker.

Local picker screenshot SHA-256 values in order of use

- Halzinger `91f720284f803e30285eb8e3a18db5b29433379b7cdbbf15a59232323a613438`
- Plutonic Rock `340b0bb508319731f3cfe2e55bdf9f96b249d12830cce08af99589ddb9bb4fc5`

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

* [World item contract](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/use-item-contract.md). POST /session/use-item accepts session_id, owned_morty_id and item_id. Success supplies both IDs, is_success, effect_value, one full updated instance in owned_morties, the absolute stack in owned_items and an empty attacks_to_learn array for restorative items. The [Level Up seed rehearsal](node-mega-seeds.md#level-up-seed-rehearsal) checks attack unlocks on a disposable server. The last use returns quantity zero. Restoratives accept WORLD and the MortyPad menu state OCCUPIED outside combat. The opt-in seed rehearsal accepts both states. Level Up returns the new level in effect_value. This route has no battle event.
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

The tests cover rollback, concurrent final stock, sparse attacks, malformed AP, half rounding, no-effect rejection, cure before retaliation, damage-item victory and reserve revival followed by a switch. Android displayed full recovery before retaliation for Pure Curum in the isolated wild battle below. Original multiplayer item rounding and rejection policies remain unverified.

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

### Android 2.41.0 (602) world AP refill

On the isolated Node server, start with a disposable level-17 trainer, 34,000 coins,
144 coupons and zero Plutonic Rocks. Set the level-100 starter to 236/236 HP,
Unleash 0/5 and Outburst 1/12. Buy one rock at Salesman Rick's for 200 coins.
Check Your Items for 1/10, use it on the starter, then open Your Mortys ? Stats.
Android displayed 2/5 and 7/12 with HP unchanged, both immediately and after
a cold launch and multiplayer login. MariaDB recorded zero rocks, 33,800 coins
and 144 coupons. This confirms client compatibility with the replacement
rounding rule. The HTTP test also retries use at zero stock and expects 409.

Run `node --test --test-name-pattern="MortyPad spends" test/items.test.js`
from `pocket_mortys_nodejs`. Local emulator screenshots stay outside Git.

| Check | PNG SHA-256 |
| --- | --- |
| Price | `b8096f728b26870c2a64760ac6c8f48d0f8f679911b41ebe9551041ce77899e6` |
| Purchase | `7ab8b77c2384ccb857cbe72afd33f7e2376c4ba5c5a23c3957a3031e52e9ce9f` |
| Initial AP | `177cf97eea2af66ae8fb6a4d40d807af01756872f4afc4eff16a15973079ab08` |
| Last rock | `686aa6bdd51a53a8b1229c6cbcdf1074903c999c1c82dd334451e71db92a7ee0` |
| Use | `61fc77b8d72d559213082e03eadc39efda917199c2bf00e62a8c38082bbd7bcc` |
| Updated AP | `bddcb87e64d9d70732fdbbbb12a7d6818f0c3eb450f5bf577dc763d86db93a96` |
| Cold login | `8f6500950fe745e5db3317a9aa2815338121bc43bcff071514df3dc56f61e6ec` |

### Android 2.41.0 (602) wild battle AP refill

Use the same starter and depleted AP as above with nine rocks. Start a wild
battle via the isolated room's battle-wild-morty endpoint. In Android, choose
Item ? Plutonic Rock ? Morty. After the opponent responds, open Attack.
Against level-100 Birdosaur Morty, Android displayed 2/5 and 7/12 AP and
121/236 HP. Back out of Attack and confirm Run. MortyPad Stats retained
the same values and Your Items showed 8/10 rocks, matching MariaDB.
Damage is encounter-specific.

Run `node --test --test-name-pattern="wild partial AP" test/wild.test.js`.
The automated case uses a single rock to also check zero stock in the private
turn result, rejection without a second turn and profile persistence after Run.

| Check | Local PNG SHA-256 |
| --- | --- |
| Stock | `f464e0827668f1a464423d4d0fe6dac75f54266d378db053ec0ba948ccbb3324` |
| Item use | `c39af464fb585b9236b5011164622921cfc9633dc59331fb6e8fccf258e3decf` |
| Attack menu | `dd8af0839a20288e2ee3f2418e997d7e21d780321605d3a80b134cdacb1c4431` |
| After Run | `bf796e8f070ccf7434bd3de5236c76d3a4193d72261e74247d7adce61dbd1fcc` |
| Remaining stock | `dd43c9e50f00cf3126b6550559e4e7a3ad0e5959ba00ccc27be8a7cb6a0d72ba` |

### Android 2.41.0 (602) reserve revival and forced switch

Start a disposable wild encounter via the isolated battle-wild-morty endpoint
with a level-100 starter at 236/236 HP, level-5 Bacterium Morty at 0/20 HP
and ten Halzingers. In Android choose Item ? Halzinger ? Bacterium Morty.
After Birdosaur Morty retaliated, Switch showed the starter at 138/236 and
Bacterium at 10/20. MariaDB showed nine Halzingers. Switch to Bacterium.
In this run the next hit knocked it out. Android required a replacement.
Switch back to the starter, confirm 138 HP and Run. MariaDB retained
138 and 0 HP respectively, nine Halzingers and WORLD state. Damage varies.

Run `node --test --test-name-pattern="revive a fainted reserve" test/wild.test.js`.
The tests cover a captured reserve and a legacy reserve with low defence to
force the second knockout. The Node switch request uses the outgoing
`owned_morty_id` and the incoming ID as `move_id`. Sending the incoming
ID in both fields returns 409. A corrected forced switch produces one
SWITCH action without another hit. The HTTP fixture starts with one item
to check that the private turn event includes the empty stack.

| Check | Local PNG SHA-256 |
| --- | --- |
| Target | `001049d02b3ec08bb3e92b62e6556ce52a2a4aeeec158dc6edcf1ff3b2ef34cd` |
| Revived reserve | `0733b5f5e102379b94818de80a78b9ed8c9126158083f6dad3c53d90ddcf9d57` |
| Knockout | `abab5c2494d9c3cff2067420df76318aed7f33877c558b3aa288ff87b6006bac` |
| Replacement prompt | `4f03a18b57305f2984560a6dd12f5e3ee7982cbf29ba284c6f9e685493b24c80` |
| Starter restored to active slot | `c1449d181258d0b956294db840062f3473eac2e47569a8b44d6d4cc4f2eb640a` |

### Android 2.41.0 (602) Pure Curum and poison

Start a disposable wild encounter with a level-100 starter at 236 HP and
eight Pure Curums (`ItemFullRecover`). Before the first move, set
`party[owned_morty_id].is_poisoned` to boolean true in the isolated
encounter's `wild_effects.effects_json`. This fixture tests treatment.
It supplies no evidence for the original chance of inflicting poison.

Use Outburst. Against Birdosaur Morty, Android showed poison damage and
44/236 HP. Choose Item ? Pure Curum ? Morty. The animation began at 44 HP,
showed full recovery at 236 and returned to the action menu with 137 HP
after retaliation. MariaDB recorded poison false on turn two. Confirm Run.
Your Items showed 7/10 Pure Curums and Your Mortys showed 137 HP, matching
the saved values. Damage varies by encounter.

Run `node --test --test-name-pattern="Pure Curum" test/wild.test.js`.
The HTTP test seeds the same condition on a new starter. It checks a poison
tick on turn one, then ITEM and ATTACK with no further tick, the last item's
zero quantity and persisted HP equal to full HP minus counterattack damage.

| Check | Local PNG SHA-256 |
| --- | --- |
| Poison tick | `63abbac19c5d139ecb59fdc97cfb99c0db00df35c3f888f911ceb45386507aeb` |
| Stock | `7d8af11d2ea6d41d726a6a34eee733cacdcbe8140104fc8a565a0e9e71c95b4f` |
| Item use | `1a05ed7757eda10d67ca2d2ea5be1722817b60b39656aecad97159a891f7bbfb` |
| Full HP | `56e152f928c749e105a547194fba3d3c7bb5f4bfc7794caca337f152732da1c6` |
| Next action | `9c9d65ff5d50fb1ccf6d265289a140e6935c6708e80b5167ab608b5d8a18fd3f` |
| Remaining stock | `4f83b764892cd157451c211f9ef4def3a16f1aa4c3b3058e4ac3273f91cba36a` |
| After retreat | `b1d55ce27b09125a09fe23eb61d9933778fbae9b3ae8c06756e4a50271683731` |
