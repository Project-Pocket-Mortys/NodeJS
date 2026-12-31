# Mega Seeds in Android 2.41.0

Fight Pit pays Level Up seeds. Killer Asteroid pays Attack, Defence and Speed seeds.
The three stat seeds can be crafted into a Level Up seed. On ordinary servers, direct use of all four
returns HTTP 400 with error code `FAILED` from `session/use-item`.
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
direct use outside the fixture, establish the multiplayer policy, persist any permanent bonuses
through leveling and evolution, and test XP, pending attacks, HP, AP, status,
maximum level and concurrent last-item use in one transaction per request.

The Fight Pit restart test checks five earned Level Up seeds and the starter
after rejection. The raid test crafts to make room, claims rewards, tries all
four seeds on the awarded Morty and logs back in to compare stock and state.
These exercise the isolated Node server. See the interactive checks below.

## Level Up seed rehearsal

Run from pocket_mortys_nodejs with Docker running. The Android shell option uses
the dedicated test SDK and an already connected emulator.

```powershell
node --test test/growth.test.js test/arena-restart.test.js
node tools/android-server.js --check --events --level-seed-fixture
node tools/android-server.js --check --events --level-seed-fixture --emulator ../../pocket-mortys-php-server/.research/emulator/sdk/platform-tools/adb.exe emulator-5616
```

The fixture requires --events with --check or --route-app. Without
the seed flag the server keeps the HTTP 400 response. The effect uses
the campaign behavior above as a candidate multiplayer rule. Android confirms
the item category and indicates a one-level gain. Original multiplayer XP,
challenge credit and failure behavior remain unresolved.

The synthetic trainer sends POST /session/use-item with session_id,
owned_morty_id and item_id ItemMegaSeedLevelUp. Only a verified growth row
in WORLD or OCCUPIED outside battle is eligible. An active trade reservation, Fight Pit
assignment, invalid AP, missing stock or level 100 rejects without spending
a seed. The fixture returns 409 FAILED at the cap. Android also has text for
a successful transport response with is_success false.

A success spends one seed, sets XP to the new level cubed, retains IVs,
EVs and equipped AP, preserves missing HP and leaves fainted members down.
It returns the resulting level as effect_value, is_success true, a full Morty, absolute remaining
stock and newly available attacks using the battle unlock shape. The same
transaction credits one item use and one Morty level on assigned objectives.
The level-5 starter at 200 XP and 17/21 HP reaches 216 XP and 19/23 HP,
with Cry available. The next XP threshold is 343.

The restart fixture first checks default rejection, then spends one of five
earned seeds in an isolated worker that exits immediately after commit.
A fresh login recovers four seeds and the level-6 starter. Reload before
retrying a lost response. Two legitimate requests with sufficient stock
are indistinguishable from a retry because the client sends no request ID.
The Android shell scenario spends a Fight Pit reward on the evolved lead,
reconnects and continues into a bot fight. See the Android attack checks below. The three permanent stat seeds have a separate check below.

## Raid stat seed rehearsal

The isolated server can test the campaign bonuses against synthetic
Killer Asteroid reward stacks. Ordinary servers and interactive launchers
without explicit fixture flags continue to reject all four seeds. No multiplayer gain or stacking cap has
been recovered.

From pocket_mortys_nodejs use an interpreter with UnityPy 1.25.0, or the
existing sibling PHP research environment. The checker reads the Android
spdata blob directly from Node commit 3c3709c, including sparse checkouts.

```powershell
& "$env:LOCALAPPDATA/Python/pythoncore-3.14-64/python.exe" -B tools/check-seed-data.py
node --test test/growth.test.js test/trading.test.js
node tools/android-server.js --check --events --stat-seed-fixture --level-seed-fixture
```

Append the emulator arguments from the Level Up rehearsal to run HTTP and
SSE checks through Android. Both fixture switches require --check --events.
The stat fixture spends one each of Attack, Defence and Speed before evolution.
It then verifies new species stats, a wild victory, a reconnect and growth
validation. The optional Level Up fixture subsequently spends a Fight Pit seed.

