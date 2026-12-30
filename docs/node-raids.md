# Killer Asteroid on the isolated Node server

Use migrations 001 through 010 followed by 017-raid-settlement.sql on a disposable database. Set PM_NODE_GROWTH=campaign-v1 and PM_NODE_RAID=asteroid-v1. Use a new or older trainer in world 1. PM_NODE_CHALLENGES=rotate-v1 enables item and coupon progress. The regular bot and Fight Pit switches are independent. No live event is installed.

With the playable profile disabled, legacy event discovery and bracket queries remain available. The server rejects boss entry with 409 FAILED, returns `{"result":[]}` for pending rewards and rejects claims with 409 NO_REWARDS_PENDING. These are local fallback choices using the [entry error enum](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/raid-match-native.md) and [reward parser and errors](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/raid-rewards-native.md). Run `node --test test/disabled-events.test.js` from the server directory to check the HTTP responses, trainer state, balances and absence of battle events. Android UI handling remains unverified.

## Local schedule

This example creates one instance, active immediately for one hour followed by five minutes of grace, a minute of cleanup and one hour for claims. UTC boundaries are Unix milliseconds. Use a fresh isolated database to repeat the event. Reusing its ID would retain wallets, hits and claims.

```sql
SET @t = CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000 AS UNSIGNED);
INSERT INTO asteroid_events (event_id,shard_id,visible_at,starts_at,closes_at,cleanup_at,rewards_at,ends_at)
VALUES ('RaidBossKillerAsteroid_2025',UUID(),@t,@t,@t+3600000,@t+3900000,@t+3960000,@t+7560000);
```

## Contracts

The [PHP raid event study](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/raid-events.md) and [PvRB evidence](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/raid-battles.md) link to the Android 2.41.0 native analyses and historical data. The game supplies the boss and asset identifiers. The schedule, pricing, shared combat arithmetic and reward policy are replacement choices.

All requests below use POST and session_id.

| Route | Additional fields and behavior |
| --- | --- |
| /event/check | Initialize the event wallet once and request a private stream refresh. Player details report 50 before initialization and restore the previous balance after expiry. |
| /event/brackets | results contains 50 historical rows while visible and an empty array otherwise. |
| /session/battle-boss | raid_boss_id killer_asteroid and currency permits or coupons. Spend one permit, or two coupons only at zero permits. The private battle:start contains absolute balances and shard identity. |
| /session/battle/ready and /session/battle/move | Use the existing campaign fields. Allow 180 seconds to ready and 30 to select, bounded by cleanup. Grace accepts ongoing turns. Capture and Meeseeks are unavailable. |
| /shard/scores | Integer range 6. Return the first three and up to six neighbors on either side of the player. |
| /event/pendingRewards | result contains the score window, ladder, event_data and nested did_win. Only the reward window allows claims. |
| /event/claimRewards | Supply event_id RaidBossKillerAsteroid_2025. Grant all base components plus bonuses on defeat. A full stack or storage leaves the entire tier pending. |

A room stream projects shard:raid-boss-state-changed on connection, event check, room or state change and damage. A one-second poll emits shard:raid-boss-removed on expiry or leaving the room. Private battle turns use separate enemy instances. Losing the last stream abandons a battle. Another player's final blow closes remaining encounters on stream polling, readiness, action or timeout. Live battles require the same Node worker. A restart cannot resume a battle. A later admission can retire a stale receipt on boss defeat, cleanup, rank freeze or after the previous 180-second readiness window plus timestamp precision. No entry refund is issued.

### Room changes during a raid refresh

A stale account room ID can survive removal of its room. The Node stream
checks for a unique, connected room with the exact saved ID on each poll.
The same filter applies to /event/check and battle admission. A duplicate
ID in another world makes the route ambiguous even when the first row
is in Mortyland. When the match disappears,
the stream removes a previously shown boss once. Restoring the room sends
current HP even if the player never reconnected. The event/check route
also requires an exact room match before opening or refreshing the wallet.
This preserves cross-room discovery and keeps entry restricted to world 1.

