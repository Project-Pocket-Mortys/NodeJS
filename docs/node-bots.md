# Isolated trainer battles

Use the disposable [campaign database](node-growth.md) with migrations 001 through 008, PM_NODE_GROWTH=campaign-v1 and PM_NODE_BOTS=campaign-v1. Add PM_NODE_CHALLENGES=rotate-v1 to test [challenge credit](node-challenges.md). Ordinary room bots support older trainers and enrolled trainers. Fight Pit permits older accounts without granting trainer XP. No save conversion runs.

## Contract and provenance

[Android 2.41.0 trainer start](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/bot-start-native.md) describes the PvB parser, trainer identity, placement and owned roster. [Room state and item restrictions](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/bot-state-native.md) distinguish capture from ordinary trainer item use. These analyses establish client behavior. They do not identify the original combat AI or payouts.

* POST /session/battle-bot uses session_id and bot_id. The existing room and 60-unit distance checks precede battle creation. Only the owner receives battle:start. The opponent has matching bot_id and player_id, placement.coord, state BATTLE and independent owned Morty IDs. The room receives room:bot-state-changed.
* POST /session/battle/ready opens a 30-second selection. POST /session/battle/move shares the [campaign resolver](node-wild.md) for attacks, switching, items and retreat. Capture chips are rejected before any debit. A replacement bot member starts with fresh stages and takes no extra attack on the switch. The private battle:turn-result reports the new active ID and roster.
* The wild_encounters and wild_effects tables also store PvB turns. For trainers the three JSON snapshots hold arrays in roster order. The live battle keeps the mode and active ID. No restart resume is implemented. A timeout or final stream disconnect abandons the encounter. The room bot returns to WORLD after any terminal outcome.

## Replacement decisions

Use Node's one to three preview species and trainer level capped at 100. Generate stats and attacks using the existing campaign rules. Use the same move scoring, statuses, AP and damage logic as wild combat. Allow restorative items and the Meeseeks Box following the isolated PHP bot handler. A win against the last opponent grants one trainer award and one eligible active Morty award using that opponent's yield. Commit the bot_xp_awards receipt, progress, inventory, HP and AP together. No Circuit Board, currency or other unverified loot is reported. Approved trainer challenge credit counts a win or loss as completion and only a victory as a win.

## Verification

Run the [full isolated suite](node-challenges.md) or run `node --test test/growth.test.js` from pocket_mortys_nodejs with Docker running. The HTTP fixtures check trainer-shaped starts, competing players, duplicate moves, team switching, chip refusal, item debits, timeout, retreat, defeat and a failed victory write followed by retry. The tests inspect private event callbacks and persisted rows.

