# Isolated Node Fight Pit

Apply migrations 001 through 009 in order to a disposable Node schema and set PM_NODE_GROWTH=campaign-v1 and PM_NODE_ARENA=encounter-v1. Set PM_NODE_CHALLENGES=rotate-v1 to include arena objectives when a playable event exists at draw time. Use a newly registered trainer or an older test save. The separate bot switch is optional. The existing arena tables are unchanged.

With the playable profile disabled, the default event list returns `{"events":[]}` and the reward inbox returns `{"result":[]}`. The reward catalog remains available. A stale season returns 404 FAILED for standings or energy, 409 ARENA_NOT_ACTIVE for entry and 409 NO_REWARDS_PENDING for claims. These HTTP responses are a local policy based on the [Fight Pit contract](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/fight-pit-events.md). Run `node --test test/disabled-events.test.js` from the server directory to check the fallback paths. Android display and retry behavior remain unverified.

Migration 009 creates no schedule. For local play on the isolated database only, the following SQL creates a one-hour window with five minutes of grace, one minute before settlement and one hour for claims. All boundaries are UTC Unix milliseconds. Keep the server and database clocks aligned.

```sql
SET @t = CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED);
INSERT INTO pit_events (event_id,visible_at,starts_at,closes_at,kickout_at,rewards_at,ends_at)
VALUES (UUID(),@t,@t,@t+3600000,@t+3900000,@t+3960000,@t+7560000);
```

## Evidence and policy

The pinned PHP comparison links to the Android 2.41.0 REA analysis for [event phases](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/fight-pit-events.md), [entry and turns](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/fight-pit-battles.md) and [standings and rewards](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/fight-pit-settlement.md). The schedule, costs, scoring, AI and settlement rules are replacement policies. The 48 reward components across 15 tiers come from the shipped table.

Every route uses POST and session_id. All except events/list and rewards/pending/list also take event_id.

| Route | Contract |
| --- | --- |
| /arena/events/list | events array with phase and reward countdowns in milliseconds. Each SSE connection receives arena:event-started for visible events, then arena:event-phase-change including ENDED. The server polls once per second per stream. |
| /arena/energy/fetch | energy_amount and ISO energy_time. Start at five and regenerate one every 30 minutes up to five. |
| /arena/battle/bot | Require boolean use_energy and is_tutorial. The first tutorial per account is free only when selecting available energy. Otherwise pay one energy or two coupons at zero energy. A coupon tutorial consumes the allowance. Respond with rank, scores, energy, shard, opponent and payment indicators. Private battle:start omits the coupon balance. |
| /arena/scores/list | Ranked results, team previews and adjacent tier thresholds. A player without a score receives ARENA_UNREGISTERED_PLAYER_ERROR. |
| /arena/rewards/list | All bracket components. |
| /arena/rewards/pending/list | result array of unclaimed cooldown events with rank, event_data and rewards. |
| /arena/rewards/claim | result array of grants for the final rank. Each grant reports the amount and absolute balance or stack. A full stack rolls back the entire tier. |

The room stays free of synthetic opponents. A private PvA battle uses a normal MortyGunk at the lead's level. Use /session/battle/ready and /session/battle/move. Allow 180 seconds to ready and 30 seconds to select, capped at kickout. Closed events allow ongoing battles to finish until kickout. Party HP, AP and item debits persist. Capture is disabled. A win awards 25 trophies and grants trainer XP to enrolled accounts. A loss or retreat deducts ten down to zero. Wins and losses count as arena completions. Enrolled accounts also receive trainer completion credit. Retreat and abandonment give no challenge completion. No Morty XP or immediate prize is paid.

A new entry requires one connected room with an exact match to the
saved room ID. A room table row named `null` or containing only spaces
does not establish membership. Run `node --test --test-name-pattern="disconnected Pit room" test/arena.test.js`
to check both energy and coupon entry. Each refusal must preserve the
energy amount, refill deadline and coupons without a battle frame or
receipt. Restoring a valid room allows one paid entry.

A match receipt binds admission to its original opponent, room and growth data. Normal timeouts and disconnects abandon without refunds. A match lost to a process restart cannot resume. The next successful admission can retire an orphan after the last persisted turn's 180-second readiness window plus one second of timestamp precision, or at kickout. Live turns and SSE still require the same Node worker. Once a match ends, a new identical entry request is indistinguishable from an intentional rematch.

Ties use earliest achievement of the current score, then player ID. The first cooldown standings or payout read freezes the ranks and catalog under the event lock. Players outside the first 5,000 have no tier. Claims expire at event end.

Node writes up to 250 ranks per statement inside the settlement transaction. If a player account disappears between reading standings and writing ranks, the server rolls back the snapshot and returns HTTP 409 FAILED. Retry to rank the remaining players. Account deletion after settlement leaves the original ranks intact.

Run `node --test test/arena.test.js` from pocket_mortys_nodejs. The 504-player fixture checks three rank updates, including a tie spanning all three batches. A forced failure at rank 501 must leave all ranks and the catalog unset. A separate fixture deletes the leader on another connection during a claim and checks that retrying pays the new winner once.

### Full bags and frozen ranks