Run `node --test --test-name-pattern="stale room|case-only room" test/raid.test.js`
from the server directory to exercise the HTTP and MariaDB checks and the
live stream across room deletion and restoration.

Run `node --test --test-name-pattern="ambiguous raid room|raid stream removes ambiguous" test/raid.test.js`
to exercise the duplicate case. The disposable rooms Red in world 1
and RED in world 2 compare equal under the schema collation. A new
battle must return 409 before any permit or coupon debit, receipt or
battle frame. A rejected refresh must leave the permit wallet and its
revision untouched. After the alias is removed a retry charges once.
A separate live SSE test checks one removal and restoration with fresh
boss HP after the room is repaired.

The stream reads session membership, the private event/check revision, the event and the database clock in one MariaDB statement. If the connection changed rooms during that read, the server discards the snapshot and polls again. The room revision is part of the internal comparison so a fast exit and return to the same map still sends the current shard. A retired session stops polling. Neither revision is sent to the client.

Run `node --test --test-name-pattern="delayed raid refresh" test/raid.test.js`. The real SSE test holds a refresh while the trainer leaves, stages 75 damage and releases the pending read. Check that the next frame removes the boss without an intervening state update. Rejoining must show 30,860,725 HP. A second rapid exit and rejoin must refresh even at unchanged health. This checks server delivery. Android map rendering still needs verification.

## Rules and tests

One shard starts at 30,860,800 HP. Each committed turn locks the event and refreshes HP before combat. The player acts first. The Rock boss mirrors the lead's level and defence, ignores poison and paralysis, and chooses uniformly among four historical percentage moves with AP. The server floors the percentage of maximum HP before applying element and stage multipliers, then floors again. A miss costs AP. There is no immediate XP or trainer challenge credit.

Only HP removed by the acting player counts. Zero damage can establish participation. Retreat, timeout and forced switches do not count. Ranking uses damage descending, earliest achievement and then player ID. Ranks 1 through 100 get a normal level-5 MortyNoDinos with fresh IVs, zero EVs and learned attacks in storage. Ranks above 750 have no historical tier.

### Stable ranks during payout

The active board uses live hits. During the reward window the first committed standings read, pending lookup that computes ranks or successful claim records every participant's place in the existing `asteroid_players.final_rank` column under the event lock. A capacity failure on a direct claim also commits these standings. The server rolls back all payout writes to a savepoint and returns `NOT_ENOUGH_SPACE`. Other transaction errors roll back normally. Claims still expire at event end.

This replacement rule prevents a deleted account from changing another player's tier after ranks are recorded. Its removal leaves a gap on the board. Older saves may have final ranks only for paid players. Those ranks are preserved and unranked participants fill the remaining places in damage order. Earlier deletions cannot be reconstructed from missing hit records.

Migration 017 adds asteroid_events.ranks_frozen and marks events with existing ranks or grants. The event lock protects this flag and the first committed standings together. The flag survives removal of the last ranked account. An older save where every record of settlement was already deleted has no evidence to backfill.

If a schedule edit moves a settled event back before rewards, the visible shard reports cleanup until rewards_at. Players can still read their frozen standings. No new entry, permit debit, coupon charge, further damage or early claim is allowed. The original payout tiers remain available during the revised reward window. This is a replacement safeguard against reopening ranked combat.

Run `node --test --test-name-pattern="schedule rewind|settlement migration" test/raid.test.js` from pocket_mortys_nodejs. The HTTP and SSE fixtures check new and returning players, a deleted leader, the revised claim time and second-place payout. The upgrade fixture reruns migration 017 before and after removing the last paid player.

The two pending-rank tests in `test/raid.test.js` exercise a full item stack, leader deletion, a previously paid rank, a direct claim before any pending lookup and concurrent retries. The second-place base payout remains 1,450 coins and 20 coupons plus its other components, even if the first-place account disappears.

Run from pocket_mortys_nodejs with Docker running and Node dependencies installed. The PHP clone is only needed for regeneration.

