# Node growth profile

Use a disposable Node database with the existing schema. Apply migrations 001 through 007 from `pocket_mortys_nodejs/migrations` in order, then set `PM_NODE_GROWTH=campaign-v1` on that server process. Keep the profile enabled for that database. See the [disabled profile checks](#disabled-profile-checks) for protection against accidental legacy writes. No client field enables this profile. Existing saves receive no backfill.

## Evidence and choices

* The [Android arithmetic analysis](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/stat-progression.md) records the REA 6.8.0 and ARM64 evidence. The pinned export contains 564 campaign stat and yield records and 5,269 multiplayer learnset entries. Multiplayer base values remain unknown.
* The [starter rule](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/starter-growth.md) sets all IVs to 16 and EVs to zero. Registration creates a level 5 starter with 125 XP, 21 HP, 11 attack, 11 defence and 10 speed. A separate growth row follows its numeric identity. On evolution the server checks the stored stat line and recalculates with the new species, retaining damage and fainted status. Unverified instances retain the [preservation behavior](node-evolution.md).
* The [trainer policy](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/trainer-progression.md) enrolls new users at 0 XP with a next threshold of 100. The threshold for level L is 50 times L times (L minus 1). A bot victory awards the campaign trainer yield for the active fighter against the final defeated species. Wild victories and retreats grant no trainer XP. The [isolated Fight Pit](node-fight-pit.md) also pays enrolled trainers XP on wins.
* The isolated server uses campaign growth on multiplayer victories. Only the verified active fighter receives the final opponent's EVs and XP. Bot fights retain the Node convention of one award at victory. This choice and the combat damage values need further validation. EVs saturate at 65,536 and XP at 1,000,000. New moves appear in attacks_to_learn. Automatic slot replacement is disabled.

## Transactions and verification

Registration writes enrollment, inventory, starter, growth and deck together. Each attack locks the account and fighter, validates the active snapshot, updates verified stats and records the battle ID in one MariaDB transaction. The private battle:turn-result callback receives XP snapshots only after commit. Room replacements, in-memory encounter state and event delivery remain outside the database transaction. There is no durable SSE replay.

From the Node clone with Node 24, Docker and the pinned PHP commit available locally, run

```powershell
node pocket_mortys_nodejs/tools/export-growth.js ../pocket-mortys-php-server
git diff --exit-code -- pocket_mortys_nodejs/lib/growth.json
Set-Location pocket_mortys_nodejs
npm ci --ignore-scripts
node --test test/shop.test.js test/evolution.test.js test/growth.test.js
```

The tests use the real Express routes, synthetic room entities and private SSE callbacks. They apply each migration twice to a disposable MariaDB 10.11 schema. SQL errors injected by rollback tests are expected. The legacy tests also run against a database without migrations.

A level 5 starter with 200 XP defeating a level 5 MortyDefault receives 35 wild XP or 53 bot XP. The level 6 snapshot unlocks AttackCry. At 80 trainer XP the bot award reaches level 2 with 133 XP and bounds 100 and 300. Check both paths on Android after user review of the terms and isolated Node routing. Verify the level display, move prompt, reconnect and persisted HP. See [attack eligibility and AP persistence](node-attack-ap.md). See [wild encounter and SSE coverage](node-wild.md). See [bot combat and rewards](node-bots.md) for the current encounter rules and unresolved loot.

## Multiple levels and simultaneous challenge completion

Run `node --test --test-name-pattern="one bot victory crosses" test/growth.test.js`. This deliberately extreme fixture uses a level-100 MortyDefault bot, a level-5 starter at 200 XP and a trainer at 80 XP. The test enters the campaign battle through HTTP and races two uses of one Mr. Meeseeks Box.

The final hit grants 1,071 XP to each. Android receives one rewardless trainer snapshot at level 5 with 1,151 XP, following the [trainer presentation trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/trainer-progression.md). Morty snapshots show 216, 343, 512, 729 and 1,271 XP at levels 6 through 10. Cry, Flail and Belch become available together.

The two preassigned level challenges start at 1 of 5 and 15 of 20. Both complete with one private notification. After a fresh login the test equips all three attacks, claims both rewards for 1,750 coins total and checks duplicate rejection. Bot completion and win counters each advance once. The bot roster and starting counters are synthetic. The run checks server behavior and leaves Unity animation and menu verification open.

## Moving a default capture into a campaign party

Run `node --test test/capture-upgrade.test.js` from pocket_mortys_nodejs.
The test registers a trainer on the unmodified dump schema, supplies
three chips, forces a miss and a catch and retains the resulting Scruffy
with 11 AP. It applies migrations 001 through 028 twice to that populated
disposable database, then signs in through a separate campaign worker.
All subsequent requests use that worker.

The original capture can lead a wild battle with its remaining AP intact.
The test forces the next capture roll, reads the private SSE reward and
checks both fighters against the reloaded profile. Only the campaign
capture receives a growth row. The trainer and earlier fighters retain
their existing progression status. This check covers the forward transition
on a test account. Keep the original service offline when switching a
database to campaign mode to avoid concurrent writes under different rules.

## Checking the lead before a room battle

With campaign growth enabled, wild and room bot admission reads the first
living party member's growth record before publishing the encounter.
Campaign starts validate within the account transaction. The older room
bot handler checks its selected lead before assembling the battle. Both
still validate saved data on the turn. An older fighter without a record
keeps its existing behavior. The check does not backfill or change stats.

A mismatched record, inconsistent level bounds, invalid recorded stats
or JSON null in the IV or EV data returns HTTP 409. The opponent remains
available. No encounter, dex entry or wild challenge credit is created.
This is independent of attack slot validation and does not block a valid
lead because of a damaged reserve.

Run `node --test --test-name-pattern="inconsistent lead growth" test/growth.test.js`.
The three fixtures restore the original row and retry the same spawn.
The disposable Android room check temporarily sets starter XP to the
next level threshold and verifies both rejected starts and unchanged
challenge progress before restoring XP and entering the same encounters.

## Disabled profile checks

Keep `PM_NODE_GROWTH=campaign-v1` enabled for a database with enrolled
saves. A process started without this flag uses a different attack history
and different bot XP rules. Previously it could re-equip an exhausted move
with two AP, evolve a Morty without updating its recorded species or write
legacy XP over a campaign trainer. A default wild encounter could also
spend a chip and save a catch without the IVs and EVs required to earn
campaign XP.

With growth disabled, the following requests now return HTTP 409 when
they would use an enrolled save.

* Attack edits check each changed member before writing legacy AP history.
* Absorption checks the target and every donor before deleting any row.
* Wild and room bot entry check the trainer and the first living fighter. The
  turn transaction checks the trainer and the acting fighter again,
  including an incoming replacement. Retreat remains available.

The checks look for the optional enrollment tables and match physical
row IDs. An unmigrated database and a migrated save without the relevant
records keep the ordinary legacy path. No flag is changed automatically,
no saved values are inferred and no migration is required. This is limited
to the listed operations. Running different profiles concurrently against
one database remains unsupported.

Run `node --test --test-name-pattern="disabled growth protects" test/growth.test.js`
from the server directory. The tests switch the fixture profile, compare
both history tables and the saved collection after rejected requests,
restore campaign mode and verify zero AP or a successful evolution.
Two bot scenarios also introduce enrollment between entry and the first
turn and verify that the refused attack leaves HP, AP and XP unchanged.


The two wild cases independently retain trainer or fighter enrollment.
Each checks refusal before a private start or dex write, then simulates
enrollment after a legacy encounter is ready. The refused chip and attack
preserve inventory, HP, AP, party and dex. The trainer can still retreat.
After restoring campaign mode, the tests use controlled spawns, guaranteed
chip rolls and seeded stock. They capture four Scruffys through HTTP, evolve
one into Unkempt with the other three, activate it through the deck editor
and win three wild fights against level-5 MortyDefault with Meeseeks Boxes.
Each win earns 35 XP. The last private turn reaches 230 XP at level 6 and
offers Fixer Upper. The learn request persists the new move on the same
physical row with the original IVs. The [Android journey](#android-scruffy-journey)
below covers the enabled campaign path. Profile switching remains an HTTP check.


## Android wild level-up and cold login

Android 2.41.0 build 602 on emulator-5620 used the isolated campaign
server at 3a22408. The level-19 starter had maximum IVs, existing seed
bonuses of 10 attack, 10 defence and 5 speed, and 52/52 HP. Set its XP
to 7,999 within the current level on a disposable save before launch.
Keep level-6 Land Fish second in the deck. This stages the threshold,
so the run does not measure the time needed to reach it.

In Mortyland walk to a roaming Blue Shirt Morty (near 36, 59 in this
room), face it and press A. The wild opponent was level 19 with 49 HP.
Choose Attack and Rush twice. The first turn left 26/52 HP against
16/49 HP. The second defeated the opponent. Damage and rolls may vary.
Unity submitted battle-wild-morty, two ready requests and two moves,
all HTTP 200. The battle ledger recorded WIN on turn 2 and a single
135 XP award for the starter. With equal levels the campaign yield
gives floor(50 ? 19 / 7) = 135. MariaDB stored 8,134 XP within
[8,000, 9,261), with EVs increasing from (138,136,136,140) to
(183,181,181,185) in HP, attack, defence and speed order.

| Value | Before final move | Level panel | Cold login |
| --- | --- | --- | --- |
| Level | 19 | 20 | 20 |
| HP | 26/52 | 29/55 | 29/55 |
| Attack | 38 | 40 (+2) | 40 |
| Defence | 38 | 40 (+2) | 40 |
| Speed | 32 | 33 (+1) | 33 |

Force-stop, relaunch Multiplayer and open MortyPad ? Your Mortys ?
Morty ? Stats. Rush retained 6/8 AP, down from 8/8 before combat.
The reserve stayed at level 6 and 25/25 HP. Trainer XP remained 14,582.
Level 20 unlocks no new starter attack. The XP total and EVs above
come from SQL. The Stats screen shows an XP bar.

Run `node --test --test-name-pattern="Android Blue Shirt victory|one wild win persists" test/growth.test.js`.
The first test replays the numerical inputs. The second independently
covers HTTP, private events, an unlock, duplicate moves and profile reload.

Local PNG SHA-256 fingerprints

- First turn damage `868afa3a16d33c785bef3c1411eded89961a4ec4496fcaaa8519b5673cf7c04e`
- Level panel `b6564fe781dbf8b9cb3a024a1d66757842bce793c0190310a76b47a147ac7688`
- Cold login stats `150b4f79dc856623b066d55e1f62e12c3f94fff1bec260b7e57f83e2c319fe03`


## Ordinary Spoon captures and Fork progression

December 31, Android 2.41.0 (602), disposable Node trainer on 9be1982.
Use the combined 1022 preview in [Android bootstrap](node-android-bootstrap.md)
with no wild fixture and no capture trigger. The hunt swap-stop option
affects new hunt passes only. The level-17 account had 18 Mortys, three
chips, 31,556 coins, 127 coupons and a lowest active level of six.

1. With Unity stopped, log the synthetic trainer in via the local HTTP
   client, open its SSE stream and join unlocked worlds 1, 2, 3, 5, 6 and
   7 in turn. Group the returned normal spawns by species. This run had
   six Spoons across worlds 2, 5 and 7. Availability and rolls vary.
   Rejoin the target room and use the battle, ready, item and retreat
   sequence from `test/capture-journey.js`. Heal before each attempt.
   Three catches took 11 chips and eight retreats in worlds 7 and 5.
   Buy chips as needed, finishing with six. Fourteen purchases at 500
   coins account for the entire 7,000 coin change.
2. Sign back in with Unity and use the portal to enter Plumbubo Prime
   51b. From the host start a wild Spoon from room-details as in the
   Scruffy run below. Use a chip in Unity. The first attempt failed and
   the battle timed out. The next encounter retained Fawn's 19/26 HP
   and five chips. A second chip caught the fourth Spoon. All four had
   216 XP, zero EVs and distinct IVs.
3. In Day Care select Evolve Mortys, the first Spoon, Blender and all
   three donors. Unity displayed three points and the evolution to Fork.
   The collection fell from 22 to 19. Only the recipient's numeric row
   and growth record remained from the four. HP rose from 21 to 23.
   HP, attack, defence and speed IVs stayed at 5, 2, 13 and 2. In Storage
   add Fork to empty Deck B and exit. Deck A retained three members.
4. With Unity stopped, use the same trainer and Deck B over HTTP and SSE.
   Heal and use Outburst against ordinary level-matched opponents. Rabbit,
   Rookie, Rookie, Rabbit, Scruffy and Strawberry yielded cumulative XP of
   258, 300, 342, 384, 429 and 479. A learn-attacks request adding Poke at
   level seven returned 409. Spoon learns it at seven and Fork at eight.
5. Heal and sign back into Unity. The host started a level-seven Rabbit.
   Four Outbursts including one miss earned 49 XP. Unity announced Poke
   and learn-attacks returned 200. After a cold login, Your Mortys ? Stats
   showed level 8, 13/28 HP, 15 attack, 16 defence and 15 speed. Outburst
   had 8/12 AP, Lick 18/18 and Poke 12/12. MariaDB held 528 XP and EVs
   of 315, 299, 304 and 298. Four chips, 24,556 coins and 127 coupons remained.

Run `node --test --test-name-pattern="Spoon evolves" test/growth.test.js`.
The regression seeds the four IV sets, calls the absorb endpoint, replays
the observed opponents through the growth calculator and writes the last
two snapshots to exercise attack eligibility and profile reload. The
interactive run used ordinary spawns and rolls with host-assisted starts.
A complete touch-only walkthrough remains untested.

| Local PNG | SHA-256 |
| --- | --- |
| spoon-natural-daycare | `bc0d5fbe9b19dc86d2571b9233118018b5bc1d2d34d562c72fcb8f527ec7e308` |
| spoon-four | `789bd7e10356bee8cf09512e5aa1347c28f45a8e5ce27970037214f5a5838498` |
| spoon-fork-evolution | `9b014ee92f57fbe16c044f78120cd26f441f1217122c8d19f003e3d94ed3909f` |
| fork-deck-b | `87860378661da7fcf0c5938aae2ef5470dbe893ae032d29e9ff06435d335d651` |
| fork-level8 | `1c75ac64a15e97a5b298cf56958e25cfe6027c2d8b59998a4aac6c3d3d6bb0b4` |
| fork-cold-stats | `81461d9d1b3b5f1836c1a060643b35e26560974ccb3173ff816a569abb052c4d` |

## Android Scruffy journey

Use the [isolated Android launcher](node-android-bootstrap.md) from
pocket_mortys_nodejs with one test emulator. For example, after preparing
the app and local asset route, run

```sh
node tools/android-server.js --route-app --scruffy-fixture --emulator "$ADB" emulator-5620
```

This interactive option alternates MortyScruffy and MortyDefault spawns.
It installs an insert trigger in the disposable MariaDB only. A Scruffy
encounter starts with next_roll 0, so use a chip on turn one. Later rolls,
IVs and variants remain random. Do not combine with --wild-fixture.
Use a level-5 lead, four open storage slots, at least four chips and
three Mr. Meeseeks Boxes. The observed Android 2.41.0 build 602 run used
a saved test account with No Dinos alone in Deck A, ten chips and three
boxes. The launcher does not provision those items.

For each battle the host called POST /session/room-details with the
fixture session_id and chose the first wild_morties entry matching the
required morty_id. POST /session/battle-wild-morty with session_id and
that wild_morty_id while Unity is in WORLD. Wait for Unity to return to
the map before querying the next spawn. All seven starts used this
shortcut. Item selection, evolution, deck changes and learning used Unity.

1. Catch four level-5 Scruffys with Item ? Morty Manipulator Chip ? Use.
   Four CAUGHT receipts referenced four different rows. Six chips
   remained. Each Normal Scruffy went to Day Care with 125 XP.
2. From Mortyland's portal walk south then west to Day Care (22,34).
   Choose Evolve Mortys, select a recipient and blend all three donors.
   In this run the first UI row was the last capture. It retained the
   numeric row and IVs (HP 3, attack 0, defence 8, speed 3). Its public ID
   changed. Only one Unkempt remained, at 21 HP and 125 XP.
3. Choose Storage ? Deck A ? Edit. Add Unkempt, remove No Dinos from
   the deck and exit. Check the deck contains only the evolved public ID.
4. Defeat three level-5 MortyDefault opponents using one Mr. Meeseeks
   Box per fight. Three awards of 35 XP yielded 160, 195 and 230 XP.
   The third crossed 216 XP. Unity showed level 6, 23 HP, 11 attack,
   12 defence and 12 speed. The row retained the original IVs and gained
   EVs (135,135,135,120) in the same order. All three boxes were spent.
5. Acknowledge the level panel. Unity announced Fixer-Upper and sent
   POST /session/owned_morties/learn-attacks (200). No slot replacement
   was required.
6. Force-stop the app, sign in again and inspect MortyPad ? Your Mortys
   ? Unkempt ? Stats. The sole fighter retained level 6, 23/23 HP,
   Slam at 12/12 AP and Fixer-Upper at 18/18 AP. MariaDB still held
   the same evolved ID, 230 XP, IVs, EVs and both attacks.

Run `node --test --test-name-pattern="Scruffy journey" test/wild-rosters.test.js`
to check the launcher draw order, an unaffected ordinary opponent and
an unaffected subsequent roll. This rehearsal tests a successful capture
path. It does not establish original capture odds or ordinary spawn weights.

Local PNG SHA-256 fingerprints

- scruffy-daycare `7cc3909c95b31cc52eeccaaf66da0a922fed9b965fbe4d2318fda9bca70c94a7`
- scruffy-four `affde2a926a2823dc11c1b325666b80fef3e9cfb1737955609c23c84a9f7fd08`
- scruffy-evolved `cff7fd5564fbbe3a66d49a97676e2e60cca4cd6ee005cd55992277b2e0cea165`
- scruffy-level `1d957cd6e93f3952f6df1a1f5b66d62f36c53173faf0fd9f9bf6dc02cdec34c7`
- scruffy-fixer `d57289dfb6e4508c22ccfe2c5695369f55c628c4743ec6758934e94f06679c90`
- scruffy-reload `49b24873ccc31046352222cdc7e10081fd88b9d588dc2430e02518758553fad3`