A direct claim can be the first cooldown request. Previously, hitting the item cap rolled back the rank snapshot along with the rewards. If a higher-ranked player then deleted their account, the next request could award a different tier. The isolated server now keeps the standings and catalog on a capacity failure. It rolls back every payout component to a savepoint and returns HTTP 409 with code `NOT_ENOUGH_SPACE`. The player can retry until event end. Other failures, including wallet overflow, still roll back the entire transaction.

Deleted players leave gaps in frozen standings. Promotion and relegation scores use the exact ranks immediately above and below the player's bracket. A missing boundary rank returns zero, consistent with the existing missing-score fallback. This is a local policy. Android display with a missing rank remains unverified.

The direct-claim regression in `test/arena.test.js` fills the level-up seed stack, removes the leader after the rejected claim and retries twice concurrently. Second place receives 11,500 coins and three seeds once. Separate tests cover missing score boundaries and rollback after a late wallet overflow.

The claim handler checks MariaDB time after writing the payout receipt and before commit, matching the raid handler. At or after event end, it rolls back the receipt, wallet and inventory together. The regression simulates the clock reaching event end at the receipt write, with second place already recorded. That earlier rank survives. The check cannot cancel a commit already sent to MariaDB.

For a first-place recovery rehearsal, start with ten each of Halzinger, Pure Halzinger, Pure Serum and Full Recover, two fainted Mortys and three injured ones. Revive both, then heal the half-revived Morty and the other three with two Pure Serums and two Full Recovers. A claim before each use should leave the rank pending and the wallet and stacks unchanged. After the sixth use, race two claims. Reload player details and check for one 12,500-coin payment, five Level Up seeds and all four healing stacks back at ten. This HTTP scenario uses synthetic standings and patients. A full Level Up seed stack still blocks the payout pending [direct seed support](node-mega-seeds.md).

## Reproduction

From pocket_mortys_nodejs with Docker and Node dependencies installed, regenerate using the sibling PHP clone and run the isolated fixtures.

```powershell
node tools/export-arena.js ../../pocket-mortys-php-server
git diff --exit-code -- lib/arena-rewards.json
node --test test/shop.test.js test/evolution.test.js test/growth.test.js test/wild.test.js test/effects.test.js test/items.test.js test/challenges.test.js test/arena.test.js
```