The pinned bundle SHA-256 is
`ba77300e94a1b7862b491556dd1eea87417a11b75e91702129614c2dd6b1fb49`.
Its ItemInfo TextAsset SHA-256 is
`f358730234aa5f7b5e8e9ea2238c09fca12e02c67f14d6de927aedd0953c197f`.
The PHP checkout's current Android bundle has a different file hash and
the same ItemInfo hash. The campaign values are 10 Attack, 10 Defence,
5 Speed and one level. AddStateBonus and SetLevel above establish addition
after level scaling. Retaining these bonuses on evolution and transfer is
a replacement assumption for the rehearsal.

Migration 020 adds a nullable seed_bonuses JSON column to morty_growth.
The disposable MariaDB runner applies it twice. Null or an absent column
means no recorded bonuses. No existing row is backfilled. The numeric owned
row keeps its receipt across changes of owner and public ID. A consumed
donor loses its own record. Bonuses stay separate from IVs and EVs and
remain part of stat validation when the fixture is off.

The fixture stacks gains within signed 32-bit stat bounds. This is an
arithmetic guard. The multiplayer balance cap is unknown. A successful
world use returns the gain in effect_value, the updated member, the absolute
stack and no attack prompts. It credits item use only. The transaction rolls
back on a failed bonus write. Tests cover two concurrent Attack uses, a
last-Speed-seed race, a trade reservation, a transfer, invalid growth data,
migration replay and a subsequent level increase. Multiplayer policy approval remains open.

## Older growth tables

A stat seed needs migration 020 to preserve its bonus across growth. With
the stat rehearsal active, the server now checks the locked growth record
for the column before debiting the item. An absent column returns HTTP 409
FAILED without changing stock, stats or challenge progress. A null column
is valid and means no prior bonus. The Level Up rehearsal can still use
the older table. Run `node --test --test-name-pattern=020 test/growth.test.js`
to exercise the old schema, apply the migration and retry the same seed.

## Fight Pit payout with four full stacks

Run `node --test --test-name-pattern=crafting test/arena.test.js` to win a
Fight Pit battle with ten of each Mega Seed. The first craft and the rank
one claim both fail because the Level Up stack is full. Use one Level Up
seed, craft its replacement and use five more. The starter reaches level
11 with Cry, Flail and Belch offered at their unlock levels. Two competing
claims yield one payout receipt, 12,500 coins and five seeds. The Level Up
stack returns to ten and each ingredient stack holds nine.

The disposable Android check with `--check --events --level-seed-fixture`
also tests this limit. It adds ten of each seed and one verified level-5
MortyDefault in storage. The trainer alternates leveling and crafting ten
times, then uses the ten remaining Level Up seeds. A claim while six seeds
remain must still fail. Reconnect and check the unchanged deck, wallet,
level-25 storage member, empty stacks and pending first place. The normal
claim sequence then verifies the full tier. The subsequent evolution
check uses a seed earned from that payout. This scenario uses test stock
only and does not change the ordinary server's item policy.

## Interactive Android inventory

On Android 2.41.0 (602), emulator-5620, open MortyPad, Items and select
a seed, then Use, the target and Use Item. The server sees OCCUPIED.
An Attack seed without the flag returned HTTP 400 and left all three
in stock. To enable both previews on an isolated campaign profile run

```sh
node tools/android-server.js --route-app --events --stat-seed-fixture --level-seed-fixture --potion-fixture --emulator "$adb" emulator-5620
```

Use a verified growth row with seed bonuses available. This run used the
second party member, MortyDefault with 16 in each IV and EVs of 138 HP,
136 Attack, 136 Defence and 140 Speed. The following are database observations after each HTTP 200. Each stat seed
went from three to two and the level seed from ten to nine.

