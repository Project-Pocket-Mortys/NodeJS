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
physical row with the original IVs. Android UI playback remains unverified.
