# Wild capture and combat in the isolated Node profile

Use a disposable Node database with migrations 001 through 007 in order and PM_NODE_GROWTH=campaign-v1. Keep the default service separate. This work uses the existing Node spawn pool. Encounter generation and the capture rule are multiplayer replacement policies.

## Default Node chip handling

The default PvWM resolver now charges one ItemMortyChip on each resolved attempt, including a miss. It shares the [campaign stock and capacity rules](node-items.md) without requiring growth tables. The default HP-based catch roll remains unchanged. None of these defaults establishes original server probabilities.

The default server uses the [campaign stat calculation](node-growth.md)
for new wild opponents at the lowest active party level. This replaces
the fixed 20 HP and 5 attack, defence and speed. It draws the three IVs
once for the encounter, derives HP IV from their average rounded down
and starts EVs at zero. The private turn and profile retain actual damage
and the same four stats on capture. The default database has no growth
table. It persists the stats alone. Use campaign mode from encounter
start to retain IVs and EVs for evolution and XP.

The level-50 regressions in `test/legacy-capture.test.js` use attack,
defence and speed IVs of 0, 8 and 16. Both opponents have 113 HP,
fall to 106 HP after one hit, survive a capture rollback and heal to 113.
Scruffy has 40 attack, 53 defence and 61 speed. Rabbit has 48, 56 and 62.
These fixtures apply the existing Node campaign policy to default wild
spawns. They do not establish original multiplayer base values.

From pocket_mortys_nodejs run the default check separately from the
campaign checks in [Android bootstrap](node-android-bootstrap.md).

```sh
node tools/android-server.js --check --default-capture
node tools/android-server.js --check --default-capture --emulator "$adb" emulator-5616
```

The launcher imports only the original schema, registers a fresh test
account, gives it one chip and fixes the catch roll at zero and move rolls
at 0.5. It sets the starter's speed to 30 for predictable ordering, stages
a level-six Cry, checks the Defence reduction and AP debit, then retreats
and stages Noxious Fumes in a synthetic slot on a level-five starter.
A second battle checks the poison flag, tick and remaining HP before
retreat. The fixture restores the starter's original moves and health
for the catch. The room
spawn and stat rolls are normal. It checks the stat range, attacks once,
captures, signs in again and compares the full owned record, including
remaining HP and AP. After the catch, the fixture puts the starter at
1 HP and zero AP and starts another encounter. It checks that Struggle
forces a switch to the caught reserve without a counterattack. After
retreat, the fixture supplies a second chip and reorders the deck directly
in the disposable database during a new encounter. The fixture then temporarily changes the active fighter's
numeric row ID. The first capture request must return 409 and leave one
chip. After restoring the row ID, retrying in the same ready window must
send the catch to storage. After login the starter must remain fainted with no AP,
both catches must be present and the changed deck must keep its order.
The emulator command uses shell HTTP and SSE
transport. Neither command drives the Unity battle screen.

Both paths use the [multiplayer learnsets](node-growth.md) and AP maxima.
The replacement selection rule equips the last four eligible attacks in
level order, keeping source order for ties. Default encounters formerly
gave every species Fan Art, Wet Tongue, Scratch and Sniff and Lick.
The default resolver supports damage, recoil, drain, temporary stat
changes and ailments. Campaign mode retains growth inputs.

Each committed counterattack spends one AP on the selected slot and
reports its remaining balance in the private turn. With no AP left, the
opponent uses Struggle and sends no slot change. Capturing a level-5
Scruffy after one missed chip now preserves Slam at 11 of 12 AP. The
clinic restores it to 12. A rejected move or duplicate before the next
ready cannot spend more AP. Existing moves on previously saved fighters
remain unchanged.

New default encounters and campaign encounters use the same cumulative XP
bounds from `lib/growth.js`. For level L, starting XP and the lower bound
are L cubed. The upper bound is (L + 1) cubed. At level 100 the upper
bound is 1,030,301 and the level cap still applies. This is the existing
Node campaign convention. The former default used 5 XP at every level
and wrote null bounds on capture.

A default capture saves the encounter XP and both bounds with zero
evolution points. The private CAUGHT reward uses the same owned fighter
fields as player-details, including attack positions, lock flags and
evolution progress. This replaces the internal player_id field in that
nested reward. The public party update and deck placement rules are
unchanged. No existing saves are rewritten. Default captures still lack
verified IVs and EVs and do not qualify for campaign growth.

Run `node --test test/legacy-capture.test.js` from pocket_mortys_nodejs.
The default tests compare levels 1, 5 and 100 at battle start, capture and
profile reload. They also cover storage fallback and commit recovery.
The Android shell room check uses campaign mode and compares its capture
reward with the profile after rejoining the room.

The owner sends /session/battle/ready and then /session/battle/move with type ITEM, move_id ItemMortyChip and the living lead's owned_morty_id. One ready permits one ITEM, ATTACK or SWITCH. See [default wild battle items](node-items.md#default-wild-battles) for healing, revival, AP and Meeseeks. A resolved attack closes that opportunity. A missing chip, full collection or failed SQL write leaves the opportunity open. A missed catch requires another ready. Requests bind to the current encounter and turn before the session lookup. There is no client nonce to distinguish a retry sent after the next ready from a new request.

The account lock covers the chip, collection, MortyDex and optional active deck update. A full, missing, ambiguous or unreadable deck leaves the new Morty in storage. A disconnect detected before commit rolls back the transaction. The room replacement and private turn frames follow commit. A disconnect during or after commit can lose the response. Reload player details to recover the durable inventory. The default battle itself is in memory and cannot resume after process loss.

Default capture records the deck slot, deck row and ordered member row
IDs privately at admission. Before adding the catch it locks the current
deck and verifies those identities, ownership, species and order. A
different active deck, a replaced row, a missing member or an empty deck
using the first-owned fallback leaves the catch in storage. The private
reward reports `added_to_active_deck: false` and no party update is
broadcast for that catch. Switching fighters during battle leaves the
saved order intact and still permits automatic placement. This is a Node
save-preservation rule. Campaign captures continue to go to storage.

Run `node --test test/legacy-capture.test.js` for replacement, reorder,
missing reserve, fallback, switch and duplicate request checks. The
`--default-capture` rehearsal above covers both placement outcomes.

The default wild resolver now saves retaliation damage with the chip or attack cost. It locks the living lead and checks its saved HP against the battle snapshot. Attacks also check the equipped slot and AP, consume one point and send the remaining AP in the private action. Struggle requires all equipped moves to be exhausted. A winning attack receives no counterattack. A knockout with a living reserve leaves the fighter at zero HP. Terminal defeat restores the battle party at the Healing Center. A failed write leaves the same ready turn available and sends no result.