| Step | Level | XP | HP | Attack | Defence | Speed |
| --- | ---: | ---: | --- | ---: | ---: | ---: |
| Start | 14 | 2744 | 36/41 | 22 | 22 | 21 |
| Attack | 14 | 2744 | 36/41 | 32 | 22 | 21 |
| Defence | 14 | 2744 | 36/41 | 32 | 32 | 21 |
| Speed | 14 | 2744 | 36/41 | 32 | 32 | 26 |
| Level Up | 15 | 3375 | 38/43 | 33 | 33 | 27 |

Unity confirmed each use. The success message still showed the previous
level and HP. Reopening the target list showed level 15 and 38/43.
The stored bonuses remained 10, 10 and 5. This level did not unlock an attack.
This verifies the preview rules against Android, without establishing
the original multiplayer gains.

Local PNG evidence (SHA-256)

* seed-disabled `a7d8555f5861ca267087798491e82d785ff3be563e139ba853eff600c4409a48`
* seed-atk `0025514c9c949d6e93e164cc65647ed853bbb628b4ab281e3e09abe7fea895b7`
* seed-def `284c81cf89516c5311d2a5c8ea5d176712ff984e0997b25413f6ee9199b1a46b`
* seed-spd `17f15e272a5dd6e0305204badf599523eacf09cd13047190a4a00744dfb9d45d`
* seed-lvl `aa539134a9aeb3f37bb9ec5127bdde1e8c9828f61c5f5629815fc4bd52fab77d`
* seed-after `b08f7d186d492cce79b6959f22d3dcd6af734d8865f946c25f20c49b5946b437`

## Android level announcement and attack choices

Reproduce with the interactive fixture above. On Android 2.41.0 (602)
the first acknowledgement still shows the old HP. Tap through to the
second message before leaving the selector. With effect_value set to 1,
the formatter announced level 1 while the party showed level 16. In the
REA trace above, MPItemDefs.GetItemUsedResultText selects BATTLE_REWARD_LEVEL
and formats its integer argument. Returning the resulting level fixed the
message at 17, 18 and 19 on emulator-5620. The stat seed gains and the
one-level increment remain unchanged.

* With an open slot, level Land Fish Morty from five to six. The initial
  use-item committed 216 XP and left Curl 7/10 and Blink 12/12 equipped.
  After acknowledgement Unity sent learn-attacks automatically. Cell
  Division occupied position 2 with 10/10 AP, retained on login.
* With four slots filled, level MortyDefault from 18 to 19. At the Rush
  prompt the database already showed 6859 XP, 47/52 HP and four seeds
  remaining. All four original attacks were still equipped. Replace Cry
  in the second slot. POST /session/owned_morties/learn-attacks returned
  200. Rush had 8/8 AP. Outburst 7/12, Flail 5/10 and Belch 12/18 were
  unchanged. The AP table retained Cry at 7 and the previous Swing at 8.
  One additional learn-attacks receipt appeared without another item debit.

Run `node --test --test-name-pattern="level seed" test/growth.test.js`
for the HTTP and MariaDB checks including repeated acceptance. These
observations establish the Android display contract for the fixture.

| Local screenshot | SHA-256 |
| --- | --- |
| seed-wrong-level | `cbccc6c145e0d4004c8a1742da17a6563e0bc9a14c9b2a3f786a37f4e43742f1` |
| seed-17 | `14dfef3b26563571985b8c6736752646030b247ae1b1401f4f99f5f95c247da8` |
| seed-19 | `81206fc910e8d6a7814317b0e31c48fc7c431e2dcc8ff1fb4c24aa2b1ee82c95` |
| seed-rush | `2f30e6705c7c70468ce1f41eb87cd61400916f0041b170da9386d2296cb4852a` |
| seed-choice | `1fabb885ac89ce78df8d604e1749807c6ab8b86a4e6f3e44b8597bbbaf4e2125` |
| seed-learned | `8622bdfbc1c3c668e9a646788779ca0b742149c0a23830c5332085e066c686b7` |