The tests use a temporary MariaDB 10.11 instance with loopback HTTP, real SSE and synthetic accounts. They simulate a second worker by removing the local match from memory. The [Android run](#fight-pit-entry-on-android-2410-build-602) covers the panel, energy tutorial, loss and leaderboard. The later zero-score run covers coupon entry. The [full-bag retry](#full-bag-retry-on-android-2410) covers capacity errors and collection on device. The original matchmaking service and live defense teams remain outside the solo replacement.

Pending reward discovery reads a list of candidate IDs. After locking each event, the server rechecks the database clock against that event's current reward window. Expired, removed or postponed candidates are skipped so other eligible seasons remain claimable. Direct claims for expired events still return HTTP 404. The two schedule-change tests in `test/arena.test.js` commit an update on a second connection between discovery and locking. They also verify that energy resets per event while the free tutorial remains account-wide.

See [event entry and private stream loss](node-integration.md#event-entry-and-private-stream-loss) for payment rollback, disconnects during commit and retry behavior.

## Tutorial payments after rollover

Run `node --test test/arena.test.js` from pocket_mortys_nodejs. The paid tutorial test stages a weekly SpendPremium assignment two coupons below target and an exhausted energy meter. A MariaDB trigger rejects the progress write. The wallet, progress and admission records must roll back without private notifications. Two simultaneous retries then produce one paid match and one private completion alert. The next attempt after retreat fails with insufficient coupons.

With a disposable Android emulator, set `$adb` to the SDK executable and replace the serial as needed.

```powershell
node tools/android-server.js --check --events --shop-preview --trading --emulator $adb emulator-5616
```

After the first season settles, the scripted trainer uses the new season's full meter. The first tutorial uses no energy. Repeating the tutorial flag spends the remaining five energy units over five entries. The check rejects premature coupon use and energy use at zero, then spends two earned coupons. A second request during that match must fail. Disconnect before READY and reconnect to verify the debit, the old battle ID's rejection, the other account's untouched energy and all seven payment records. This exercises the emulator shell transport and isolated server. The direct Android run below covers the energy tutorial only.

## Combat cutoff changes

An earlier kickout can arrive while a player is choosing an action or waiting for readiness. The readiness endpoint checks the current event. The move endpoint locks the event and checks combat eligibility before applying effects. An expired encounter becomes `ABANDONED`, releases the party and sends the owner one private turn result. The original payment remains spent. No loss, score, XP or item use is recorded. The client may still finish a match during the grace period before kickout.

The event stream also checks for interrupted matches so an idle player can recover before the original timer fires. When a poll suggests a match should end, cleanup rechecks the schedule under the party reservation. If a newer match is still valid or cleanup must wait, the stream discards the stale projection and retries with a fresh calendar. This prevents an erroneous `ENDED` between `ACTIVE` and `GRACE_NO_NEW_BATTLES`.

Run `node --test test/arena.test.js` from the server folder. The shortened-schedule cases check readiness, a move and an idle SSE connection, including a heal after party release. A separate test injects an empty poll while the schedule stays active and checks that the next legitimate phase change arrives without a false expiry. These are isolated server tests. Unity presentation remains unverified.

## Lost responses across Fight Pit workers

Run `node --test test/arena-restart.test.js` from `pocket_mortys_nodejs`
with Docker running. The fixture starts with five coupons, no energy,
a level-5 starter, one Mr. Meeseeks Box and three staged challenges. Four
Node workers share a disposable MariaDB. Worker clocks and database session
timestamps advance together without editing the saved match deadlines.

1. Exit after committing a tutorial entry paid with coupons. Retrying from
   a process without the battle returns SENT_INVITE_PENDING. Three coupons
   remain. The tutorial flag never makes a coupon entry free.
2. Advance 185 seconds. Starting a new battle retires the interrupted
   encounter and costs two more coupons. Exit after committing victory
   against the level-5 Gunk opponent. A stale move receives HTTP 404.
3. Enter cooldown and check first place. Exit after committing the payout
   before returning its response.
4. Log in again. SSE shows cooldown. Claiming again returns ALREADY_CLAIMED.
   The pending list is empty. The account retains 25 trophies, one win,
   203 trainer XP, 125 starter XP, one coupon, 12,500 coins and all five
   item components. Challenge progress records four coupons spent, one
   completion and one victory.

This checks durable game state after a lost response. It does not replay
the old battle or verify the Unity retry interface.

## Older accounts

Older trainers previously saw the season and energy meter but received
HTTP 409 on entry. They can now enter, score, earn arena challenge
progress and claim ranked rewards. The server checks any existing
trainer record against the account before spending energy or coupons.
A record naming another player rejects entry.

This is a replacement compatibility decision. The
[trainer progression policy](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/trainer-progression.md)
omits player_xp_datas for unenrolled accounts. Fight Pit preserves
their trainer and Morty XP, records a zero-XP victory receipt, and
creates no enrollment. Arena objectives are eligible when a season is
playable. Fight Pit results advance trainer level and PvP objectives
only for enrolled accounts. Older accounts can separately earn PvP
credit through [either room bot resolver](node-bots.md#older-trainer-transport-check).
Existing challenge assignments stay fixed through their expiry.

Run `node --test test/arena.test.js` from the server directory. The
older account cases exercise an energy win, a loss, a first tutorial
paid with coupons, a failed score write and retry, and two simultaneous
tier claims. A level-5 trainer at 148 XP retains the original bounds of
100 and 225 after reload. The isolated first-place award adds 12,500
coins once. Android UI verification remains open.

## Lost admission confirmation

The [encounter recovery checks](node-wild.md#lost-database-acknowledgements)
cover Fight Pit entry. A confirmed admission starts the original match
with a single energy debit. The regression fixture also interrupts the
transaction before COMMIT and verifies a full meter and no match before
retrying.

See [ranked payout recovery](node-integration.md#ranked-payout-recovery)
for optional migration 021 and the checks after a lost database commit acknowledgement.

See [event entry with damaged saves](node-integration.md#event-entry-with-damaged-saves) for lead validation before payment and the isolated recovery checks.

## Corrected dates after settlement

Node uses the saved reward catalog as the settlement marker. If a schedule
correction moves rewards into the future after ranks freeze, the event list
and private session stream show GRACE_KICKOUT until rewards_at. Both timers
count down to that boundary. COOLDOWN then resumes under the same event ID,
ranks and reward catalog. This replacement rule follows the existing entry
and scoring lockout. It does not extend the claim deadline past ends_at.

A stream closes an interrupted match before publishing the corrected phase.
If the previous worker exited, admission to another season can abandon that
settled match immediately. Its energy stays spent. The new season has its own
meter, standings and payments. Inventory capacity failures during cooldown
keep the original claim pending while the player fights in the new season.

Run from the Node server folder with Docker and the Android test setup.

```sh
node --test --test-name-pattern=postponed test/arena.test.js
node tools/android-server.js --check --events --trading --emulator "$adb" emulator-5616 --peer-emulator emulator-5620
```

The HTTP and SSE tests exercise overlapping seasons, a full bag and one
second-place payout after space becomes available. The emulator shell check
moves the settled dates, checks both accounts and the stream, rejects entry,
then expires that season and starts another. No host clock change is needed.

## Pending rewards across overlapping cooldowns

For `/arena/rewards/pending/list`, Node checks each season under lock,
freezes eligible ranks, then samples MariaDB time once after commit.
It removes seasons whose claim window has closed and uses the same
`data_time` for every remaining countdown. For each result, that time
plus `phase_time_remaining` in milliseconds equals the season's
`ends_at`. These are Node timing guarantees for the saved schedules.
A deadline can still pass in transit. Claims continue to check eligibility.

Run `node --test --test-name-pattern=overlapping.cooldowns test/arena.test.js`.
The test advances only the transaction connection's clock. One of four
seasons expires during the next lookups and another at commit. All four
ranks persist, only two rewards appear, and the wallet stays unchanged.
The Android launcher with `--check --events` compares the returned
countdown with the isolated event table.

### Enrollment changes before a loss

A loss can change the score and challenge counters without awarding
trainer XP. Node rechecks the trainer's enrollment against the record
at admission before settling the loss. If that record was added, removed
or reassigned, the server rejects the move with HTTP 409. The already
paid entry stays in effect. This is a Node consistency rule.

Run `node --test --test-name-pattern="changed trainer receipt rolls" test/arena.test.js`.
The two fixtures change enrollment after readiness and compare the
stored party, score, challenge assignments, encounter and entry before
and after rejection. Restoring enrollment and retrying the lethal turn
drops the score from 30 to 20 once. Energy stays at four. Both trainers
receive arena completion credit. Only the enrolled trainer receives
the separate PvP completion credit.

## Fight Pit entry on Android 2.41.0 build 602

A fresh event inserted with the SQL above while the trainer was in world
7 triggered the crossed-swords tutorial. Walk south from the Froopyland
portal to the east bridge and follow the eastern stairs south. Walk west
past Swap Stop to the next southbound bridge at x=62. At (66,12) face
north, walk onto the entrance arrow and press A.

On the old build Unity timed out loading the event. Android logcat
reported a missing rewards_name key in MPArenaModeRewardsData.Parse
(ARM64 0x156f670). The [bracket parser](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/arena-rewards-native.md)
requires one group and integer item ordering. The exported catalog
contains payout components only. Node now adds REWARDS_LIVE_1 and
one-based sort_order per bracket on both rewards/list and pending/list,
following PHP arena_brackets. Existing settlement JSON stays unchanged.

A loopback diagnostic relay changing just the unranked 404 to 400
reproduced the same failure. Keeping 404 and projecting the two missing
fields on 48 components opened the rewards screen. Unity displayed
54m 11s remaining with 3,250.656 seconds on the fixture clock, five
energy and five coupons. The leaderboard correctly required a battle.

Android left the trainer in OCCUPIED in that menu. Battle returned 409
without creating a match. Node now admits WORLD and OCCUPIED through
the existing Fight Pit checks. The account, room, party, active match,
calendar and payment checks remain in place.

After removing the relay, restart the updated server with the same
event and isolated trainer. Reopen the building. The direct run at
(66,14) loaded all four menu requests with the expected unregistered
404 and three 200s. Battle returned 200, followed by two ready/move
pairs with 200 responses. The single level-100 starter used Unleash
against a level-100 Gunk Morty. The second Bone Extract ended the match.
One TUTORIAL receipt recorded zero points and wild_encounters recorded
LOSE on turn two. Energy stayed 5/5, coupons stayed at five and trainer
XP stayed 10,510. BattleCompleteArena advanced to one, BattleWinArena
stayed zero. The returning leaderboard request succeeded and Unity
showed the sole player at rank one with zero points.

Before the signed fame fix, the Activity Log briefly showed a
win (+10) and a defense loss (-10). Neither matches the recorded match.
The subsequent tutorial dialogue recognized the loss. See the
[signed fame check](#signed-fame-in-the-activity-log) below.

Run `node --test test/arena.test.js` from pocket_mortys_nodejs. The
active and pending catalog checks failed before the projection. They
verify 48 components, 15 brackets, ordering and unchanged grant fields.
The menu regression failed with 409 before the state change. It checks
a free entry, a paid repeat, duplicate admission, invalid states and
no private frames for another player.

Local Android PNG evidence, SHA-256. Raw files remain outside Git.

| Screen | Digest |
| --- | --- |
| Event notice | `f8d7bc14818c74684df3ae2ee2832f1367cb676d866fcac63a864bb5193179ea` |
| Door | `6fda7d3dc6d78a1be467d1a9e02b3f6eab214bdf8df2be8143ec240062fc451f` |
| Loading failure | `fa2dc68a7f350c4f982891d8497be1e79d734ecae11a97b14d9fb45e8429864c` |
| Projected rewards | `635ad9f7713b2c81f3f0e1bea59244dc4a8b3f5450dc88f2330228e42c76d98a` |
| Direct server | `e6dcde7f868416dcf4a0750cb5a782d15cd77023e94efa6653d0acc644851104` |
| Tutorial opponent | `1b2bc42cb10391d759b0fd96e386b39cd35a5debe62688d22a126c2e0c4472e3` |
| Loss and leaderboard | `6ebc7fa09c173c21e485d45bfaf6cace5a5e66ef7c985e42e17c2effbab05f81` |

## Signed fame in the Activity Log

Android 2.41.0 reads attacker_win_delta and attacker_lose_delta as
signed changes. MPArenaBattleMetaData.SetFromDict (ARM64 0x1582c8c)
places them at offsets 0x38 and 0x3c. GetBattleFameDelta (0x156d674)
returns the selected field directly. PlayFameChangedCeremony.MoveNext
(0x156e4a0) subtracts it from the total standings change and assigns
the remainder to defense. MPArenaModeActivityCell.Populate (0x169ef3c)
chooses the win presentation for positive changes.

Sending +10 after a loss at zero therefore displayed a win and a second
defense loss. The private PvA battle:start metadata now uses the same
calculation as settlement. A win adds 25. A loss subtracts at most ten
and cannot cross zero. Defender changes stay zero. The separate
elo_lose_if_run field and the admission response are unchanged.

Rerun in the PHP research checkout with REA 6.8.0 and Ghidra in WSL.
The build 602 ARM64 SHA-256 is
`ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`.

```sh
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json > .research/rea-pit-fame.json
bash tools/research/ghidra-targeted.sh "$PWD/.research/pit-fame.json" '.*(MPArenaModeInfoUI.*(Fame|InitialState|ChangedRank|ChangedBracket)|MPArenaBattleMetaData).*'
bash tools/research/ghidra-targeted.sh "$PWD/.research/pit-tab.json" '.*(MPArenaModeInfoUI.*(SetTab|Refresh|UpdateActivity|Populate|ShowActivity)|MPArenaModeActivityCell).*'
```

Run `node --test test/arena.test.js` in the server folder. Retreats from
0, 5, 10 and 25 check the private start fields, stored score and standings.
Defeats at 0 and 30 exercise both trainer enrollment paths. See the zero-score Android check below.

For the Android check restore the preceding tutorial save on the isolated
server, heal the level-100 starter and give the trainer one Meeseeks Box.
Enter twice through the building. Use the box in the first match. The
win consumed the box and one energy, raised fame to 25 and trainer XP
from 10,510 to 14,581 (level 17). In the second match choose Outburst
until defeat. Unity showed one loss of ten with no defense row. The
leaderboard showed 15 and MariaDB agreed. Three energy and five coupons
remained. The weekly win and daily completion counters were one and
three respectively, including the earlier tutorial.

| Local screenshot | SHA-256 |
| --- | --- |
| Win standings | `9f53da7f43efb30a072e59ff97fa4959bc5195a35d2836b8fe09e417214495bf` |
| Loss activity | `0b6bd6ae0a6fc2339bd70429576454c23afa2553734007a25c6a4dc5ec465165` |
| Final standings | `27796aba10ca535c0b590e2975438e2d958c32589d5b92473b9578aa87478e02` |

## Zero fame, coupon entry and collection on Android

Continue the signed fame fixture before energy replenishes. In Edit
Team, select the active deck and add a living level-5 Bacterium Morty
from storage behind the dazed starter. The first living Morty started
against level-5 Gunk Morty. This run used Android 2.41.0 build 602
on the isolated Node server.

| Action | Energy | Coupons | Fame | Daily completions |
| --- | ---: | ---: | ---: | ---: |
| Start | 3 | 5 | 15 | 3 |
| Retreat | 2 | 5 | 5 | 3 |
| Retreat | 1 | 5 | 0 | 3 |
| Retreat at zero | 0 | 5 | 0 | 3 |
| Enter with coupons and lose | 0 | 3 | 0 | 4 |

At zero energy the button showed two coupons. The battle inventory
showed three remaining. Blink and four opposing Melt attacks ended in
defeat. The zero-score retreat and defeat both returned to the zero
leaderboard with no spurious Activity Log result in the sampled frames.
SpendPremium rose from five to seven. The win count stayed at one.

With no active matches, shorten only the current disposable season.
Set closes_at, kickout_at and rewards_at to four, ten and seventeen
seconds after the current database time respectively, in milliseconds.
The open panel disabled Battle, counted down and enabled Collect.
This was a one-player season. Rank one at zero fame awarded two
ItemFullRecover, two ItemPureSerum, one ItemHalzinger, one
ItemPureHalzinger, five ItemMegaSeedLevelUp and 12,500 coins.
The wallet reached 13,500 coins and three coupons. A host replay
returned 409 ALREADY_CLAIMED and pending/list returned no results.


With both team members dazed, the server returned to WORLD but Unity
displayed a blank Rick dialogue for over a minute. Tapping and attempting
to walk did not restore control. See the [running tutorial check](#blank-rick-dialogue-after-a-fight-pit-defeat) below. Cold launch
and rejoin Multiplayer on the same save without editing the database.
The duplicate claim still failed and all six payout rows persisted.
Your Items showed three Club Rick Credits and two Pure Serums. Use the
awarded Halzinger on the starter. Your Mortys and MariaDB agreed on
118/236 HP for the starter and 0/20 for Bacterium. Halzinger stock
reached zero.

Run `node --test --test-name-pattern="Android menu spends" test/arena.test.js`
in the server directory. The regression uses a one-HP starter for
a deterministic defeat and advances the season in SQL. It covers
payment, scoring, challenge counters and single collection. The blank
dialogue requires separate client testing.

| Local screenshot | SHA-256 |
| --- | --- |
| Coupon price | `ab5a92772e04637da69967fd6e71be2bfc94da2bf33b8826a8047fd0be6bb515` |
| Three credits | `bb9851e6ce402ccfeaf804d92dc764b12cd2c0f4aa7174b804fd8e81e016ea6f` |
| Zero fame after loss | `f600b2b28c3eff48600b14d6d77c42542fc3dc83308cc9437cb4728efb594c0d` |
| Closing | `abf673da2136787312437c2be79a268ef8f0cf4df4823123db77a5ffe0bb8d14` |
| Collect | `9b2c437aafb67142516ea2b29c28036c6b48d103f166ecf7b0a9e69ff4afb5f0` |
| Coins | `8256c86ccfa3317c8e996c8457bd9dbae6ceabd01a1e7dd27781c2997e5f2650` |
| Blank return | `dd37195f26cd3bbeb16498c74c747e9ae9df968d04b328c6f94e3402701b6164` |
| Reload | `211f0193e14b7a6f3fd9c227aba786cc2cd8d95cd4b765d7fa8a0c814a0a2b6d` |
| Revival | `117c1c698cc2405cafbce959f80b7734610fc731215869963c174d16daa1c7d8` |

## Blank Rick dialogue after a Fight Pit defeat

On Android 2.41.0 build 602, **run a few steps while holding A and
a direction together** after the running tutorial. Do this in the
world before entering the Pit. If the blank dialogue is already on
screen, cold launch the same save, rejoin Multiplayer, dismiss the
running hint, then run. Walk to Surgeon Rick and select Heal. The
dazed party can still move. No revival item or server-side reset
was required.

### Reproduction on the isolated server

Use a disposable Android save that still shows the running hint, an
open season and a level-100 starter with a level-5 Bacterium reserve.
In Mortyland walk south from the portal to y=31, east to x=54 and
north to the entrance at (54,34). Press A. Entering and leaving the
menu with a healthy team worked normally. For the defeat, use
Outburst until the starter falls, switch to Bacterium and use Blink.
After both fall, press Back from the leaderboard while the event
is still active. This removes reward collection from the scenario.

| Before entry | Result after Back | Remaining energy |
| --- | --- | ---: |
| Dismiss running hint | Blank Rick dialogue | 4 |
| Rejoin, dismiss hint, hold A for 2.1 seconds while stationary, heal | Blank Rick dialogue | 3 |
| Rejoin, dismiss hint, hold A and move south, heal | Movement restored at the entrance | 2 |

The first two attempts required a cold relaunch for recovery. On
the third, walk directly from (54,34) via y=31 to the Healing Center
at (43,34). Both HP values were still zero after returning to WORLD.
The manual /session/heal returned 200 and restored 236/236 and 20/20.
All three matches recorded LOSE, no payout and no coupon debit.
The player retained 21,500 coins and 144 coupons. After another cold
launch the running hint no longer appeared. Without dismissing any
dialogue, the trainer walked south from the portal to (30,31).
Both party members retained full HP.

On the isolated 1280?720 emulator with orientation 1, the following
PowerShell input at the portal held A, added Down and released both
touches. The raw coordinates assume 0?32767 axes and the default
control layout. Set $adb to the local platform-tools executable and
substitute the isolated port and emulator serial for your setup.

```powershell
$emu=@('-P','5038','-s','emulator-5620','emu','event','send')
try {
 & $adb @emu '3:47:0' '3:57:901' '3:53:8600' '3:54:26900' '3:58:100' '0:0:0'
 Start-Sleep -Milliseconds 550
 & $adb @emu '3:47:1' '3:57:902' '3:53:4700' '3:54:5800' '3:58:100' '0:0:0'
 Start-Sleep -Milliseconds 430
} finally { & $adb @emu '3:47:1' '3:57:-1' '3:47:0' '3:57:-1' '0:0:0' }
```

### Evidence and limits

The ARM64 methods below support the running tutorial explanation.
The exact dialogue which stopped advancing was not captured in
memory. The comparison establishes a workaround on the test save.
It does not establish automatic healing after Pit losses.

* PlayerDefs.CanShowFastShoesFtue (0x173ff58) checks the local
  hasPlayerCompletedFastShoesFtue flag at offset 0x13b.
* MPWorldState.TransitionInComplete (0x16441e4) calls
  AttemptToShowOnWorldEnteredFTUEs (0x160e880), which can start
  the FAST_SHOES_BRAZE speech. FastShoesReturningPlayerDialogueFinished
  (0x160f508) subscribes to the run event. FastShoesReturningPlayerRan
  (0x160fc50) sets the flag and calls SaveDataController.Save.
* UIBackHandler (0x156831c) returns via SetBack. WORLD alone does
  not confirm that Unity has released the input controls.

Repeat with REA 6.8.0 and Ghidra in default WSL from the PHP research
checkout with the Android split and method map prepared.

```bash
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json > .research/rea-pit-shoes.json
bash tools/research/ghidra-targeted.sh "$PWD/.research/pit-shoes.json" ".*(MPWorldFtueController..(FastShoes.*|.*WorldEntered.*)|PlayerDefs..CanShowFastShoesFtue|MPWorldState..TransitionInComplete|MPArenaModeInfoState..UIBackHandler).*"
```

From the Node server directory run
`node --test --test-name-pattern="Pit forced switch" test/arena.test.js`.
The regression uses two one-HP fighters. It checks forced switching,
loss, a stale move, rejected admission with no living fighter, manual
healing and paid re-entry with the same ordered team and full HP and
AP. The test checks battle frames and database effects. It cannot
simulate the local running tutorial.

| Local screenshot | SHA-256 |
| --- | --- |
| Active leaderboard | `3a1d96747351ad819a9f50d2fdcf934ca0a571e54c2cf6afa437b2b4219d555e` |
| Before rewards | `84af36c05dfc0162a7b51037072244a28e71f7ae80d3488acad442d36326d28e` |
| Stationary hold | `f4b4839b6fe37e9fc5e014671c5ad40ad2dc76d43d4dcae11446921939366624` |
| Third defeat | `aa7b75fbaec5da05327de9ad5811ef183157491ca1ecaf1ef415b807d9cf8b08` |
| Controls restored | `a07588c63234907cebf20cf6e558ca3610523355385ab4f6948f3a080285d622` |
| Walk to Surgeon Rick | `8dda9e733f6f42bc6f80eb064075638ffd45a662d68b5c7fd0bfd4617a8d8b0b` |
| Manual healing | `4708b772bb1080653cb0a6f0a5b28afa4be671d86dba09d75bac3ab802bedc5e` |
| Cold launch and walk | `024e8bb09b48286b019900b579b27d6998ab38f50caf2083cfff4c52ba689671` |

## Full-bag retry on Android 2.41.0

The [claim failure handler](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/arena-rewards-native.md)
at ARM64 0x1564e88 selects WARNING_CANNOT_COLLECT_MORTY_LIST_FULL
for eSocialRewardsError 4. The Node route previously replaced the
capacity rejection with FAILED, so Unity gave a generic retry prompt.
It now preserves NOT_ENOUGH_SPACE after committing the rank snapshot.
The [optional English preview](node-moving-mortys.md#optional-english-text-preview)
used here mentions both item limits and Morty storage. Stock English
attributes this error to Morty storage even when an item stack is full.

Continue the previous Mortyland test in the same single-player season
at zero score. On the disposable save set Halzinger stock to ten and
Bacterium to zero HP. Leave the starter healthy. Open the building
at (54,34) and use the accelerated cooldown schedule above. Press
Collect. Compare the old and updated servers using the same unpaid
snapshot. After a restart enter the building again during cooldown.

Both attempts returned HTTP 409, froze rank one and left all grants
pending. The updated client display explained the capacity problem.
A host replay also returned NOT_ENOUGH_SPACE with one pending tier.
Dismiss the warning, leave the building and open Your Items. Use one
Halzinger on Bacterium, face north at the entrance and retry Collect.
No database edits were made between this failure and the retry.

| Stored value | Blocked | After item use | After Collect |
| --- | ---: | ---: | ---: |
| Bacterium HP | 0 | 10 | 10 |
| ItemFullRecover | 6 | 6 | 8 |
| ItemPureSerum | 2 | 2 | 4 |
| ItemHalzinger | 10 | 9 | 10 |
| ItemPureHalzinger | 1 | 1 | 2 |
| ItemMegaSeedLevelUp | 5 | 5 | 10 |
| Coins | 21,500 | 21,500 | 34,000 |

The six grants persisted. A replay returned 409 ALREADY_CLAIMED,
pending/list was empty, coupons stayed at 144 and energy at two.
Continue returned the trainer to WORLD.

Run `node --test --test-name-pattern="direct full-bag|Fight Pit recovery clears|Fight Pit wallet overflow" test/arena.test.js`.
The first two tests failed before the response change. Wallet overflow
still returns FAILED and rolls back settlement.

| Local screenshot | SHA-256 |
| --- | --- |
| Generic error | `57111503c38aed5d705b6ca1512c9c08507408ce059b385f000bde18cdfd24d5` |
| Capacity warning | `7050fd42c3a19182235d60a8d634185cc69405e2c09e0e2d204ad36ab296867e` |
| Full stack | `83f0975f80c63e14e471c1745468482f249cc291d5ae25d1c0290f13fe64bc9a` |
| After revival | `7bcfaeb079cccb2cbfd615fc15eb89a6a03870ce4fdb78df9f166c165cb886ab` |
| Payout | `fe1c48bfc273a755e628b009e5b6abeb26f269d78381cc81e8433d0480e5ef14` |

## Missing team previews and a rejected attack on Android

On the isolated server, stage a ranked player with 35 trophies, streak
two and a non-null achieved_at. Leave team and last_battle_at SQL NULL.
This synthetic row exercises the nullable schema. A normal completed
match writes a team. Enter at (54,34) in Mortyland on Android 2.41.0
build 602. Before the fix, /arena/scores/list returned 200 but the menu
reported a connection failure. Unity logged a null reference in
MPArenaLeaderboardEntry.SetFromDict under UILeaderboardHandler.

Changing only team to `[]` let Unity render rank one and five blank
slots. Node now sends an empty array for SQL NULL and JSON null without
rewriting the saved preview. Existing lists pass through unchanged. After restoring the SQL NULL and
restarting with the fix, Unity rendered 35 trophies and four energy.
The database still held SQL NULL.

### Timeout after an inconsistent party snapshot

Select Battle with five energy, 144 coupons and a level-100 starter.
After entry reduce the disposable Bacterium reserve from 20 HP to 19 in
MariaDB and choose Outburst on the starter. The move returned 409.
Unity displayed ?Waiting for opponent...? without a visible Run button
until the selection window expired. The match became ABANDONED at turn
zero with one ENERGY receipt and no score_after. Four energy, 144
coupons, 35 trophies, streak two, 236 starter HP and 12 Outburst AP
remained. The reserve retained 19 HP.

Unity briefly showed a loss of ten and a separate defensive gain of ten,
then returned to 35 on the leaderboard without reconnecting. No defense
battle occurred. The [signed fame calculation](#signed-fame-in-the-activity-log) explains
how Unity attributes the difference. The scoring rule for this case
is pending review. The preview fix leaves scoring and entry charges unchanged.

Run `node --test --test-name-pattern="missing team previews|rejected Pit attack" test/arena.test.js`.
HTTP fixtures cover both null representations, empty and populated lists,
plus energy and coupon entries with a changed lead. They fire the timer
twice and check for a single charge, one private result and no party
change. Only the energy case was played through Unity.

| Local screenshot | SHA-256 |
| --- | --- |
| Connection error | `2fc89bbbee04b1ef87a50bce58656f6d2b5f7b8d45f4e3f92e56f722c60367c3` |
| Empty list control | `836e1420c4a75f2bd8862e1383fd7e875be1b7862b057243a4832928876a97e8` |
| Rejected turn | `de0c30e6ad0412ee39b55625dc7119db75db2fa7ae8177838e3f9ffdbf75f677` |
| Activity log | `d8d708dcc1bc52b79957c978f1a4377aa339a45f1d06e26e1b5c1a1287533cfd` |
| Returned leaderboard | `93b950c933ce8697b594230d0d408f34c71b06fe7ac0b5b1a6c01c1ea0afbf64` |
| SQL NULL after fix | `9c7c4d51e4046c52c1dba234f0b439c6e58041e2a823aedd90a2892624fd747c` |

## Android worker loss after victory and payout

From pocket_mortys_nodejs with the isolated diagnostic relay, run

```powershell
node --test test/android-pit-restart.test.js
node tools/android-capture-restart.js $adb emulator-5620 --shop-preview --hunt-text-preview --pit
```

Omit the preview flags without the matching local bundles. The parent
creates one active season and replaces the server process twice. Keep
the parent running throughout. For an offline fixture import, preserve
launcher rooms, use only expired prior Pit seasons and run
tools/restore-owned-sequence.sql before login. The emulator run used
a restored level-17 trainer, a level-8 Fork at 9/28 HP, nine Pure Serums
and one Meeseeks Box supplied for the test. These are observations of the
isolated server on Android 2.41.0 (602), 2026-12-31.

1. Walk to (54,34) in Mortyland, face north and enter. Battle for one
   energy. Use the box on Gunk. Worker one exits with code 78 after
   COMMIT and before the winning turn reaches Unity. At 17:47:42.407 UTC
   the launcher recorded the win. Unity showed ES_CLOSED.
2. After Replacement ready, follow the [cold launch procedure](node-wild.md#delayed-disconnect-after-play).
   The leaderboard showed 25 fame, first place and four energy. MariaDB
   held one WIN with ENERGY payment, streak one, zero boxes and 325
   trainer XP earned (14,582 to 14,907).
3. With no active encounters, use the accelerated season described above.
   Close in four seconds, kick out at ten and enable rewards at seventeen.
   Collect returned HTTP 409 and showed the capacity warning. The final
   rank was one, grants were null and no payout receipt existed.
4. Exit the building, use one Pure Serum on Fork and return. Fork healed
   to 28/28 and stock fell to eight. Collect again. Worker two exits with
   code 79 after committing the arena receipt and before the HTTP reply.
   The launcher recorded this at 17:50:53.139 UTC. Unity showed ES_CLOSED.
5. Tap Play after Replacement ready. Replay arena/rewards/claim from the
   host with the new session and same event. It returned 409 ALREADY_CLAIMED.
   The pending list was empty. One receipt and six components remained.
   Force-stop Unity and enter stop in the launcher.

| MariaDB value | Blocked | After serum | After reconnect and retry |
| --- | ---: | ---: | ---: |
| Coins | 23,556 | 23,556 | 36,056 |
| Coupons | 127 | 127 | 127 |
| Full Recover | 8 | 8 | 10 |
| Pure Serum | 9 | 8 | 10 |
| Halzinger | 9 | 9 | 10 |
| Pure Halzinger | 2 | 2 | 3 |
| Level Up Mega Seed | 4 | 4 | 9 |

Android inventory confirmed ten Pure Serums, ten Halzingers and nine
Level Up Mega Seeds. The automated test uses a fresh starter (203 XP
earned), three workers, real HTTP and SSE. It checks both dropped replies,
stale move rejection, failed and successful claims, cooldown on the fresh
stream and unchanged inventory, energy, XP and score after replay.

Local PNG SHA-256 fingerprints

- pit-worker-entry `1467bbf319e9f3e259d25ef39618f20db7718f626e77653c93435627fbf9163b`
- pit-worker-win `e6e9dbd185409eca4bb8671ea581689e86574d0660677d0ce617ea3bf461a817`
- pit-worker-score `96dcc5e34f03fd5ead1b0bf84a45bcf8eed3d3dbf3695f82294299662889087f`
- pit-worker-full `1659e74112e0f8fcbbb1fea02a20f265d43d834308dd6b838d2a8356055339fc`
- pit-worker-space `e8e611526cebc1702166e44da295f919ca7679c3c1b7d6e9ffee01c33edf4c48`
- pit-worker-claim `dab0c48a93c05130aaa691299e4fe377c546c4794b0fd9c691f1b3775102833e`
- pit-worker-reload `31a200a854be2957224a8e0b20addd19525aef8004c15c63801f28a7ba195c87`
- pit-worker-seeds `e2b3a83f8bef70ceaefdae2534f52e70bbdd32ec3209bdca898bb3c0ba71c427`