For moves composed entirely of Hit and Absorb effects, the default
resolver uses the campaign calculation in lib/wild-combat.js. This
covers 222 single hits, 47 opponent-only hit chains and 30 additional
moves with recoil or drain in the current catalog. It applies accuracy, critical rolls,
variance, level, attack, defence and elemental modifiers. A miss costs
AP. Damage stops at remaining HP. Retaliation uses the healed HP after
an item and the incoming fighter's defence on a voluntary switch.
Attack order follows effective speed at turn start. The player acts first
on a tie or when speed is absent. A faster knockout cancels the slower
action without spending the slower fighter's AP. The server still checks
that the interrupted move was legal. Items and switches retain priority.
The resolver plans on copies, checks the
locked fighter's stats and applies the live turn only after commit.

A level-5 Outburst with 40 attack against 9 defence deals 13 at neutral
element and rolls of 0.5. The level-5 Slam counter with 8 attack against
10 defence returns 6 under the same conditions. These are replacement
server fixtures. A rollback leaves both AP balances and HP untouched.

Absorb heals the attacker from actual damage, capped at missing HP.
A counterattack starts from the HP left by the player's action. A later
capture keeps any HP regained. For example, Bottom Feeder dealing 16
damage restores only five HP to a fighter at 15 of 20. A six-point
counter then leaves 14 HP. An SQL failure rolls back both HP and AP.

The default resolver follows the campaign knockout rule. Recoil can
faint the user of a move, including Struggle. A fainted player with
a living reserve must switch if the opponent survives. Simultaneous
knockouts give a win only with a living reserve. A wild opponent that
faints from its own counter ends the battle in the same turn, retaining
the item or switch result. These are replacement server rules.