The [Froopyland run](#android-trainer-win-in-froopyland) covers Android entry, an automatic opponent switch and the returning room. The defeat run below covers forced player switching. [Interrupted trainer selection](#android-2410-602-interrupted-trainer-selection) covers a force-stop and a connected timeout. The paired shell check below covers live bot streams through two emulator transports. Original multiplayer AI, respawn schedule and item payouts remain unknown.

## Weekly win and claim

The [paired Android check](node-android-bootstrap.md) uses one disposable trainer and one same-room observer. It stages the weekly ChallengePvPWin template at 49 of 50 and gives the trainer one Meeseeks Box for each member of the largest generated team in world 1. The normal UDP probe sends a fresh position at the bot after returning from other dimensions. Without a current position the server can reject the start with 403.

Each intermediate knockout must switch opponents without a trainer XP award or win credit. The final knockout completes the weekly goal. Verify one XP receipt, the trainer XP delta, spent boxes, the private challenge alert and the observer's BATTLE and WORLD transitions. The observer cannot claim the reward. After replacing the owner's SSE stream, the pending reward is claimable once. A duplicate claim fails and the inventory grows by one speed seed. Rejoining exposes the bot in WORLD state.

This scenario exercises real HTTP, UDP, MariaDB and SSE via scripted shell transports. It stages earlier progress and does not establish how Unity renders switches or claims.

See [room battle delivery](node-integration.md#room-battle-delivery) for disconnected starts, spawn release and same-session retries.

## Room movement and roster recovery

The UDP handler in `official_game_server.js` stores the room ID alongside each position. A database room change can become visible before movement registration finishes switching rooms. The Node consistency rule uses only finite coordinates from the requested room. This applies to both legacy and campaign trainer battles.

* POST `/session/room-details` falls back to [0, 0] for a missing or mismatched position. With an empty bot cache it uses the requesting trainer's saved level to populate the roster. The previous code referenced an undefined variable and returned HTTP 500.
* POST `/session/battle-bot` and POST `/session/collect-pickup` return their existing HTTP 403 unknown-position responses until current-room movement arrives. The 60-unit and 8-unit limits stay unchanged. The server leaves the pickup, inventory and wallet intact and emits no pickup or battle start notification for the rejected attempt.

Run `node --test test/shop.test.js test/integration.test.js` for stale coordinates, recovery, roster generation and valid retries. The tests inject UDP position records into the running server and exercise HTTP against disposable MariaDB. They do not measure the timing of a live Unity transfer.

## Bot previews and rematches

With both campaign switches enabled, a generated room bot uses the combat
level cap of 100. Its preview HP comes from the same species, level, IVs
and zero EVs as its starting battle HP. Previously a room could advertise
22 HP and start combat with 12 HP. Growth inputs stay private in memory
for the lifetime of each preview member. Each encounter creates new
owned IDs, full HP and AP, and fresh temporary effects. Rematches reuse
the preview's stats until the room roster is regenerated. This consistency
rule is a local implementation decision. Original multiplayer rematch
behavior is unknown. Legacy rooms keep the prior placeholder formula.

Run `node --test --test-name-pattern=campaign.room test/growth.test.js`.
One test joins a generated room, starts and retreats twice per bot, checks
new identities with identical starting combat stats, and refreshes the
roster. Another forces a level-102 roll and compares the level-100 room
response with fresh SSE bot events. Neither test verifies Unity rendering.

## Default bot rosters

The original schema can use the same room preview calculation as campaign
mode. A generated fighter keeps its species, member ID and stat roll for
the lifetime of the room bot. The default battle uses the trainer's level
capped at 100, with matching HP, combat stats, XP bounds and up to four
learned moves. IVs and EVs stay out of the response. A supplied roster
without preview inputs keeps its existing HP and level when available.

The [Android bot parser](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/bot-start-native.md)
recognizes bot_id and player_id as aliases. The start frame supplies both
with the same value, state BATTLE, placement.coord and an empty owned_items
array. These fields match the campaign response. The parser alone does
not establish which fields the original service always sent.

Default bots choose from the active member's moves with AP remaining.
The private turn reports the selected slot after one AP is spent. An
exhausted member uses Struggle without adding an equipped slot. Failed
writes, forced switches and a knockout before retaliation cost no bot AP.
The switch frame reflects the defeated fighter's spent AP. A rematch
recreates the full roster from the unchanged preview.

### Default room combat

Default trainers use the [campaign combat rules](node-wild.md) for speed,
accuracy, damage, elements, recoil, drain, stat changes and ailments.
The player acts first on a speed tie or when either speed is unavailable.
These are replacement rules. The original server formula remains unknown.

Each move uses the same stat requirements as default wild combat. A
reserve with incomplete stats no longer changes the lead's damage.
For example, a fighter missing attack can still use Cry and take a
calculated hit when its defence is known. If a hit cannot be calculated,
only that action falls back to 20 damage from the player or one to three
from the bot, bounded by remaining HP. The fallback checks paralysis
and AP and preserves other ongoing effects. The fallback leaves missing
stats untouched. The legacy XP award still uses its existing defaults.

The resolver in `lib/room-bot-turn.js` stages both fighters before the
account transaction. An interrupted or paralysed actor spends no AP.
The transaction rechecks the actor's stats and commits HP, AP, any item
debit and final victory together. Bot AP, stages and ailments remain in
the encounter. Replacing the bot resets its stages. Player stages follow
each fighter across switches.

In the level-five test, Outburst with 40 attack removes 13 of Scruffy's
19 HP and Slam removes 6 of the player's 20 HP. Reducing player speed
from 9 to 8 lets Scruffy knock out a 3 HP lead before Outburst. The
tests also exercise concurrent moves, failed writes, switches, treatment
and private turn ordering.

Run from pocket_mortys_nodejs using the [Android setup](node-android-bootstrap.md).

```sh
node --test test/legacy-bots.test.js
node tools/android-server.js --check --default-capture --emulator "$adb" emulator-5616
```

The default emulator check sets a synthetic position at a generated bot,
damages the starter and stages one Serum. It checks the room preview
against the private start, uses the Serum to draw a counter, retreats
and verifies the fresh roster on rematch. A synthetic Cry slot then
checks that the private turn reports a defence drop even with a missing
attack stat. The fixture restores the stat before the wild encounter. These are shell HTTP and SSE
checks. They do not establish Unity animation or UDP movement behavior.

## Default bot reservations

With campaign bots off, the server keeps each fight in memory. A living
party and a writable owner stream are required. One player can hold one
bot and each bot can have one owner. A failed start delivery, disconnect,
timeout, retreat, victory or defeat releases the reservation. Start frames
omit private session metadata.

The default handler now uses the same replacement timing as wild fights.
Allow 180 seconds for readiness after start or a continued turn and 30
seconds for an attack after readiness. Retreat remains available before
readiness. Requests arriving in the same turn cannot both finish it.
The client supplies no turn number, so a retry after the next readiness
cannot be distinguished from a new action.

Run `node --test test/legacy-bots.test.js` from the server directory.
These HTTP, MariaDB and simulated stream tests cover reservation races,
failed delivery, readiness, expiry and terminal outcomes. With growth disabled, each attack locks the account and active Morty,
checks HP and attack slots, and saves AP and counterattack damage.
A final knockout draws no counterattack. Both XP awards use the same
transaction as the attack. The server checks the room bot and deadline
before commit and sends the private result after commit. A failed SQL
award leaves the turn open for retry within its deadline. Expiry rolls
back the writes and releases the bot. The tests inject both failures.

This uses existing Node damage and XP formulas. Default combat
tuning remains open. The growth-enabled fallback
for unenrolled saves is covered below. No migration or Android UI
verification accompanies this change.

## Default party switches

With campaign bots disabled, use the [Android switch fields and replacement
rules documented for wild encounters](node-wild.md). After ready, send
SWITCH with the outgoing owned_morty_id and the incoming ID in move_id.
The server checks both against the live party and the locked deck before
changing the active fighter. A voluntary switch takes one counterattack.
A knockout with a living teammate keeps the bot reserved and returns
FORCE_SWITCH. The next ready allows a replacement without a counterattack.
The active fighter receives the existing victory XP. Deck order is unchanged.

The bot tests cover concurrent switches, stale decks, foreign targets,
knockouts on attacks and switches, and the recipient of victory XP.
The Android capture covers the replacement wild encounter. Applying that
sequence to default trainers is a compatibility decision pending UI testing.

The legacy schema in pocket_mortys.sql allows NULL in Morty XP and
combat stats. A winning reserve with NULL XP reproduced a minimum BIGINT
write in MariaDB. The victory calculation now applies the existing
defaults per missing field, including zero starting XP, 11 attack,
10 defence and 10 speed. The test checks the saved increment against
the private award. No historical rows are backfilled.

## Default bot items

With campaign bots disabled, a living actor can use the [battle item
contract](node-items.md) after ready. The target must belong to the
current party. A restorative item updates its target before the bot
counters the active member. The private result reports the treated
snapshot, the remaining stack and the counterattack in that order of
play. A revived reserve counts toward forced replacement immediately.
Capture chips, no-effect treatments and empty stacks leave the ready
turn open without a debit. A cure clears its corresponding temporary ailment before retaliation.

The [Android bag handler](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/bot-state-native.md#capture-and-items)
distinguishes capture from damage items. Following the campaign bot
replacement policy, a Meeseeks Box uses the active actor ID, defeats
one opposing member and allows the next member to enter without a
counterattack. Only the last knockout awards victory XP. The item result
reports no additional loot. Attack victories also report no extra loot.
Original server payouts remain unknown.

Run `node --test test/legacy-bots.test.js` from the server directory.
The tests inspect MariaDB and private events for duplicate healing,
half revival, AP refill, invalid targets and multi-member knockouts.
Injected failures during counterattack and trainer XP writes verify
rollback and retry. Android playback remains unverified.

## Default bot victory results

The [Android completion analysis](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/battle-completion-contract.md#win-with-empty-xp-and-rewards)
shows that IsRewardStateRequired at 0x1586248 skips empty reward lists.
Default attacks previously announced a Circuit Board with quantity ten
without writing any inventory change. The private WIN now carries
`rewards: []` and retains the separate earned XP fields. Legacy level
snapshots use the saved variant. Both streak fields reflect the existing
trainer streak because this handler does not change it.

### Learning attacks after a legacy victory

Default room bots now offer the active Morty's newly unlocked attacks in
the private WIN result when the legacy XP award increases its level.
The same rule applies on a migrated server when both growth records are
absent. The source is the [multiplayer learnset](node-growth.md#evidence-and-choices).
Node filters the levels crossed in this victory, sorts moves by level and
omits equipped attacks even when their AP is zero. A species missing from
the catalog yields no suggestions. Winning does not edit attack slots.

The legacy XP calculation and stored final stats stay unchanged. Each
crossed level now contributes a threshold snapshot using the existing
additive stats. The last entry retains the final XP including carry-over.
This extends the existing one-level response convention. The exact
original multiplayer snapshot sequence remains unverified.

Run `node --test test/legacy-bots.test.js`. At 200 XP the level-five
starter wins 45 XP, unlocks Cry and keeps Outburst at one AP. A separate
fixture uses a level-100 opponent and Meeseeks Box to reach 1,114 XP.
Its thresholds are 216, 343, 512, 729 and 1,000. The starter already has
Flail equipped, so only Cry and Belch appear in attacks_to_learn.

With campaign growth enabled and campaign bots disabled, default bot
attacks now save counter damage and AP in the same transaction as the
award. When both growth receipts are absent the existing legacy XP rules
apply without creating campaign enrollment. The server rechecks the
encounter, room bot and turn deadline immediately before commit.
Switches, items, attacks and retreats share the default battle handler.
With rotating challenges enabled, an item advances UseItemNumber once
on commit. Reviving a reserve before a counterattack knocks out the lead
makes the reserve available immediately. That knockout is not a completed
fight. On victory an enrolled trainer can earn trainer XP with an older
reserve. A reserve without verified growth data keeps its own XP unchanged.
An eligible Meeseeks victory commits the box, both XP awards and challenge
progress together. Failed receipt writes leave the ready turn retryable.

Run `node --test test/legacy-bots.test.js test/growth.test.js` to check
inventory and Shiny level snapshots, retry after a failed legacy award,
and expiry after a staged campaign award. These are server-side checks.
Android rendering of this default trainer result remains unverified.

## Older trainers with verified catches

When growth is enabled and campaign bots are off, the default trainer
battle can combine two progression histories. The server selects the
existing XP rule independently for each recipient. This is a replacement
compatibility decision for existing saves.

| Trainer enrollment | Fighter growth record | Trainer award | Fighter award |
|---|---|---|---|
| Present | Present | Campaign | Campaign |
| Present | Absent | Campaign | Unchanged |
| Absent | Present | Legacy | Campaign |
| Absent | Absent | Legacy | Legacy |

A trainer receipt belonging to a different player rejects victory before
commit. A missing receipt does not enroll the account. Either XP formula
can advance a Morty level challenge when the fighter actually levels up.
Trainer level objectives require enrollment. Both room bot resolvers
credit PvP objectives on a consistent account even without enrollment.

Run `node --test test/wild.test.js test/growth.test.js`. The older trainer
scenario captures a level-5 Shiny Scruffy, edits the deck and wins against
a level-5 MortyDefault. A failed award insert rolls back the attack and
both XP writes. On retry the trainer receives 68 legacy XP and Scruffy
receives 53 XP and 45 HP EVs, retaining its IVs and variant. The HTTP
profile after reload matches the private result. A repeated attack earns
no further award. These tests use a disposable database and simulated
stream callbacks. Android playback remains unverified.

### Completion credit on a mixed party

With growth and rotating challenges enabled and campaign bots off, an
older or enrolled trainer earns BattleCompletePvP on a final loss even
if the last fighter predates growth records. This applies the same trainer
eligibility check as a win. A living reserve means the battle continues.
A retreat grants no completion. This is the replacement challenge rule.

Run `node --test test/growth.test.js`. The loss fixture starts at 49 of
50 completions and forces the challenge write to fail. HP, AP and progress
roll back together. A retry consumes one AP, records the knockout and
sends one private completion alert. A stale retry grants nothing. The
reserve fixture checks a forced switch followed by retreat.

## Campaign room bots on older accounts

With both campaign switches enabled, an older trainer can fight the same
generated room roster as an enrolled trainer. The server records the
trainer's enrollment status privately at admission. It rejects a receipt
owned by a different player and rolls back a winning turn if enrollment
changes during combat. Retreat remains available. See [Moving Mortys](node-moving-mortys.md) and [raids](node-raids.md) for
event admission on older accounts.

This compatibility rule retains the Node trainer formula for an older
account, using the displayed bot level. Campaign combat grants fighter
XP and EVs only to a verified Morty. An unverified fighter retains its
stats and XP while spending AP and taking damage normally. Item and
eligible Morty level objectives advance. Trainer level objectives still
require enrollment. Under the approved bot challenge rule, a completed
campaign room battle advances BattleCompletePvP on a win or loss and
BattleWinPvP on a win, including for an older trainer with an unverified
fighter. Retreat, timeout and an intermediate knockout earn neither.
An enrollment change during an older trainer's losing turn rolls back
that turn. The same retry can settle after the original state is restored.

The campaign cases in `test/growth.test.js` use two level-5 opponents
and two boxes. The first knockout changes opponents without paying XP.
The final knockout advances an older trainer from 80 to 148 XP with
bounds 100 and 225. A verified level-5 fighter gains 53 XP. The tests
inject a failed award insert, retry, reload and check the private result,
challenge counters, single award row and one Speed Mega Seed from the
weekly claim at 50 wins. A duplicate claim fails. These are replacement-server
checks. Android playback remains outstanding.

See [rejecting unusable reserves](node-wild.md#rejecting-unusable-reserves) for switch validation and forced replacement tests.

## Victory confirmation after a lost database reply

With campaign growth enabled and the older bot or wild resolver selected,
a finishing move can commit in MariaDB even if the connection drops before
Node receives confirmation. Node discards the original connection and locks
the XP award row for the battle on a new connection. A matching owned row,
Morty XP and applicable trainer XP confirm the transaction. Only then can
the private result and any challenge completion alert be sent. A confirmed
rollback leaves the same turn available for retry. The unique insertion
must succeed before this recovery path can run.

The existing bot_xp_awards and wild_xp_awards tables suffice. A migrated
server records a bot victory even when both participants in the XP award
use legacy formulas. The original schema has no award table. If the
commit reply is lost on that schema or the confirmation connection fails
on a migrated server, Node closes the battle,
releases the opponent and returns HTTP 500 without announcing a win.
Reload the profile and challenge board to see what persisted. This rule
prevents replaying an uncertain finishing move. It leaves the separate
campaign encounter ledger and ordinary reward calculations unchanged.

From the Node server directory with Docker running, run

```sh
node --test --test-name-pattern=victory.confirmation test/growth.test.js test/legacy-bots.test.js
```

The tests interrupt commits before and after persistence. They check attack
AP, Meeseeks Boxes, trainer and Morty XP, private SSE delivery, fresh login
and a weekly PvP challenge at 49 wins. Two simultaneous claims after win 50
award one Speed Mega Seed. The wild cases verify a single 35 XP award and
one AP debit. These are replacement-server recovery tests.

### Older trainer transport check

From pocket_mortys_nodejs with [Android bootstrap](node-android-bootstrap.md) configured, run

```sh
node tools/android-server.js --check --older-bot --emulator "$adb" emulator-5616
node --test --test-name-pattern="older bot victory|legacy Morty level credit" test/growth.test.js
```

The check uses a fresh migrated database with default room bots. It removes
the synthetic trainer and starter growth records, stages a weekly goal at
49 wins and a daily goal at 19 Morty levels, places the trainer beside a generated bot and supplies one
Meeseeks Box per opponent. The starter begins at 215 XP. It verifies the private completion alert,
one completion and one win, stale move rejection, one Speed Mega Seed
and 750 coins after attempting each claim twice. It checks the cleared
reward indicator and trainer XP against the receipt after login. It also checks the Cry prompt at level
six, selects Cry in slot three and verifies two AP on Cry and twelve
on Outburst after login.
This checks HTTP and SSE from the emulator shell. Unity playback remains
open. The database tests interrupt the commit reply both before and after
persistence and race two claims. Neither path enrolls the older save.

### Counting level gains on older fighters

When neither participant in the XP calculation has a growth record, the
default bot handler awards legacy XP. Previously, the level-up challenge
ignored that fighter even though the saved level and private attack prompts
advanced. Node now credits the difference between the final level and the
starting level. The carry-over snapshot repeats the last level and adds no
extra credit. This applies the existing challenge rule to older saves
without changing their stats or enrollment.

The regression starts a level-5 fighter at 125 or 200 XP. A 45 XP award
adds zero or one level respectively. A 914 XP award from 200 reaches
level 10 and adds five. Tests check partial progress, completion, Cry,
Flail and Belch prompts, one payout and rollback on a failed progress
write. The trigger intentionally raises ER_SIGNAL_EXCEPTION in that case.

### Changes to trainer enrollment during combat

With campaign growth active, both room bot handlers remember whether
the trainer had a growth record at entry. A victory cannot switch the
XP formula when that record disappears or appears before the finishing
turn. A final loss checks the same enrollment before crediting completion.
The flag stays on the server. These checks preserve the separate rules
for trainer XP and the active Morty's growth history.

Run `node --test --test-name-pattern="default bot preserves trainer|changed trainer receipt rolls" test/growth.test.js`.
The fixtures change trainer enrollment between admission and the final
move. HTTP 409 leaves the turn pending without damage, XP, challenge
progress or a private result. Restoring the original enrollment allows
a retry within the turn window. The default bot awards 68 legacy or
53 campaign trainer XP in the level-five victory fixture.

## Roaming trainers in Android 2.41.0

The room placement is a starting point. On ARM64, MPBotNode.LateUpdate
(0x161879c) advances MPBotData.IncrementPath and starts a local
MPNode.StartForceMove coroutine. UpdateRandomStopCountdown (0x1618850)
can stop movement and UpdateReverseCountdown (0x1618968) calls
MPBotData.ReversePath. The inspected loop has no direct position upload.
HandleInteractionRequest (0x1618ab4) opens the challenge box.
SendInviteBot (0x178b760) identifies the bot by ID without sending
the sprite's current coordinates. This does not rule out other telemetry.

Reproduce from the PHP research checkout in default WSL with REA 6.8.0
and the extracted build 602 ARM64 library (SHA-256
`ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`).

```sh
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json > .research/rea-bot-patrol.json
bash tools/research/ghidra-targeted.sh "$PWD/.research/bot-patrol.json" '.*(MPBotNode|CreateBotNode|NetRoomBotAddedHandler|SendInviteBot).*'
```

Node compares the last room position of the player against the stored
placement with a 60-tile radius in /session/battle-bot. A visible bot
near the player could be farther than that from its spawn. To diagnose
a rejection, compare the room ID, placement, player coordinates and
proximity log for the same invitation. No radius change or client
position override was made.

## Android trainer win in Froopyland

Continue the [Froopyland fixture](node-dimensions.md#froopyland-in-unity-2410-602)
on the isolated Android 2.41.0 build 602 emulator with campaign bots enabled.
The earlier Mortyland win supplied level 15 and 10,506 trainer XP.
The starter was level 100 with 234/234 HP. These are replacement server
observations. Generated teams and patrol timing vary.

1. Walk along the long north staircase. When the yellow Bot label stops
   beside the trainer, face the sprite and press A. At player position
   (37,40) the level-2 Rick Aqua stood immediately to the right. Its
   recorded spawn was (24,57). Tap Battle in the challenge panel.
2. Wait for the command buttons and pick Attack then Outburst. Unity
   showed Mullet Morty dazed and automatically presented V Neck Morty.
   Both were level 2 with 14 HP. Repeat Attack and Outburst.
3. Return to the world and open Your Mortys. The starter showed 236/236
   immediately, with no login required. Room details reported WORLD for
   the bot. The trainer returned to WORLD with 1,000 coins and five coupons.

Unity sent one successful POST to /session/battle-bot followed by two
pairs of /session/battle/ready and /session/battle/move, all HTTP 200.
The host only read room state. MariaDB recorded WIN on turn two, both
opponents at zero HP, one new bot_xp_awards row, four trainer XP
(10,510 total), zero Morty XP and 9/12 AP on Outburst. This interaction
was within the spawn radius. It does not establish behavior beyond it.

Run `node --test --test-name-pattern="Froopyland bot" test/growth.test.js`
from pocket_mortys_nodejs. The regression uses the recorded coordinates
and team with deterministic combat rolls. It seeds the earlier Spooky
Morty effort values (48 HP, 47 attack, 48 defence, 62 speed). Only the
final opponent contributes to the win. V Neck raises HP effort to 94,
so the contribution rises from one to two at level 100. The two extra
HP appear in the private reward and player details even at the XP cap.
A repeated move must fail without a second receipt.

Local PNG evidence, SHA-256. Raw captures stay outside Git.

| Screen | Digest |
| --- | --- |
| Challenge | `bc15e7d26e63161db7cac0def002e08dbdef65f0da7dea5657b517fc1382db15` |
| Outburst | `51e6f406aaa54dfe8dac3ec33e5fd25e956d28e4ab99ee6686184bc159bdecf8` |
| Automatic switch | `8757654134b3dd0181850e1458484ad463472992dfa5fc0b6173d877220ccca9` |
| Zero XP | `a5090b7373f8bfe62df532aa985c4e6b5e08647744158f48a697a0840331f893` |
| Updated HP | `478ee3be75494109e34f35cab8e6dbafdcc474b4dd6781de268a0bef37968569` |

## Android campaign defeat and forced switch

On Android 2.41.0 (602), use a disposable Mortyland account with campaign bots enabled. Put level-5 No Dinos and Bacterium in the active deck at one HP each. Move in the room, then use the same test session to POST /session/room-details and POST /session/battle-bot with a nearby bot_id. The host requested entry and Android handled the private battle stream and all turns.

Use Cry, switch to Bacterium when prompted, then use Blink. In the original fixture a level-3 Survivor knocked out No Dinos. Bacterium entered with its one HP intact and used Blink before the last knockout. The three-turn loss returned to Surgeon Rick without a separate /session/heal request. Despite the recovery dialogue, Your Mortys and MariaDB still showed 0/25 and 0/20 HP. Cry and Blink had 17/18 and 11/12 AP.

For campaign PvB only, apply the existing Healing Center policy to the active deck inside the terminal loss transaction. Full equipped AP is a replacement rule. The final turn still reports the knockout. A forced switch alone grants no recovery. Run `node --test --test-name-pattern="campaign bot loss|forced bot" test/growth.test.js` to verify rollback on a failed heal, one completion on retry, no victory XP and rejection of a duplicate move.

The repeat against a level-1 Survivor left Bacterium at 1/20 after switching. Following Blink and defeat, Android fetched player details and showed 25/25 and 20/20 without relaunching. MariaDB showed 18/18 and 12/12 AP and unchanged trainer XP of 14581.

Local screenshot SHA-256 digests follow. Raw captures stay outside Git.

| Screen | Digest |
| --- | --- |
| Forced switch | `0784cfa6f35175c6492a697faf163f60b622d47071ed401a74779e602227ce81` |
| Recovery dialogue | `8c849fffc2cd47e9eb73d88147870ff4559f2878cc2fc63a80776dd531b33154` |
| Before fix | `0f694fc8528870705f9d746bc7de0f26c7d8151f963c687024e46971fdd265f0` |
| Reserve on replay | `f789223f08f247245ad5142b454f7c8f8207faebf576af210f2dac3692a643a5` |
| After fix | `0b74fd4d05cab7f200450c95fac364507de75e868d58009461f2215749427fa1` |

Default room bots and older fighters on growth-enabled servers share the [original schema recovery](node-wild.md#recovery-on-the-original-schema) transaction. A failed challenge write also rolls back the heal. A successful retry completes the trainer objective once without awarding victory XP.

### Android 2.41.0 (602) interrupted trainer selection

Use campaign bots in isolated Mortyland. Pick a bot from /session/room-details
and use the test session to POST /session/battle-bot. The host requested entry.
Unity rendered the battle and sent ready. At the first move menu, force-stop
the package with `adb shell am force-stop com.turner.pocketmorties` while
the timer is running. Within two seconds MariaDB showed ABANDONED at turn
zero. The offline user row still said OCCUPIED. Cold launch, choose
Multiplayer and walk south from the portal. The account returned to WORLD.
The same bot ID accepted another battle against level-1 Fawn Morty.
Run ended the new encounter at turn one and left the abandoned row intact.

Run `node --test --test-name-pattern="campaign bot disconnect" test/growth.test.js`.
The automated variant closes the private SSE connection and opens a new
one in the same session. It checks release, no challenge credit or XP
receipt, a fresh battle ID, rejection of a stale move and a single private
RUN result on the new stream.

In a third encounter, stay connected and let the first action timer expire.
The server recorded ABANDONED at turn zero. Android displayed ?Bot has left
the game!? even though the player timed out. Dismissing the message returned
the player to WORLD. The message is misleading. No alternative timeout
outcome has been verified. All three runs preserved 14,581 trainer XP,
34,000 coins, 144 coupons, 236 HP, 5 and 12 AP and three prior bot XP receipts.

| Check | Local PNG SHA-256 |
| --- | --- |
| Before force-stop | `53744c982cfd51dfd69891cdd9131019380b8dd6f15c7aaa2dc079d56c0b5cca` |
| Cold login and movement | `41fceb88e310321e40f31e934de2de7340aa1a9838956082c98d8cf48906672f` |
| Same trainer | `6691cb7dfa7b2712ed2566bcb736e1d87c95903dbfb7ad358e7d330a848d54c3` |
| Retreat | `41de3d30b3459fc2d709f2dd72bf03d7a9e77aa08d52e7459e63e84a668280c7` |
| Timeout | `ecccaab3afc1f9e6be04389c935564898d51a22788b1d5864cb176c254d62e58` |
| After dismissal | `3bb1e2d02b305a328bd51790d3d01deee32ce8bc919507994445eb85a678bfa4` |