```powershell
node tools/export-raid.js ../../pocket-mortys-php-server
git diff --exit-code -- lib/raid-brackets.json
node --test test/shop.test.js test/evolution.test.js test/growth.test.js test/wild.test.js test/effects.test.js test/items.test.js test/challenges.test.js test/arena.test.js test/raid.test.js
```

The fixtures cover competing final hits, zero damage, late write rollback, stale payments, timeout, score ties, base and bonus claims, full inventory and real SSE across rooms. Remaining checks include emulator discovery at 37,58, the boss model and animations, permit display after reconnect and reward presentation. The shard health endpoint remains unverified. The isolated rollover test below covers separate schedules. Existing installations still require a schema decision. Other bosses remain open.

See [event entry and private stream loss](node-integration.md#event-entry-and-private-stream-loss) for payment rollback, disconnects during commit and retry behavior.

### Storage recovery

Run `node --test test/raid.test.js` from pocket_mortys_nodejs. The storage test keeps the starter and adds 349 synthetic legacy rows without growth records. It defeats the boss at one remaining HP, attempts a full-storage claim, buys the normal 100-slot expansion and forces a database failure on the final claim receipt. The expansion remains committed. The reward transaction must roll back entirely, leaving the claim available. Two competing retries must give one success and one ALREADY_CLAIMED. Verify all prior collection entries and decks, the exact new Morty projection, zero EVs and the final wallet.

The [paired launcher](node-android-bootstrap.md#event-victory-and-claim-checks) covers stack and storage failures in succession with a stream replacement after each failure. Only the isolated test database receives filler rows.

### Shared defeat and delayed phase updates

Run `node --test test/raid.test.js` against the disposable fixture. The delayed build-up test pauses stream cleanup across the opening boundary, then spends one permit. Cleanup rechecks the live raid phase while holding the party reservation, including on retries. An active or grace-phase battle stays playable.

If a worker misses the final blow, the next admission checks the damage saved for the interrupted raid's own season. With one HP left, the party stays reserved during the active window. At zero HP the player can start another battle immediately. A successful database-backed admission marks the old encounter abandoned in the same transaction. Failed admissions roll back that change. Legacy bot battles only read the reservation.

Run `node --test --test-name-pattern=defeat test/raid.test.js` in the server directory. Four recovery cases simulate worker loss by dropping the timer and in-memory battle, then set shared damage directly. They cover wild, campaign bot, legacy bot and Fight Pit entry, including a maintenance rejection before the paid retry. This is a Node recovery policy.

The shared victory test uses two accounts in different rooms. The first player deals damage and stays in battle. The fixture advances the shard to one remaining HP, then the second player lands the final hit. The first stream receives the defeated shard and an ABANDONED result for its own battle. Retrying the old turn cannot spend AP or change HP. Only the two actual hits count toward standings. Both players receive the base and bonus components once, even though only one delivered the final hit. This tests the isolated payout policy using HTTP, SSE and MariaDB. The Android presentation of the interrupted battle still needs verification.

## Permit balances across battle modes

While the isolated event is visible, each private friend battle start and the older bot handler use the same event permit balance as player details. The older handler can still run when raids are enabled independently of campaign bots. Trainers without an event wallet see the initial 50. A spent balance of zero stays zero. After expiry, both views return to the account's saved permits. Reading the balance leaves the saved account and the event wallet unchanged. Opponent views exclude all wallet fields.

Run `node --test test/raid.test.js` from pocket_mortys_nodejs. The regression spends 50 permits through ordinary entries and retreats, races two coupon requests, then compares both trainers' HTTP profiles and private SSE battle starts before and after event expiry. A separate bot regression checks the first permit debit. The [Android transport check](node-android-bootstrap.md) with `--events --trading` compares each friend's three wallet fields after a raid entry and verifies opponent privacy. Unity wallet rendering remains unverified.

### Claim recovery across login

The three `raid payout survives login` cases in `test/raid.test.js` start with a disposable trainer, one remaining boss HP and a capacity constraint on Plutonic Rocks, Morty storage or stat seeds. The trainer delivers the final hit. The fixture advances the schedule to the reward window and the first claim returns `NOT_ENOUGH_SPACE`.

All three cases rotate the session through login and open the returned SSE URL. The old session cannot claim. The new profile shows no partial payment and the event remains pending. From that point all recovery actions use HTTP.

* The trainer starts with nine rocks and uses one to replenish AP spent on the last hit. The stack drops from nine to eight, so the two reward rocks fit.
* In the storage case, the trainer spends five test coupons to expand storage from one to 101. The original one-slot limit is synthetic.
* With ten of each stat seed and nine Level Up seeds, the trainer crafts `RecipeMegaSeedLevelUp` through `/session/recipe/use`. This consumes one Attack, Defence and Speed seed. A second request hits the output cap and spends nothing. The three raid bonus seeds bring each input stack back to ten.

After claiming and signing in again, the tests compare every item quantity, the currency balances, the complete MortyNoDinos projection and the unchanged active deck. Another claim returns `ALREADY_CLAIMED` and pending rewards are empty. These tests cover server persistence. They do not verify the Unity dialogs.

Mega Seeds can still fill an item stack. The [Android item evidence](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/remaining-item-evidence.md) identifies their intended stats but leaves multiplayer growth rules unresolved. The Node party item handler currently rejects seeds. Crafting requires all three inputs and space in the output stack. It cannot resolve every full inventory.

## Lost workers and lost payout responses

Run `node --test test/raid-restart.test.js test/restart.test.js` in
`pocket_mortys_nodejs` with Docker running. The raid fixture runs four
successive Node processes against one disposable MariaDB. It sets the boss
to one HP, fixes attack randomness and advances timestamps in the test
database. All failures below are injected in the child processes.

1. Exit before the killing turn commits. Entry already cost one permit.
   The hit, AP debit and shared health change roll back.
2. Reject the old move and immediate reentry. Age the abandoned worker's
   encounter by 182 seconds. A second admission costs another permit and
   closes the stale receipt. Exit immediately after committing the killing
   blow. Exactly one point of damage and one AP debit persist.
3. Sign in again. SSE reports zero health and boss_dead. Advance to rewards.
   Commit the payout and exit before the HTTP response reaches the caller.
4. Retry the claim. HTTP 409 ALREADY_CLAIMED and an empty pending list
   agree with the reloaded profile. The first-place fixture finishes with
   48 permits, 2,000 coins, 39 coupons including three starting coupons,
   and one level-5 Normal MortyNoDinos in storage. The active deck is unchanged.

The tests verify durable state across process loss. They do not resume a
lost live battle or verify the Android UI after a dropped response.

## Raid admission on older saves

The isolated raid uses its own event permits, damage ledger and rewards.
A trainer without a growth record can enter without converting the save.
A conflicting record rejects admission before a permit or coupon debit.
This follows the same compatibility decision as Moving Mortys. Neither
mode grants trainer XP.

Run `node --test test/raid.test.js` from the server directory. The older
account test starts with no trainer or fighter growth records and one
point of boss HP remaining. It checks 49 event permits after admission,
one credited damage point, a single MortyNoDinos grant and duplicate
claim rejection. The legacy permit balance and trainer XP stay unchanged.
These checks use synthetic data and private event callbacks.

See [ranked payout recovery](node-integration.md#ranked-payout-recovery)
for optional migration 021 and the checks after a lost database commit acknowledgement.

See [event entry with damaged saves](node-integration.md#event-entry-with-damaged-saves) for lead validation before payment and the isolated recovery checks.

## Consecutive Killer Asteroid seasons

The ordinary migration 010 still restricts the event ID to
`RaidBossKillerAsteroid_2025`. No existing table or constraint is changed.
Only the raid test and the disposable `--check --events` launcher create
a fresh MariaDB schema accepting numeric suffixes. This is an isolated
experiment pending a migration decision. Do not reuse an existing ID.
The 2026 and 2027 identifiers are synthetic.

In the PHP research checkout with the Android 2.41.0 ARM64 split and
method map prepared, repeat the native inspection in default WSL.

```sh
bash tools/research/rea.sh --version
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json > .research/rea-node-raid-season.json
bash tools/research/ghidra-targeted.sh "$PWD/.research/ghidra-node-raid-season.json" ".*(NetworkRoomAPI..(UpdateRaidBossFromDict|RaidBossRemovedHandler)|MPRaidBossRewardsData..Parse|MPRaidBossInfoState..[<]GrabActiveEventData).*"
```

REA 6.8.0 and Ghidra confirm the dictionary reads for raid_event_id in
UpdateRaidBossFromDict at 0x17b0ca0 and the reward bracket parser at
0x15d78f0. See also [Android raid data](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/raid-data.md)
and [entry fields](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/raid-match-native.md).
The entry request identifies the boss alone. A delayed entry cannot identify
the season the player saw. The server requires exactly one visible schedule
from visible_at inclusive through ends_at exclusive. Overlap hides the raid
and blocks admission. Keep the claim window clear of later build-up periods.

For each season the replacement server retains the same boss, asset, HP,
attacks and historical reward ladder. Bracket keys, scores, private wallets,
match receipts, frozen ranks and payouts use the selected event ID. A live
stream removes the old ID before sending the new shard. Old battle IDs
cannot damage the next boss. Claiming with a previous ID cannot spend the
new reward. This does not establish native UI support for synthetic IDs.

Run `node --test test/raid.test.js` from the server directory for consecutive
victories and claims, overlap rejection and rollover during live combat.
The Android launcher additionally opens a second season after settlement
and checks live removal, new health, two fresh permit balances, empty
scores and rejection of the old claim.

### Releasing prizes from consecutive raids

Run `node --test --test-name-pattern="a second raid on" test/raid.test.js`.
After both payouts, release the two No Dinos Mortys together. The first
release succeeds and a repeated release returns 404. The active season
still reports ALREADY_CLAIMED and the expired one reports NO_REWARDS_PENDING.
The grants, wallet and Mortydex catch remain intact. Neither instance
returns on profile reload.

The [Android bulk release](node-evolution.md#android-day-care-bulk-release)
separately verified that releasing two of four copies kept the other two.
All four raid grant records remained in the disposable database. Replaying
the claim requests was confined to the automated fixture.

## Pending rewards at the end of a raid

Before returning a nonempty `/event/pendingRewards` result, Node checks
the current calendar after the ranking transaction commits. The same
event and shard must still be in the reward phase. An expired or
ambiguous calendar gives an empty result. The read preserves the frozen
ranks and grants nothing. A separate claim still checks the deadline.

Run `node --test --test-name-pattern=raid.pending.list test/raid.test.js`
to advance a disposable MariaDB connection to the exact deadline during
commit. The Android launcher with `--check --events` verifies a live
pending reward's `event_state_next_timestamp` against the saved end time.
These checks cover server timing and transport. Unity display remains open.

## Damaging status attacks and forced replacements

The isolated server uses the approved Killer Asteroid immunity rule.
A level-5 MortyBandanaJerry learns AttackFanArt and AttackSoCold in the
campaign catalog. In the Android effect definitions both start with a hit.
The second effect attempts poison or paralysis. Against the boss that
second effect reports `is_accurate: false` with no defender update. The
first hit still consumes one AP and credits exactly its damage to the shard.

Run from the Node server directory with the isolated database prerequisites.

```sh
node --test --test-name-pattern=raid.status.chains test/raid.test.js
node tools/android-server.js --check --events --shop-preview --trading --emulator "$adb" emulator-5616
```

The HTTP tests cover both hits, a player miss and a boss miss. The emulator
check uses the second synthetic shard. It adds a generated fighter to the
disposable account, stages the lead at one HP, and keeps the original lead
as a healthy reserve. After a knockout it verifies a single SWITCH action,
retreats, reloads HP and AP, and compares the hit ledger with the score.
A miss can require another attempt, capped at ten per attack. Each entry
spends one test permit. The driver heals and restores the original deck.
This exercises HTTP and SSE independently of Unity animation playback.

An unusable reserve remains an open case. With an empty move list on
the only living reserve, a one-HP lead was knocked out in a disposable
raid. Entry consumed one permit and the server sent FORCE_SWITCH.
Both the living reserve and a fainted member returned HTTP 409 on switch.
A valid exhausted attack still supports AttackStruggle. The empty list
does not. The replacement policy for that save condition is pending.

## Android 2.41.0 build 602 raid defeat and recovery

On the isolated Android launcher, use a fresh active schedule in world 1.
This run used the numeric suffix experiment above with a 2026 test
season after 2025 settled. From Mortyland's portal at (30,35), go south
to the street, east to x=36, then north to (36,56). Face the boss at
(37,58) and press A. Guard Rick offered entry for one Hunter's Permit.
The account remained in WORLD during that prompt, then changed to
OCCUPIED after admission. No menu-state exception was necessary.

With a level-100 starter at 118/236 HP and a dazed level-5 Bacterium
Morty, Outburst scored 59 damage before a knockout. The leaderboard
showed rank one and 59 damage. Close it and wait for the Healing Center.
Surgeon Rick confirmed recovery without a separate heal request. Before
the repair both Your Mortys and MariaDB still showed 0/236 and 0/20.

Node now restores the active deck in the losing turn transaction, using
the same equipped AP and HP rules as manual healing and Moving Mortys.
The knockout effect still reports zero HP. This is replacement behavior
based on the client dialogue. Fight Pit follows a different return path
and is unchanged.

For the repeat, retain the first battle and its 49 permits. On a copy
of the disposable save set only the starter to 1 HP before login. Enter
again and use Outburst. The second hit earned 56 damage. Unity showed
115 total, matching both hit rows. The account retained 48 permits.
After the return animation Your Mortys showed 236/236 and 20/20.
Equipped AP in MariaDB was 5/5 and 12/12 on the starter, 10/10 and
12/12 on Bacterium. Damage varies.

Run `node --test --test-name-pattern="raid defeat restores|recorded zero AP restores" test/raid.test.js`.
A recovery write failure must leave the battle retryable with no hit
or turn result. Retry once and check a single hit, a single permit debit,
full HP and AP on profile reload and the reduced boss HP on re-entry.
A forced switch preserves zero AP until the last fighter falls.

After both losses, set closes_at, cleanup_at and rewards_at on the
active test row to database time plus 4, 10 and 17 seconds respectively
in milliseconds. With the boss alive, Unity displayed FAILED and
enabled Collect for rank one. The base awards included 2,000 coins,
35 coupons, 14 items and one level-5 Normal MortyNoDinos. Unity
confirmed Day Care delivery. The wallet moved from 13,500 coins and
three coupons to 15,500 and 38. Replaying /event/claimRewards for
this event returned 409 ALREADY_CLAIMED. /event/pendingRewards had
zero entries. The next run covers victory bonuses.

| Local screenshot | SHA-256 |
| --- | --- |
| Entry | `ff4cc033ae0fb4667339606137dcd8db13abbafc8f592dbcabb70f2b841c6c57` |
| Battle | `b607974614a6414625df14eb737170a2f115592ff21c47dbe33aee31bddb1f01` |
| Brackets | `095d59f5dc44a81063f718279deac129fb74d3580dd8c8f0ada8f6b38b49d200` |
| First hit | `d31b40262aa7ad9ece97aa04daf46ed26102ca6f40ad5f4dc51d94292cd7cae5` |
| Surgeon Rick | `80bb643dfb3e7ccf5f3819497b847bec4585cc763073fba338090f449c43098f` |
| Before repair | `9f2e04c7aa14bab2331f34187f35d956aa6b944feb259cd63aeacb9fa5ff0721` |
| Repeat | `9582f1ca0491e3ffdfe92be5c7baf2a1f0651c2ccc9a8105d4be9c5da162e3da` |
| Cumulative damage | `40a805813967fe5d245d430cb0997a4b08bcff2bab3044616bec7808f525af55` |
| After repair | `c27fb5dafba05117b11cefa5571e7753c4c8b48541164bc12519ffddfd77522f` |
| Collection | `6dc29c5a7c5f6db4d7c8c7ba7b397d2a4e1d1fb5c3c283810cfb2a850055d64a` |
| Day Care | `87a6db5c8982cd8657ae0fb51f92d03d504ce141d1dbe761c623e1249f9818a0` |

## Victory, item capacity and retry on Android 2.41.0

Keep the paid 2026 season above and its inventory. End its claim
window after collection. In the numeric suffix fixture start 2027 with
total_damage set to 30,860,799 to simulate the rest of the shard's
damage. Only the final point was earned in this run. At (36,56) pay
one permit and use Outburst. The first permit of the new season left
49. Android showed VICTORY and a leaderboard score of one. The
previous season retained 48 permits and its existing payout.

With no battles left, set closes_at, cleanup_at and rewards_at to
database time plus 2, 4 and 7 seconds. The open result panel reached
zero without offering Collect. Closing it and rejoining Multiplayer
after a cold restart displayed the pending victory with Collect.
See [Collect after the leaderboard timer expires](#collect-after-the-leaderboard-timer-expires) for the fresh-session comparison.

The earlier payout left eight Morty Manipulator Chips. Seven more
would exceed ten. Collect kept the victory pending, recorded no new
receipt and left balances at 15,500 coins and 38 coupons. Unity's
English warning blamed Morty storage despite only five of 350 slots
being occupied. The [claim callback](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/raid-rewards-native.md#collection)
at 0x15d54cc handles NOT_ENOUGH_SPACE for both capacity limits.

Dismiss the warning, set just the disposable chip stack to three and
press Collect again. The twelve grants included all eight base entries
and the victory bonus of one coupon and one Mega Seed each for
Attack, Defence and Speed. Unity displayed 35 credits and one extra.
The save held 17,500 coins, 74 coupons, ten chips and two distinct
level-5 Normal MortyNoDinos across the two payouts. Replay returned
409 ALREADY_CLAIMED and pendingRewards was empty.

Run `node --test --test-name-pattern="a second raid on" test/raid.test.js`.
The regression uses two victories and retains the first seven chips
to test overflow, rollback, retry at exact capacity and both receipts.

### Coupon entry and English capacity warning

Build the [optional preview](node-moving-mortys.md#optional-english-text-preview)
and run it with the shop preview (manifest 1022, text 1007). On another
copy of the paid save, end the 2027 window and repeat the one-HP setup
for 2028. Before login seed only the new season's asteroid_players row
with zero permits to simulate exhaustion. Guard Rick offered a permit
for two credits and admission changed 74 credits to 72. Outburst won
and scored one. The immediate panel still showed Keep Fighting in the
sampled frames. Close it before accelerating the same three deadlines.
This time Unity opened victory collection automatically from the world.

With ten chips in inventory, Collect left the reward pending and showed
the revised English text for WARNING_CANNOT_COLLECT_MORTY_LIST_FULL.
It fits in two lines and mentions both item limits and Morty storage.
The preview affects every use of that shared English label. It cannot
identify the exact item. The original client text and default launcher
remain unchanged. Both runs used accelerated clocks and synthetic
season IDs. Neither establishes the original schedule.

| Local screenshot | SHA-256 |
| --- | --- |
| Final bar | `f5660b3f82daaddcd146afb53521b37e18e6e643a6e82b1889b626f73767fd13` |
| Victory | `ccbadc1c51655809b71e60ef8f2bcab0e4cf1a1f00141ac7025e7ab30a99849a` |
| One point | `5314953d5345ae0277c48cc23bf003d82ed5b7ca3b845b286cc116a03b1f714a` |
| Rejoin | `fcee63e2c83e712ee9ca6f00e9b2a29f1bf4f98b195d3408b7354fb46ed4b105` |
| Original warning | `272f21fde1876d0dbcb66b02c35db6d0d3d6a23da0f0ad3912a4fcff4175f22d` |
| Bonus coupon | `7cdd06b933b141a49f2dbce224746043343453791e5edf571b78ee9c625dd368` |
| Coupon entry | `cc2eba46f6d1ef7488bc9ee37ec58b6146f67fd27f894e8945d522481d3c6153` |
| Preview warning | `560df56c3ea46a12681b0402fdd737cb7352ce6c57c41081ee1ddc8a70f8eb12` |

## Collect after the leaderboard timer expires

If the timer disappears but the post-battle panel still says Keep
Fighting, press **Back** once. In the first raid reward cycle of a fresh
Android 2.41.0 session, this opened a new victory panel with Collect.
Switching between Leaderboard and Rewards alone did not. If an earlier
raid already opened a reward panel during this session, close and
relaunch the app and rejoin Multiplayer before the claim window ends.
The 2027 run above required that fallback. Check available item space
and Morty storage before collection.

### Device check

After paying 2028, end its claim window. Start a new synthetic 2029
season at one remaining HP, then cold launch and rejoin. Repeat the
permit victory at (36,56). Leave Leaderboard open and accelerate the
three deadlines by the same 2, 4 and 7 seconds as in 2027.
Android posted /event/pendingRewards successfully while the panel was
open. Rank one was frozen, one point was credited and 49 permits
remained. The panel still lacked Collect after switching to Rewards.
Pressing Back brought up Collect within the 2.3-second observation
interval. Before collecting, verify the pending event is 2029 and
grants is null. In the disposable fixture reduce the ten chips to three.
Collect once. The 12 grants took the wallet from 19,500 coins and 108
coupons to 21,500 and 144. A host replay returned 409 ALREADY_CLAIMED
and the pending list was empty.

| Local screenshot | SHA-256 |
| --- | --- |
| Expired leaderboard | `e7d0cf359a856dcf44fd9a14030e068dd7f7ebc0c91e7024b1192ec03cc3da31` |
| Rewards tab | `d62768f2e99c613e3776117ac4ff811ab5205d0bd6b364c2b8d307bddba6f962` |
| Back opened Collect | `32ac2c6e552e7e2f92139fec895b9979c842f7c7f34fe3c612ea28b7917416b1` |

### Why a second session can matter

REA 6.8.0 and targeted Ghidra inspection of the same ARM64 build
found the following paths. Addresses are native RVAs.

* MPRaidBossInfoState.Activate (0x15d3198) sets button visibility
  using _showPendingResults at offset 0x120. ManualUpdate (0x15d4258)
  updates the timer, dialogue and tutorial. It does not enable Collect.
* MPWorldState.ShowRaidBossFTUE requests pending results at 0x1647d04
  for state 6 after world and deep-link checks. The callback at
  0x1646244 checks that the world is current before trying to open
  rewards. TransitionInComplete also tries at 0x1644230.
* TryPushRaidRewardsState (0x1644514) requires pending data and a
  clear MPRaidBossDefs.pushedEventRewardsForSession flag. It sets
  pending mode, requests the panel and sets that flag. The guard
  explains why a second season in one process can behave differently.
  Its value was not sampled at runtime. No repeat SSE or automatic
  grant was added.

In the PHP research checkout in default WSL, with the ARM64 split and
method map prepared, run the following commands.

```bash
bash tools/research/rea.sh --version
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json > .research/rea-raid-panel.json
bash tools/research/ghidra-targeted.sh "$PWD/.research/raid-panel.json" ".*(MPRaidBossInfoState..(Activate|ManualUpdate|AddEvents|UIBackHandler)|MPWorldState..(TryPushRaidRewardsState|OnRecievedClaimableRaidRewardsInformation|NetRoomRaidBoss.*Handler|ShowRaidBossFTUE|TransitionInComplete)).*"
```

From the Node server directory run
`node --test --test-name-pattern="a reward arriving" test/raid.test.js`.
The test follows boss_dead through reward on a real stream, returns
from OCCUPIED to WORLD, reconnects and checks that the same unpaid
result survives until a single successful claim. It covers server
persistence independently of the Android session flag.