The default resolver also supports 320 moves that include Stat effects
without ailments. They share the [campaign arithmetic](#temporary-battle-effects).
Modifiers live on the battle, with a separate set for the wild opponent
and each owned ID. The first attack can change the second attack's damage
in the same turn. Speed changes affect ordering from the next turn.
Only a committed turn updates these modifiers. They follow the fighter
across switches and expire with the battle. No base stat is rewritten.

Run `node --test test/wild-stage-catalog.test.js test/legacy-capture.test.js`.
The catalog test uses an accurate, nonlethal turn for each stat chain.
HTTP tests cover switching, rollback, retreat and re-entry, a faster
defence buff, and a speed reduction followed by a knockout. The Android
shell check covers Cry, AP and retreat. Stat animations remain unverified.

The remaining 71 moves include Poison or Paralyse, bringing default
coverage to 690 catalog entries including Struggle. The tests exercise
each ailment chain with accurate rolls and a surviving target. They
check effect order, recipient and AP cost. This measures server coverage.
Original multiplayer probabilities and Unity animations remain open.

The default battle keeps temporary flags in memory per fighter, including
reserves. The [campaign ailment rules](#temporary-battle-effects) determine
whether paralysis blocks a move and when poison ticks. A blocked action
emits PARALYSED without an AP debit. An ordinary attack and any subsequent
POISONED delta each show the HP immediately after that effect. Poison can
end the fight on a forced replacement. In that case a single turn result
contains both SWITCH and POISONED. A successful chip ends the turn before
poison, preserving damage without carrying flags into the collection.

The original schema needs no migration for these flags. A failed write
discards staged effects. A party member with missing damage inputs still
uses the old damage fallback of seven on attack and one to three on
retaliation, including for mixed damage and ailment moves. Paralysis
can still prevent that action. The default resolver does not award
campaign growth.

Run `node --test test/legacy-capture.test.js` from pocket_mortys_nodejs. The baseline HTTP fixtures use deterministic catch rolls, private and room callbacks, database triggers that reject deck or HP updates and a simulated encounter removal before commit. Android rendering and timing on this path remain unverified.

## Switching in default wild battles

The [Android 2.41.0 switching capture against the PHP replacement](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/android-battle-switching.md) shows a voluntary switch to a one-HP reserve, a knockout, a forced replacement and a retreat. It establishes the client request fields and accepted sequence. The counterattack and turn costs follow the replacement policy.

* After ready, send SWITCH with the outgoing owned_morty_id and the incoming instance ID in move_id. The private result identifies the incoming member in both the SWITCH action and player.active_owned_morty. Deck order stays unchanged.
* A voluntary switch takes one counterattack against the incoming member. A knockout after a switch, attack or failed chip returns FORCE_SWITCH when a living teammate remains. The spawn stays in battle. A knockout with no living reserve returns LOSE and releases the spawn.
* After FORCE_SWITCH, send ready and SWITCH from the fainted member. The replacement takes no counterattack. Send ready again for the next ordinary turn. Switching consumes no AP or items.
* The account transaction checks the saved party before committing a switch or a knockout with reserves. A stale roster, invalid target or failed HP write leaves the turn open. Only a committed switch changes the active identity in memory.

Run `node --test test/legacy-capture.test.js` for the disposable baseline HTTP checks and private frame assertions. The reserve also attacks and captures in two fixtures. The tests verify the original deck order and saved damage after the battle. Unity playback against Node remains open.

## Default wild countdown and abandoned battles

The [Android timeout rehearsal on the PHP replacement](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/android-battle-timeouts.md) verifies the 30-second selection timer and the ABANDONED result in the client. The 180-second wait for ready follows the Node campaign policy. Both deadlines are process-local on the default server.

The default server requires a live stream for the initiating session. It records the seen species before publishing battle:start and keeps internal session metadata out of that frame. A failed start releases the spawn. A successful start or nonterminal turn allows 180 seconds for ready. One ready opens a 30-second selection window. Another ready cannot extend it. If the turn reaches the deadline before the transaction requests commit, the transaction rolls back. An already issued commit may finish after the deadline.

Expiry releases the trainer and wild Morty in the room and sends the owner a single battle:turn-result with outcome ABANDONED, battle_abandoned false, empty turn_datas and empty player and opponent objects. No item, attack or reward is applied by the timer.

From pocket_mortys_nodejs run `node --test test/legacy-capture.test.js test/wild-countdown.js`. The short tests advance in-memory deadlines and replay timer callbacks. The separate countdown uses real elapsed time and two HTTP event streams, checking privacy, room release and unchanged inventory, party and deck. These are server tests with synthetic accounts. Android UI playback against Node remains open.

## Evidence

* The [Android capture trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-capture-native.md) identifies the campaign chip routine at 0x166a0d0 and multiplayer opponent classification at 0x158cb1c. A private integer from 0 through 254 succeeds at or below floor(1020 times maximum HP divided by 12 times current HP), with binary32 rounding. No tutorial override is applied.
* [Generation and ownership](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-capture.md) use the first living active deck member's level, campaign IV generation, zero EVs, species bases and up to four latest eligible moves with full AP. The Node room spawn determines the variant. The Android opponent has ID 00000000-0000-0000-0000-000000000002. Its room spawn ID and eventual owned UUID are separate.
* [Damage arithmetic](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-hit-damage.md) and [recoil](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-self-hits.md) inform 222 direct attacks and 468 additional definitions. Speed decides initiative with player priority on ties. Wild selection scores reachable power and effectiveness. A move spends one AP when executed, including misses. Struggle requires exhausted slots and can cause recoil after a knockout.

## Lifecycle

1. POST /session/battle-wild-morty reserves a world spawn for a session and writes the opponent, hidden inputs and initial roll in wild_encounters. Only the owner receives battle:start.
2. POST /session/battle/ready opens one 30-second window and emits battle:move-timer-started. POST /session/battle/move consumes that window on a resolved ATTACK, ITEM or SWITCH. RUN can exit without ready. A forced switch gets no retaliation. After expiry the battle ends as ABANDONED.
3. ITEM with move_id ItemMortyChip checks the actor, spawn, opponent snapshot, inventory, storage capacity and available retaliation before resolving. Either roll costs one chip. Rejecting a full collection before charging is a local safeguard. A failed attempt gives the opponent one action. A capture retains current HP, AP and growth inputs in storage. The active deck stays unchanged. The database transaction includes stock, owned row, growth, dex and encounter result. An error rolls it back.
4. Private battle:turn-result carries the ITEM success flag, changed stack and any MORTY reward. Room listeners receive spawn and player state updates. A terminal capture or victory replaces the spawn. A timeout, retreat, defeat or owner disconnect releases it. Closing a superseded SSE connection leaves the current connection and battle intact.

## Room changes during combat

Default turns in `lib/legacy-turn.js` and campaign transactions in `lib/wild-encounter.js` require the saved player and room to match admission. Previously a successful room exit or transfer changed that room mid-battle. The next move could no longer settle the encounter, leaving the opponent reserved until cleanup.

In both server profiles, `/session/join-room` and `/session/leave-room` return HTTP 409 with `{"success":false}` during an active battle or a concurrent party reservation. This covers both sides of a friend match and leaves unrelated trainers free to travel. This includes same-room joins, which reset placement and publish room events. Finish the fight or retreat before changing rooms. Session replacement, disconnect and idle cleanup retain their own settlement paths.

The handlers share the existing single-process party reservation with wild, bot and event starts. A transfer that starts first holds it through room publication. This is a local consistency rule. The original server response and Android navigation during combat remain unverified.

The HTTP cases in `test/wild.test.js` interleave both request orders, check the saved encounter and position, and verify the ready player can still retreat and transfer. The paid Fight Pit case in `test/arena.test.js` checks a rejected exit followed by retreat, replay and successful leave with one two-coupon debit.

Default coverage in `test/legacy-capture.test.js`, `test/legacy-bots.test.js` and `test/battle-views.test.js` checks capture after rejected transfers, bot admission, retreat and both friend participants. If the trainer already left before the bot reservation, the existing proximity check rejects the missing position with HTTP 403. The emulator network check `node tools/android-server.js --check --default-capture --emulator "$adb" emulator-5616` attempts to leave and rejoin during a bot fight and to leave and transfer during a ready wild turn. The original fights must remain playable.

## Temporary battle effects

Migration 007 stores stage and party condition maps by encounter. Enemy flags live with the current opponent snapshot. Neither map is exposed as a private turn field. The [PHP stage reference](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-stat-effects.md) supplies fractional stage accumulation and floored modifiers. The [critical bonus rule](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-critical-moves.md) retains Current_move_crit until battle end. Next_attack expires after one damaging definition even on a miss. Switching retains each instance's modifiers.

The [ailment evidence](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-ailments.md) supports a paralysis skip below 0.2 without spending AP. Poison checks the enemy first and stops on knockout. Direct knockouts defer ticks until a forced replacement. Poison knockouts do not produce another tick on replacement. Temporary flags do not transfer to a capture or a new battle. These rules use campaign arithmetic as a multiplayer replacement policy.

## Reproduce

From the clone root with Node 24, Docker and the pinned PHP clone available locally, run

```powershell
node pocket_mortys_nodejs/tools/export-hits.js ../pocket-mortys-php-server
git diff --exit-code -- pocket_mortys_nodejs/lib/single-hits.json pocket_mortys_nodejs/lib/hit-chains.json
Set-Location pocket_mortys_nodejs
npm ci --ignore-scripts
node --test test/shop.test.js test/evolution.test.js test/growth.test.js test/wild.test.js test/effects.test.js
```

Fixtures use local HTTP, disposable MariaDB and two loopback SSE clients. Tests exercise all 1,530 reference rolls, nine damage examples, concurrent capture, forced rollback, storage and stock rejection, retry, real stream replacement, privacy and timeout. Roll overrides are SQL fixture writes only.

## Remaining verification

* The automated sweep covers all 690 definitions at both random draw extremes and all 56,400 species and level combinations. Every fresh loadout has a selectable move and 56,191 include direct damage. These counts do not verify original multiplayer probabilities or Android playback.
* Live party state, spawn reservation and timers still require a single Node process. The SQL ledger survives restart but does not restore active battles or replay undelivered SSE. A retry after a later ready is indistinguishable from a new move. Completed battle IDs return 404 once removed from memory.
* Test on the Android emulator using an isolated Node route after user review of the terms. Check sentinel rendering, attack order, failed roll, success animation, storage and AP after reconnect. Verify the second account sees only public room changes.

## Data-only restores after evolution or release

Before opening a restored campaign database to clients, preserve the
source AUTO_INCREMENT values when available. A data-only dump omits them.
After restoring the [Spoon family](node-growth.md#ordinary-spoon-captures-and-fork-progression),
the highest surviving owned row was 34. The three consumed donors still
had unique capture receipts for 35, 36 and 37. The first new capture tried
35 and returned HTTP 500. MariaDB rolled back the chip and the new Morty.

For a fresh, offline MariaDB copy with the campaign migrations applied,
run the following from the server directory in a MariaDB client connected
to that copy, after importing data and before allowing writes.

~~~sql
SOURCE tools/restore-owned-sequence.sql;
~~~

This raises the next owned ID above the maximum saved owned row, capture
or wild and bot XP reference. Growth and AP rows have cascading foreign keys.
The command may issue ALTER TABLE, which commits implicitly. Run it outside
a transaction. It leaves a higher sequence alone. It cannot reconstruct
unreferenced deleted IDs or correct IDs already reused. Restore a fresh
copy if any assignments have already collided. This is an offline recovery
aid for the Node campaign schema, with no change to live request handling.

Run `node --test --test-name-pattern="data-only restore" test/wild.test.js`.
The MariaDB fixture keeps all three receipts, repeats the repair and
captures the next opponent using one chip. It also checks both XP tables
and preserves a higher sequence after the largest history row disappears.

## Worker restart

Run `node --test test/restart.test.js` from pocket_mortys_nodejs. The parent owns a temporary MariaDB and starts three Node workers in sequence. The fixture supplies two chips, one Mr. Meeseeks Box, a Shiny Scruffy spawn, a successful capture roll and daily capture and item-use objectives one action short of completion.

1. After both counters reach their targets inside the transaction, the first worker exits before sending COMMIT. MariaDB rolls back the new Morty, chip debit and challenge progress. Both chips remain. The two counters stay at four of five catches and two of three item uses.
2. The next worker retries in a new battle. It exits immediately after MariaDB acknowledges COMMIT, before challenge completion, battle results or the HTTP reply can reach the player. The first two workers use synthetic stream callbacks to coordinate these exits.
3. The final worker rejects stale battle IDs. The trainer signs in again through HTTP and opens the returned SSE URL. The profile shows one chip, the same starter deck and one new Shiny Morty in storage. Both challenges are pending without replaying the lost events. The old session cannot claim them. Racing two claims per assignment grants exactly 750 coins and one Serum in total.

The trainer places Scruffy in deck 1 and defeats a second level-5 Scruffy with the box. The test compares the private turn result, reloaded profile and growth record. XP advances from 125 to 157. IVs stay unchanged and the HP, attack, defence and speed EVs become 45, 35, 40 and 40. A repeated finishing move fails. These tests exercise server processes, HTTP, MariaDB and SSE. The Shiny challenge and claim sequence has not been repeated in Unity.

A successful new campaign encounter retires that player's stale ACTIVE rows in the same transaction. This single-worker recovery policy uses the existing 180-second event readiness window plus a second for timestamp precision. It is a replacement policy. Event admission checks run first. Failed admission, recent receipts, terminal outcomes and other accounts remain unchanged. Migration 013 adds an owner, outcome and timestamp index for this lookup. The fixture ages a receipt using SQL and injects a late update failure to verify rollback. It does not wait for a physical timeout.

There is no automatic replay of a lost event or restoration of an in-memory battle. An old active row can remain until a subsequent successful admission after the cutoff. No refunds, grants or battle rewards are generated by cleanup.

### Android capture after a committed move loses its reply

From pocket_mortys_nodejs, run the automated check or use an isolated
Android 2.41.0 (602) test installation on user 0 with the diagnostic
routing setup. The manual command assumes ADB and the optional
[English preview](node-moving-mortys.md#optional-english-text-preview)
are available. Omit the preview flags for standard bundles.

```powershell
node --test test/android-capture-restart.test.js
node tools/android-capture-restart.js $adb emulator-5620 --shop-preview --hunt-text-preview
```

1. Wait for Ready, then launch Unity using the attached relay. Use a
   disposable trainer. For a data-only import preserve the new room IDs,
   map the trainer to a fresh room and run tools/restore-owned-sequence.sql
   before login with no writers. Retired capture IDs can exceed the
   largest surviving owned ID. The first restore hit duplicate ID 35
   after Spoon evolution, rolled back and retained 19 Mortys and four
   chips. Reserving historical IDs allowed the next insert at 38.
2. Start a wild encounter and use a Morty Manipulator Chip. The launcher
   leaves capture rolls alone. For this specific run the test host selected
   a normal Scruffy from room details, requested battle-wild-morty and
   set next_roll=0 on the single matching ACTIVE turn-zero encounter
   before selecting Item in Unity. Only the first successful catch
   terminates the worker, immediately after the SQL commit and before
   the challenge notification, turn result or HTTP response.
3. Leave the parent running. It keeps the database and relay, checks exit
   code 72 and starts a replacement on the same port. After Replacement
   ready, tap Play. For a cold launch use rearm in the launcher first.
   Check Items and Day Care > Storage > Deck B > Edit > Owned > Stats.
   Force-stop the test app and enter stop to dispose of the fixture.

Unity showed ES_CLOSED and returned to login. Play restored the world
without an app restart. No automatic move retry was observed. A later
BATTLE_TIMED_OUT appeared after reconnect. Play restored access again.
The profile retained Fork in Deck B at 13/28 HP,
20/750 storage and three chips. The single new CAUGHT record on turn one
linked to row 38 with 512 XP. Unity matched MariaDB for level-8 Scruffy,
26/26 HP, 11 attack, 13 defence, 13 speed, Slam 12/12, Fixer-Upper 18/18
and Flail 10/10. These are replacement-server observations.

Each automated case uses two separate workers with real HTTP and SSE.
It checks the dropped reply and stream, absence of a turn result, a fresh
login without battle replay, HTTP 404 on explicit move retry and 401 on
the stale session. After commit the chip count drops from one to zero and the collection
grows from one to two. Before commit the starter and chip remain. Both
cases compare actual owned IDs against the fresh profile. It does not simulate Unity timers.

#### Android rollback before commit

Append `--before-commit` to the launcher command above on a fresh fixture.
The worker now exits with code 71 when the first successful chip would
commit. Closing the SQL connection rolls back the transaction. Wait for
Replacement ready and tap Play once. Keep Unity in the foreground without
starting another encounter while observing the watchdog. Use the UTC
timestamps on the launcher route logs. Request bodies and session URLs
are unnecessary.

Android 2.41.0 (602) used a restored copy of the 20-Morty trainer above.
The host requested a new normal Scruffy (level 8, 25 HP) and pinned its
first roll to zero. The Android player selected the chip with Fork at
13/28 HP. The launcher recorded ready HTTP 200 at 17:14:34.023 UTC on
2026-12-31 and worker exit at 17:14:51.973. Unity showed ES_CLOSED.
Play logged in at 17:15:14.319. Items still showed three chips and 127
credits. MariaDB retained 20 Mortys, ten CAUGHT receipts and the prior
Scruffy in row 38. The interrupted encounter remained ACTIVE on turn zero
with no captured row. No refund or replay was necessary.

With no further battles, ping-dynamic still returned 200 at 17:17:14.994.
The next session/state completed at 17:17:34.846, 180.823 seconds after
ready. Unity logged a thread abort around that second and displayed
BATTLE_TIMED_OUT on returning to login. This is a timing correlation,
not an exact measurement of the disconnect instruction.

Play succeeded again at 17:17:52.114. The interrupted receipt was still
ACTIVE. The host requested a fresh normal Rabbit at 17:18:05.327, past
the 181-second cutoff. This changed Scruffy to ABANDONED on turn zero,
raising the abandoned count from 15 to 16. Unity displayed level-8 Rabbit
and accepted Run. The new receipt ended RUN on turn one. The trainer
returned to WORLD with no ACTIVE encounters, 20 Mortys and three chips.

Local PNG SHA-256 fingerprints

- rollback-chip-before `394338acdddd171fb41f72253af96d285e1bc4f7a091fcdc5440fd79c050f7bc`
- rollback-closed `f7cb24fc29a36e080f4225b30934ff2946b784f298996ce9b6eb8ef90e0353fb`
- rollback-chip-after `7fb1fc4e932e1592fc04f876c6dcaca03a7a61c7add1ea6a730107c8ce4fefab`
- rollback-timeout `c59ae6146a6192b641cefb46d561c425da9bd57a8691120dd761c64f33fbec64`
- rollback-run `9407d01d1fdaa1e6c8b3bfbd5ef0087f4e1dc709819f436997b6e4cc0cd9b797`

#### Delayed disconnect after Play

Check the session again after at least 200 seconds in the foreground with
no new battles. Record the ready response, stream closure, Play and any
second disconnect separately. Early profile reload alone missed this
failure. Compare with a force-stop and fresh launch after ES_CLOSED on
another disposable save. Never retry the chip to restore the session.

On a second --before-commit run with the same starting save, the host
selected a normal level-8 Spoon (26 HP) and again fixed the first roll
to zero. Ready completed at 17:20:34.671 UTC, worker exit at 17:20:50.062.
At ES_CLOSED, force-stop the app, enter rearm in the launcher, then
launch again through the attached relay. Leave the parent running.
Do not clear application data.

```powershell
& $adb -P 5038 -s emulator-5620 shell am force-stop com.turner.pocketmorties
# Enter rearm at the fixture prompt before the following command.
node tools/unity-preflight.js $adb emulator-5620 --launch
```

The Unity PID changed. Multiplayer logged in at 17:21:48.223. No second
disconnect appeared through the 17:25:20.159 successful ping, almost
212 seconds after login and 285 seconds after ready. Items showed three
chips and 127 credits. MariaDB retained 20 Mortys and ten CAUGHT receipts.
Spoon was still ACTIVE at turn zero without an owned row. Restarting the
app helped in this run. It does not resume battle or retire a receipt.

Local PNG SHA-256 fingerprints

- cold-spoon-closed `ad7c6e2c4383cbba19ea9d73e3199983a86fb04f209ea2e3e45f3d752bd1384c`
- cold-spoon-world `750e0ae3965bba7f64a2497aa43a2f516145927ec30a02dc27e7183880baf34a`
- cold-spoon-chip `d502e0995da4fcfc931f84a75099b27051048ffdcb5223f4991cede28cd39029`

The leading explanation is an Android watchdog surviving Play. Compare
the [ready callback](https://github.com/Project-Pocket-Mortys/PHP/blob/83ef8cd36b19c5922e18f9be14726a4ee8f0a68b/docs/protocol/bot-start-native.md)
and [timeout disassembly](https://github.com/Project-Pocket-Mortys/PHP/blob/1b6f022470aec8c0c2dca3b55886b0e6a1aed41c/docs/protocol/battle-timeout-contract.md).
Rechecked the ARM64 library identified there using Capstone 5.0.7.
All addresses below are RVAs.

* Ready success (NONE, 4) writes 180.0 to +0xa8 at 0x1789890?0x1789894.
* BattleTurnResultHandler clears +0xa8 at 0x1788f40. The injected exit
  prevents delivery. Leave clears +0x70, +0x80 and battle references at
  0x17871a8?0x17871b4 without a corresponding store to +0xa8.
* UpdateTimeOut passes reason 11 (BATTLE_TIMED_OUT) to Disconnect at
  0x178728c?0x1787298. This timer is separate from the move countdown.

Both Play runs showed those messages in that order. Neither directly observed
the timer value or object lifetime across login. Keep the diagnosis
provisional. Do not synthesize a turn result or change server deadlines
based on this trace.

Local PNG SHA-256 fingerprints

- capture-restart-4 `734b7dbe79f7be80a6375062135d853ce283816e62af00397847ab8e265b851a`
- capture-restart-closed `7023e015608df607e5937214f575a04765041e5f8eb07adb649db00e3449eb21`
- capture-restart-3 `674d971076c4623d7e2a0d45ba76b0b6ae6bb1b242a422af476a320699b69fc6`
- capture-restart-owned `2dd00e3e2ddedeb6d332aa77d1f56c39503e3b7520f34ea238594bd84981f542`
- capture-restart-stats `1360745149a9239c151495c8929363ea26df8775a8c0ee30966a272d9b1fac41`

### Event entry after a worker interruption

Fight Pit, Killer Asteroid and Moving Mortys now check for another ACTIVE
campaign battle owned by the trainer before committing entry. Each mode
first applies its own expiry rules. The shared check runs after stale row
cleanup, under the same account lock as payment. A remaining battle rolls
back the new entry, including energy, permits, coupon charges and any newly
generated hunt opponent. The server sends no second battle start.

This extends the Node recovery policy across modes. A recent unfinished
wild or bot encounter can also delay event admission for up to 181 seconds
after its last saved update. A previously purchased hunt pass remains paid.
The check does not resume a battle or provide general multi-worker support.

Run `node --test --test-name-pattern="lost (raid|pit) worker" test/raid.test.js`
from the server directory. These HTTP tests remove the in-memory battle,
verify the saved encounter and wallet, then age the receipt and retry.
They cover both directions between Fight Pit and raids and a raid followed
by a paid hunt.

### Returning to the world after an interrupted event

With an event profile enabled, an ACTIVE encounter linked to one of its
matches reserves the trainer's party for the same 181-second interval.
Wild, bot and campaign quest starts check this before generating opponents
or publishing a battle. A rejected request returns HTTP 409 and releases
the spawn. A different trainer can continue playing. An ordinary wild or
bot receipt alone still allows immediate restart.

Campaign starts check inside the account transaction. The older room bot
handler checks before assembling the battle and ignores expired receipts
without changing them. Its in-memory reservation covers only this worker.
Keep the same event profiles enabled across restarts. Disabled profiles
do not query their optional match tables.

The raid tests exercise both bot paths, wild entry, expiry, a second
trainer and immediate wild retry. The Fight Pit and Moving Mortys tests
also try a wild start while an event receipt survives in MariaDB.
Run `node --test test/raid.test.js test/arena.test.js test/moving.test.js`.

## Generated room encounters and Android spawn events

On Android 2.41.0 ARM64, REA 6.8.0 identified libil2cpp.so SHA-256 `ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`. Ghidra 12.1.4 with the IL2CPP method and string mappings shows NetworkRoomAPI.WildMortyAddedHandler at RVA 0x17b19e0 deserializing the event and passing the resulting dictionary directly to UpdateWildMortyFromDict at RVA 0x17ae814. That method indexes wild_morty_id on the dictionary and converts it to player_id. It also checks the top-level placement field and constructs the opponent's coord mapping.

The former replacement event nested the spawn under wild_morty. Use the same top-level projection as the initial SSE snapshot, excluding the internal is_shiny roll. The public sequence after a capture or victory removes the previous ID and adds the replacement before restoring the player's WORLD state. The capture reward stays private. The two-account regression in test/wild.test.js checks a neighboring stream after capture.

Node's placement pools overlap at (49,84), (24,57) and (24,76). Filter occupied tiles when generating bots, wild opponents or a single replacement. This is a local collision rule. The existing spawn counts, tile pools, species weights and variant odds are unchanged. The seeded HTTP regression reproduced a bot and wild spawn sharing (49,84) before the fix.

Run `node tools/android-server.js --check` against the disposable launcher. It uses the normal room population and host UDP position, opens and retreats from all three bots and seven wild opponents, then captures the eighth with a fixture roll of zero. It checks the replacement SSE against a fresh join and reloads the collection and chip count. The optional emulator transport check does not establish Unity rendering or tile accessibility.

See [room battle delivery](node-integration.md#room-battle-delivery) for disconnected starts, spawn release and same-session retries.

## Readiness and storage recovery

A campaign wild or bot encounter now waits up to 180 seconds for READY
after admission and after each CONTINUE or FORCE_SWITCH. This applies
Node's existing event readiness limit to ordinary campaign encounters.
It is a local timeout policy. A scheduled encounter still ends at its
earlier event deadline. A valid READY replaces this timer with the existing
30-second move window. Pings do not extend either timer.

An overdue READY can release the reservation even if the timer callback
has yet to run. Expiry records ABANDONED at the current turn, restores the
opponent to WORLD and sends one private result. It never spends another
item or awards a victory. Legacy and human battle timers are unchanged.

Run `node --test test/wild.test.js test/growth.test.js` from the server
directory. The tests exercise the scheduled callback before READY and
after a failed chip, a late bot READY and a duplicate timer delivery.
A separate test sets storage capacity to one for a trainer with a single
starter. A full-storage rejection preserves the chip and the original
move deadline. A five-coupon upgrade allows two racing capture attempts
within that window. One capture, one chip debit and 101 slots survive
profile reload. This sequence tests HTTP behavior. Android's ability
to open the storage shop during a turn remains unverified.

## Requests delayed during a turn

Campaign READY and MOVE requests retain the battle instance, turn number
and selection deadline seen before authentication begins. After the
asynchronous lookups, a changed turn or readiness state rejects the
request with HTTP 409. Authentication and participant checks still run.
A missing battle returns the existing 404. This guards requests already
in flight. A new request first received after the next READY still has
no client turn number to distinguish it from an intentional repeat.

The shared resolver also rechecks the move or readiness deadline after
locking the encounter and reading event state. The timer cannot settle
while a move holds the party reservation. If this wait crossed the
deadline, commit ABANDONED at the original turn. In particular, a queued
Fight Pit RUN cannot apply the retreat penalty after that cutoff. Entry
energy stays spent.

Run `node --test test/wild.test.js test/arena.test.js`. The HTTP tests
delay a duplicate chip across a failed capture and the next READY, a
duplicate READY across the turn, and an early chip across READY. The
Fight Pit test holds the encounter row with a separate MariaDB connection
and advances the clock while the retreat is queued.

## Expiry after turn writes

The isolated campaign checks the current move deadline or pre-READY cutoff
again immediately before asking MariaDB to commit. Party, item and challenge
writes may have waited on locks after the encounter check. Expiry at this
point rolls the transaction back. While the party remains reserved, the
server settles the original turn as ABANDONED and returns HTTP 409. Event
window checks run first so teleport and event cleanup retain their own
retry behavior. The check cannot cancel a COMMIT already sent to MariaDB.

The wild and Fight Pit HTTP tests above also force expiry with a successful
capture or a pre-READY retreat already staged in MariaDB. Check for a single
private abandonment, no captured Morty or extra growth row, unchanged chip
stock, a released wild spawn and a rejected retry. In Fight Pit the score
stays at 25 instead of falling to 15 and the entry still costs one energy.
The Moving Mortys teleport regression is in test/moving.test.js.

## Older saves in campaign encounters

The shared campaign encounter handler validates stored attack IDs, slot
positions and integer AP before resolving an attack. Duplicate IDs or
positions, fractional AP and balances above the shipped maximum return
409 without changing either combatant or consuming the ready turn.
The trainer can still retreat.

For a Morty without a growth record, a valid attack whose stored maximum
is stale uses the existing default attack repair rule. After the actor
takes its turn, the server saves the shipped maxima from
`lib/attack-ap.json` alongside the resulting balances. A faster opponent
that knocks out the actor first spends no player AP. A forced switch
leaves the list untouched. A terminal wild loss applies Healing Center
recovery, which also restores the shipped maxima.
Verified Mortys still require matching maxima. No growth data is inferred
for the old fighter. A newly captured Morty retains its own growth record.

Run `node --test test/wild.test.js` from the server directory. The older
save cases use HTTP and private event callbacks, reload the profile after
capture and check MariaDB for growth records. This is a replacement save
compatibility rule. Android playback remains open.

## Interrupted timer and capture delivery

For solo battles, Node now writes the private battle:move-timer-started
frame before it starts the selection clock and announces the room state.
A missing stream, a stream from another session or a rejected write
returns HTTP 409 with success false. The original ready cutoff stays in
force. After a successful write another ready request cannot reset the
clock. Human PvP uses its own two-player timer.

The default turn transaction and campaign non-retreat moves check the
current private stream again immediately before commit. If that check
fails the transaction rolls back. A replacement stream for the same
session can retry while the encounter is active and the original deadline
has time left. Normal disconnect cleanup can still abandon the encounter.
A successful server write cannot prove the client processed a frame.
A disconnect during or after commit can still require a profile reload.
These are local recovery rules. Android retry behavior remains unverified.

Run `node --test test/wild.test.js test/legacy-capture.test.js` from
pocket_mortys_nodejs. The fixtures inject a timer write failure and remove
the stream after capture writes. They verify chip stock and retry the
turn. The campaign fixture also checks session isolation, the saved
encounter and a single capture result over a new loopback SSE stream.

## Lost database acknowledgements

A dropped response to COMMIT can mean the transaction succeeded. The
Node worker retains the party reservation, discards that connection and
checks the saved result under a lock on a fresh connection. It sends the
staged response and private notifications only after confirmation.

* Campaign starts and turns check the server-generated battle ID, owner,
  room, expected turn number and outcome in wild_encounters. A continued
  fight advances the turn even though its stored outcome stays ACTIVE.
  An abandonment leaves the turn number unchanged. Paid entries share
  the same transaction as the encounter.
* A successful default catch has no encounter ledger. The server checks
  the inserted row ID, owner and new Morty UUID before reporting success.
  This check does not cover other default actions.
* When a second outage prevents the receipt check during a move, the
  worker returns HTTP 500 and retires the live battle. A possible wild
  victory or catch replaces the spawn to prevent another claim. This
  conservative local rule can retire a rolled-back encounter. Reload
  player details to see the durable inventory and collection. An unknown
  paid admission during a sustained outage still requires event and
  balance reconciliation before retrying.
* A lost private result after a confirmed capture leaves the saved catch
  intact. Reconnecting does not replay a turn. Repeating the move for
  that closed battle returns 404.

Run `node --test --test-name-pattern="uncertain|dropped capture" test/wild.test.js test/legacy-capture.test.js test/arena.test.js`.
The fixtures throw immediately before or after real MariaDB commits,
simulate a failed receipt lookup and reject a private result write.
They check single debits, reloaded collections, turn continuation and
one Fight Pit admission. They do not simulate a network partition or
prove how Unity responds to a lost frame.

## Rejecting unusable reserves

The [Android switch request](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/battle-switch-contract.md) uses the outgoing owned_morty_id and the incoming move_id. Node checks the replacement before accepting a switch. This recovery policy extends the [event switch checks](node-integration.md#switching-during-event-battles) to campaign wild, room bot and custom battles. The selected fighter needs valid growth data if enrolled, usable combat stats and valid slots. An exhausted fighter can still use Struggle.

In default wild and bot battles the locked incoming row must have a nonempty, valid move list with the same IDs, slot positions and remaining AP as the live party. This uses the same comparison as an attack debit. Older saves can still omit positions and have stale maximum AP. No balance is spent or repaired by switching.

A rejected switch returns HTTP 409 without retaliation or a new private turn result. The original deadline still applies. In the campaign capture fixture the same ready window retains its capture roll and chip, and a subsequent successful capture consumes exactly one chip. In the trainer fixture a forced switch retry reaches a healthy reserve and a victory grants trainer XP once.

Run `node --test --test-name-pattern=reserve.validation test/wild.test.js test/growth.test.js test/legacy-capture.test.js test/legacy-bots.test.js`. The isolated Android transport rehearsal also stages an empty reserve move list on the second deck and verifies that the captured lead can retreat after rejection. It restores the original JSON and active deck before comparing both fighters. The Android client's handling of a 409 during selection remains a UI check.

For growth-enabled wild fights on the older resolver, see
[victory confirmation after a lost database reply](node-bots.md#victory-confirmation-after-a-lost-database-reply).

## Party identity during combat

A public owned_morty_id and matching stats alone cannot distinguish an
original fighter from a replacement row. Node now records the numeric
row ID for each party member at admission in the in-memory battle only.
The public start payload does not include the map. This is a replacement
server consistency check and requires no database migration.

* Default wild and room bot actions verify the acting row under lock,
  including a fallback lead without a deck. Switches, treatments and
  checks for surviving reserves also verify the locked party members.
  A replacement actor rejects a capture before the chip debit. A changed
  reserve alone still allows a successful default catch to go to storage.
* Campaign encounters check every party row alongside the existing party
  projection before attacks, switches and item use. RUN can retire a
  match even when the saved party has changed or is unreadable.
* A rejected action returns HTTP 409 without consuming the ready window.
  The existing timeout still applies. A replacement using the same numeric
  primary key and identical visible data cannot be distinguished by this
  check.

From pocket_mortys_nodejs run the tests and the disposable emulator check.

```sh
node --test --test-name-pattern=party.identity test/legacy-bots.test.js test/legacy-capture.test.js test/wild.test.js
node tools/android-server.js --check --default-capture --emulator "$adb" emulator-5616
```

## Campaign wild defeat on Android

On the isolated campaign server, put a single level-5 No Dinos with 1/25 HP and full Cry AP in the test deck. Enter Mortyland in Android 2.41.0 (602). From the host use the same account's /session/room-details and POST /session/battle-wild-morty with session_id and a wild_morty_id from the room. Android receives battle:start and handles the remaining interaction. Choose Cry and let the opponent knock out the lead.

Against a level-5 Greaser, Cry lowered defence and Slam ended the encounter. Android fetched player details and returned to Surgeon Rick without POST /session/heal. The dialogue promised recovery but Your Mortys showed 0/25 and MariaDB retained 17/18 Cry AP.

Campaign PvWM now heals the active deck inside the loss transaction using the same policy as campaign PvB. Restoring equipped AP to catalog maxima follows the replacement Healing Center rule, including older slots. The private result still reports zero HP for the knockout. A living reserve prompts a switch without recovery. The default resolver follows the same recovery policy below.

Run `node --test --test-name-pattern="wild defeat after|wild knockout before|faster wild knockout" test/wild.test.js`. A failed heal after a missed chip must roll back the chip, HP and turn together without emitting a result. Retry once to consume one chip, release the spawn and publish one loss without XP. A duplicate must fail.

On repeat against a level-5 Scruffy, the game showed defeat followed by Surgeon Rick and 25/25 HP in Your Mortys. MariaDB showed 18/18 Cry AP and the same 14581 trainer XP. The following SHA-256 values refer to local screenshots kept outside Git.

| Screen | Digest |
| --- | --- |
| Greaser | `e877536996feef9cdb1bb18c1bf07d1cc93de3ba1fdf8f2862ed89fc0760cdb9` |
| Dialogue | `e9bd1105909c1763cc610aba585f6dee1ad9474a59ee7d04411bd2bb4d73006f` |
| Before fix | `fa625f27c6d2d23661d1e36f894d6be5bf774e7a1f2237af999cd60a9de2ace3` |
| Scruffy | `8e5e0ad2e2e7f32d3298948062e9469874c22ef9ea937c55561f3d075c52b890` |
| Defeat | `5fd852a3c375206cd3569c6cbd4915a210cba2a35be2081aec27e48731f5a8e1` |
| After fix | `eca0ced61598140a9443f9bf7e00903b17b839da9dfd297045da5d090f0e8f5f` |

## Recovery on the original schema

The default PvWM and room PvB handlers use the campaign recovery policy established by the Android wild and [bot](node-bots.md#android-campaign-defeat-and-forced-switch) runs. This is a replacement policy. A terminal loss restores HP and equipped AP in the same transaction as the move, item or chip and any trainer completion. A revived bench member can still take over. A double knockout with a living reserve wins without healing. Stored Mortys are outside the recovery transaction.

Run `node --test test/legacy-capture.test.js test/legacy-bots.test.js test/growth.test.js`. The fixtures include a failed heal on the second party member, rollback and retry, a duplicate move, an untouched storage member, earlier knockouts and challenge rollback. For the original schema over the emulator network use the `--check --default-capture` command above. The disposable checks stage a one-HP Cry user against Scruffy and compare the zero-HP knockout in the private stream with full HP and Cry AP on the next player-details request. This exercises HTTP and SSE through the emulator. Unity menu playback used the campaign server.


## Android map capture after a loss

Android 2.41.0 build 602 used the isolated Node campaign at c284c51.
Restart the disposable launcher without --scruffy-fixture or --wild-fixture.
This run retained the [evolved Unkempt](node-growth.md#android-scruffy-journey)
as the only deck member at level 6 with 23 HP and 230 XP. The account
had 16 Mortys and six chips. No database trigger was present on
wild_encounters. Both battles began with movement and A in Unity. The
host read room details and SQL without setting rolls or initiating combat.

Follow a roaming Morty, face it and press A. In this run a Fawn roamed
near Mortyland (36,59). Damage, rolls, placements and species vary.

1. Slam left Fawn at 21/27 after Mope took Unkempt to 11/23. Select
   Item ? Morty Manipulator Chip ? Use. Unity reported failure and
   defeat. The first battle ended LOSE without a captured row. Five
   chips remained. Surgeon Rick restored 23 HP and both attacks to full AP.
2. The same spawn ID remained in room details. Return and challenge it
   again. This battle started at 25/25 HP. A chip failed, Mope left
   Unkempt at 12/23 HP and four chips remained. The next chip succeeded.
   The second battle ended CAUGHT with a single new storage row, three
   chips left and no wild XP award for either battle. Room details held
   eight spawns including a new Survivor in place of Fawn.
3. Force-stop, relaunch Multiplayer and inspect Day Care (22,34) ?
   Storage ? Deck A ? Edit. The count was 17/750 and only Unkempt was
   active, still at 12/23. In Owned, select Fawn ? Stats. The level-6
   Fawn showed 25 HP, 16 attack, 14 defence, 18 speed, Dead Stare 10/10
   and Mope 7/8. MariaDB held 216 XP, a new owned ID, the second battle's
   IVs, EVs and remaining AP, and a caught Mortydex entry.

The two records shared a spawn ID but had distinct battle IDs. The
first IVs were (12,16,10,10) and the second (2,1,1,4) in HP, attack,
defence and speed order. Campaign admission in lib/wild-encounter.js
calls growth.initial for each new battle. Whether the original service
reused IVs across encounters remains unknown. This run establishes
neither original odds nor an expected distribution.

Run `node --test --test-name-pattern="losing then catching" test/wild.test.js`
for deterministic HTTP and event coverage. The test uses a weakened
starter and controlled rolls. A stale move from the loss returns 404
during both rematch windows. The test compares the winning growth and
attack records, checks the loss stayed unchanged and counts one public
spawn removal.

Local PNG SHA-256 fingerprints

- organic-fawn-damage `4b1824e676f8d1c2c25b8d2afd1830f09e7b9be361b2b4f737c9eed3a9cd3c49`
- organic-fawn-miss `72be9926d579b53d082b2e9ed4965cfcc6dc6020fbc45f6f7402068f62a544d9`
- organic-fawn-loss `80121c2ddd1836d6c39d860788a3442c58121462571fb48e0a48bcf75f7da658`
- organic-fawn-retry `60808e232223d47e1905232eafa2e35f3efd3854d24c507624f763cbe3a2034d`
- organic-fawn-storage `6b66f4b0a57a97d54bd1427d1d643ddf44df108ec801db558b81a25958c71514`
- organic-fawn-reload `e7af4b5879051f5093de403bf4ad80bf7ddf604ee43ce69742a200fb18f00a3c`
- organic-fawn-stats `6ac80581a102571f10af500d88d3a827bdf24d382d5ba660f09eb754a1aa73e4`

## Restored Fawn as the active fighter (Android 2.41.0 build 602)

Restore the preceding synthetic capture into a fresh isolated launcher database,
keeping the new server's room IDs and rejoining world 1. Before login, compare
the captured row with the encounter receipt. The owned ID differed from the
opponent ID. The attacks, IVs and EVs matched the receipt. Fawn had 216 XP,
25/25 HP and 7/8 Mope AP.

In Day Care, add Fawn to Deck A, save, reopen Edit and remove Unkempt from
the party. Approach Rabbit near (24,76) and press A. The level 6 Rabbit had
22 HP. Android showed 10/10 Dead Stare and 7/8 Mope. Mope left Rabbit at
8 HP and Nibble left Fawn at 20 HP. A second Mope won. This used normal
spawns and combat rolls, with no host battle request or forced outcome.

The same owned row had one 42 XP award, 258 total XP, unchanged IVs
(HP 2, attack 1, defence 1, speed 4) and EVs (45,43,43,41) in that order.
MortyPad matched storage at level 6, 21/26 HP, 16 attack, 15 defence,
18 speed and 5/8 Mope AP. Three chips remained. This verifies the replacement
server's progression and Android display.

An older --shop-preview trigger reset this imported trainer to level 10,
4500 XP, 1000 coins and five coupons. The six fields including XP bounds
were restored after combat. Since 9404a13, tools/shop-preview.js limits
this seed to NEW.id=0. Preserve explicit positive IDs on import.
The capture restart launcher below uses the catalog without this trigger.

The restart test uses a separate Shiny Scruffy fixture. After its victory,
a fourth process must load Deck B, reject the stale finish, return the
trained fighter and persist one AP spent in another battle.

Local PNG SHA-256 fingerprints

- recovered-fawn-attack `5fb2ec4c2f2f1c9cc6635ea6f66486ef0f6b1de9702dee6429e9fbe4f8decf3a`
- recovered-fawn-stats `25ba912ec1913360ba63dbee16b7811677f77c37d60901304a33a3aa44f23936`
