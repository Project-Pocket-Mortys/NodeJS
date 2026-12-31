# Isolated Node challenge boards

Use the campaign profile and migrations 001 through 008 in order on an isolated database. Set both PM_NODE_GROWTH=campaign-v1 and PM_NODE_CHALLENGES=rotate-v1 before startup. With either switch absent an authenticated list returns an empty array and claims return 404 FAILED, the same result as a missing personal assignment. This is a local fallback policy. The baseline challenges table has no trainer identity or individual claim history. Its rows cannot establish eligibility for a payout. The new table starts empty and never imports the old shared challenges. Expired assignments remain for inspection.

## Policy and evidence

The [PHP comparison and Android evidence](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/challenge-boards.md) link to the native list and grant consumers. The targets, payouts, bot credit and UTC schedule are approved replacement rules. Node draws up to five daily and four weekly objectives using the pinned 13 daily and 10 weekly definitions. Each cadence selects distinct supported tags by hashing the player, cadence, UTC expiry and template identifier. Daily boards expire at midnight UTC and weekly boards at Monday midnight UTC. The first eligible action or list creates the board under the account lock.

* A shop item purchase credits one purchase and the actual coins or coupons debited. A Morty storage expansion credits only the five coupons spent toward SpendPremium. This follows the [peer storage hook](https://github.com/molnarnoah/Pocket-Mortys-RE-Online/blob/f7b2a96aaaa134555790ff053660d2599c624de4/src/routes/pm.ts#L3038) as a replacement rule. The slot grant, debit and progress share one transaction. Insufficient funds and capped upgrades earn no credit.
* Wild starts, wins and successful captures count separately. A spent chip also counts as an item use, including a failed capture. Party and battle item uses, successful crafts and completed evolutions count on commit.
* Morty levels count by levels gained. Both room bot resolvers count toward trainer PvP objectives on all admitted accounts. A win or loss earns completion credit and only a victory earns win credit. Older accounts can draw those objectives when the trainer record is absent. A conflicting record disqualifies the account. Existing boards stay intact until expiry. See the [older trainer check](node-bots.md#older-trainer-transport-check). The last fighter can have or lack a growth record. Retreat gives no credit. The weekly trainer level objective requires enrollment and level 95 or below when drawn.
* The daily ChallengeFriend objective pays two Great Serums on a separate claim after one approved friendship. See the [PHP policy and Android claim evidence](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/challenge-claims.md). Existing boards stay fixed until rotation.
* [Arena assignments](node-fight-pit.md) require a playable event at draw time and are available to older accounts without a trainer XP record. See [trainer battles](node-bots.md) for opt-in combat and victory awards.

## Last eligible trainer week

Run `node --test --test-name-pattern="automatic weekly trainer" test/growth.test.js` with the campaign prerequisites. The fixture selects a registration UUID that would draw PlayerLevelUp in two consecutive weeks at level 95. At level 96 the same draw excludes it. The account starts at level 95 with 446,500 trainer XP and eight Meeseeks Boxes. The test uses a synthetic level-100 MortyMortox bot for repeatable high XP. The server generates the assignments and handles every fight, retry and payout over HTTP.

The first six victories earn 7,714 trainer XP each. The fifth reaches 485,070 XP, 30 short of level 99. The seventh awards the remaining 2,216 XP to reach level 100 at 495,000. The weekly progress reaches five and the owner receives one completion alert on that turn. An eighth victory consumes the final box and records zero trainer XP without another alert. Two simultaneous claims pay 1,000 coins once. Advancing one database session to Monday UTC produces four weekly assignments without the level objective. This verifies the replacement rules and server frames. Unity rendering at the cap remains open.

## Fight Pit eligibility at board creation

A trainer can draw BattleCompleteArena and BattleWinArena only when at least one Fight Pit is visible, open for new battles, out of maintenance and unsettled. The settlement snapshot closes entry even if the schedule is later moved back into the active window. This matches the admission guard in `lib/arena.js` and the [PHP challenge draw](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/lib/challenge_boards.php). Previously a calendar edit could leave both objectives eligible without a playable opponent.

The regression in `test/arena.test.js` draws boards for three enrolled trainers. The first keeps the board drawn before settlement. The second receives five daily and four weekly goals with no arena objectives after the settled event is rescheduled. The third can draw both objectives once a separate playable event opens. Changing the schedule leaves existing assignments and progress intact.

## Friendship credit

POST /session/friend/request and /session/friend/response lock both accounts in player ID order in all profiles. Concurrent opposite invitations create one pending request. Only its recipient can approve or decline. Duplicate or ambiguous pairs fail without changing the relationship.

With rotating challenges enabled, approval checks both boards at one database timestamp. Only assigned FriendAdd objectives advance. Both writes commit with the relationship before any private notification. A failure on the second account leaves the pending request and both counters intact. Sending, declining and replaying earn nothing. The real HTTP and SSE regression checks both owners, a silent third connection, a blocked full-stack claim and recovery after reconnect.

### Finding a friend and using the last slot

The [Android 2.41.0 friend lifecycle trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/friend-lifecycle-contract.md) covers the request constructors, nullable search response and error enums. Reproduce from the PHP checkout in default WSL with `bash tools/research/ghidra-friend-lifecycle.sh`. REA 6.8.0 identified the ARM64 artifact. The targeted Ghidra run found 94 functions and the bounded disassembly verified 102 methods. At RVA `0x1791f30` the client compares the displayed friend count to the supplied limit. The search callback calls the typed parser at `0x1793284` and branches on a null result at `0x179329c`.

* POST `/session/friend/search` takes session_id and a string query. A unique result returns player_id, username, player_avatar_id and level. Node uses HTTP 200 with JSON null for no match or an ambiguous identity. A blank or malformed query returns QUERY_INVALID. Search and list both check for a single account and an exact session.
* Node retains the existing advertised limit of 100. This is a replacement policy. Accepted friends in either direction and outgoing requests use slots. Incoming requests do not. A full sender gets FRIEND_LIMIT_SELF and a full target gets FRIEND_LIMIT_OTHER. Acceptance rechecks the recipient under both account locks. At capacity the request stays pending and neither challenge advances. Declining and removing remain available. A sender with 100 occupied slots can have an outgoing request accepted because it already occupies one slot.
* Request and response errors use nested error.code. A non-Boolean approval returns APPROVE_INVALID. Successful approval still returns the JSON number 1. Only a committed new friendship can emit private challenge completion notifications.

Run `node --test test/challenges.test.js test/trading.test.js`. Two last-slot tests race outgoing requests and incoming approvals. They check the 100th friendship, refused credit and retry after removal. The Android network check with `--check --events --shop-preview --trading` searches for an absent name and a real peer, sends a request using the returned ID, checks duplicate rejection and proceeds through approval and trade. The launcher pins ChallengeFriend on the disposable recipient's daily board. Progress stays at zero until acceptance. The recipient then receives challenge:complete, the sender cannot claim that assignment, and one claim adds two Great Serums. The check verifies the saved stack and cooldown after a refused repeat. Use `--check --trading` for this scenario alone without the event and shop fixtures. Unity presentation of the search and capacity messages remains unverified.

## HTTP and events

POST /session/challenge/list with session_id returns an array of challenge_id, tag, tag_id (null), is_daily, progress, target, reward_type, reward_id, reward_amount, end_time (ISO date and UTC time without a zone suffix) and cooldown_expires (null until claimed, then expiry in Unix seconds). Progress stops at target. The owner receives one private challenge:complete with [] after a transaction completes one or more objectives in a room. POST /session/player-details exposes challenge_reward for pending claims even after reconnect.

POST /session/challenge/claim-reward also takes challenge_id. It returns challenge_reward, challenge and reward with type, amount, amount_received, absolute quantity and item_id for items. Missing inputs return 400, invalid sessions 401, unknown or foreign IDs 404 and expired, incomplete, duplicate or blocked claims 409. The account lock and conditional claim update protect the grant. A stack exceeding ten rolls back the claim so the owner can retry before expiry.

### Delayed list responses

The [Android challenge screen](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/challenge-list-native.md)
can redraw its cached list without requesting the board again when an
alert arrives. A delayed list response could therefore leave a claimed
reward or an expired board on screen.

After assigning challenges, Node reads the live rows and the database
clock in one query. This includes purchases and claims committed while
the first request waited for acknowledgement. A replaced session gets
HTTP 401. If midnight left a board missing, Node locks the account again
and draws only the missing assignments. A weekday keeps the weekly IDs.
Monday replaces both boards. If the board is still incomplete after one
retry, Node returns HTTP 409. Neither list read emits a completion alert.
Later network delays can still reorder responses.

Run `node --test --test-name-pattern="challenge list" test/challenges.test.js`
from the server directory for both UTC boundaries, overlapping purchase
and claim requests, and a case-only session change.

### Completion alerts across claims and UTC reset

The [Android handler at 0x17a6670](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/challenge-list-native.md)
sets the reward indicator on receipt of `challenge:complete`. It does not
inspect the payload for a challenge ID. A late alert after a successful
claim could turn the indicator back on.

Node records the assignment IDs completed by this action. After commit,
one database query checks the owners, completion, claim status and UTC
expiry of those IDs. Each owner with at least one remaining reward gets
one private alert. An unrelated unclaimed reward cannot trigger the alert.
A friendship can therefore notify only the player who has yet to claim.

A purchase completing both daily and weekly objectives still sends one
alert on a weekday reset while the weekly reward remains available. At
Monday midnight UTC both expire. Progress stays on the original board.
When recovery confirms a lost commit acknowledgement, the check uses
the pool. If the read fails, the server suppresses the alert and returns
the committed action's normal response. Claims and resets can still happen
after this check. Purchase replies describe their own transaction. Reload
the profile to reconcile later changes to balances and pending rewards.

Run `node --test test/challenges.test.js` from the server directory. The
reset tests move a disposable MariaDB session to midnight during progress
or commit. The `claimed before challenge alert` tests complete an HTTP
claim between the first transaction's commit and acknowledgement. They
verify both friendship participants, daily and weekly overlap, unrelated
pending rewards, single payment, private alerts and reloaded balances.

### Claims across UTC reset

The isolated server checks the assignment deadline when reserving the claim and again after the payout writes and pending-reward lookup. A request that reaches the second check at or after expiry returns HTTP 409 with FAILED. The transaction restores the original completed assignment with no claim timestamp and reverses the entire grant. The expired ID remains ineligible. The next list draws a fresh board. This applies the chosen UTC rule through the final check before commit. A commit already sent to MariaDB cannot be withdrawn.

Run `node --test --test-name-pattern="crossing UTC reset" test/challenges.test.js` to exercise daily Craft and PurchaseItemNumber and weekly SpendGrind. The tests advance one disposable MariaDB connection from one second before expiry to the exact reset after staging the item, coin or coupon write. They retry the expired ID, reload assignments and inspect the saved balances, stock and claim record. The host clock stays unchanged.

## Reproduce

From pocket_mortys_nodejs with dependencies installed and Docker running, use the sibling PHP checkout for regeneration only.

```powershell
node tools/export-challenges.js ../../pocket-mortys-php-server
git diff --exit-code -- lib/challenge-boards.json
node --test test/shop.test.js test/evolution.test.js test/growth.test.js test/wild.test.js test/effects.test.js test/items.test.js test/crafting.test.js test/challenges.test.js
```

The isolated fixtures exercise concurrent list and claim requests, expiry, shop rollback, stack retry, private notification across real SSE reconnects, chip and capture credit, bot rollback and wild progression. The [crafting fixture](node-crafting.md) verifies progress on a successful recipe. A party heal can complete both daily and weekly item objectives in one action, with one alert. A no-effect heal earns nothing. Partial absorption earns no evolution credit. The species change earns one. Forced progress failures restore the consumed stock, HP, donors, deck references and growth records in the corresponding tests.

The [paired bot check](node-bots.md#weekly-win-and-claim) covers the weekly win, reconnect and reward reload through emulator transports. The [Android item claim](#android-challenge-countdown-and-one-item-claim) covers the board, reward display and reconnect. Live rollover at expiry remains unverified in Unity.

## Funding Moving Mortys with a weekly challenge

Run `node --test test/challenge-journey.js` from pocket_mortys_nodejs with Docker running. Use a window that leaves at least two minutes before midnight UTC so both boards stay current. The opt-in test registers two accounts on a disposable MariaDB server. It supplies two rooms, a Moving Mortys schedule and in-memory movement coordinates. For the second registration it supplies a test UUID selected with the production draw function so both boards assign WildMorty. The server generates the nine assignments, tracks progress, rolls combat and grants rewards. The fixture never writes player balances, items, assignments or progress.

1. Verify an empty wallet cannot buy the easy pass. Start 75 wild encounters and retreat from each. An accepted start counts toward WildMorty regardless of the turn outcome. Duplicate starts at four and 74 must leave progress unchanged.
2. Check private completion alerts at five and 75. The neighbor must receive the public battle and release updates for each encounter without any private turn or challenge events.
3. Sign in again. Both rewards must be pending. Reject the neighbor's claims. Grant the owner one Serum and keep the pending indicator until the 1,000 coins are claimed. Repeated claims must fail.
4. Race two easy pass requests. Expect a single shard and a zero balance. The level-1 trainer stays in world 1. Advance only the disposable event schedule by one ten-minute cycle at a time, verifying the private post-teleport event and shard identity until the encounter returns to world 1. Use the starter's Outburst against the level-8 encounter, healing and retrying if needed. Check one storage reward and reject another entry.
5. Sign in a third time and check the saved Morty, wallet, Serum, both challenge cooldowns and the claimed pass. Verify two claim receipts and one 1,000-coin pass in MariaDB.

The run tests the isolated assignment and payout rules over HTTP and SSE. Android challenge notifications, menu refresh and quest navigation remain device checks.

## Disabled board verification

Run `node --test test/disabled-challenges.test.js test/challenges.test.js` from pocket_mortys_nodejs. The baseline fixture supplies a completed, unexpired shared challenge and two trainers without campaign migrations. It checks the default profile and each switch alone, including expired sessions, repeated claims through body and header session IDs, unchanged balances and shared rows, and silent SSE connections. The rotating fixture checks account-specific claims and rollback. Android rendering of the disabled board remains unverified.

## Challenge claim recovery

The optional [payout receipt migration](node-integration.md#ranked-payout-recovery)
also covers /session/challenge/claim-reward. The receipt kind is daily or
weekly and event_id holds the assignment UUID. The transaction updates
claimed_at, records the attempt, pays the reward and checks the deadline.
A full stack or an expired assignment rolls everything back.

After a lost database acknowledgement, Node checks the exact receipt
under a fresh lock. A confirmed claim returns the original challenge,
reward and challenge_reward flag. If verification is unavailable, reload
the profile and board before retrying. The assignment's claimed_at field
still prevents duplicate rewards even without migration 021. No claim
attempt emits a second challenge:complete notification.

Run `node --test --test-name-pattern=challenge.claim.recovery test/challenges.test.js`
with Docker running for daily item and weekly coupon claims. The tests
cover a failed commit, a lost acknowledgement and an unavailable second
connection. They compare the resulting balance, assignment state and
receipt owner and check that a second claim fails.

## Trainer XP and playable assignments

An enrolled trainer must have a matching growth record and a valid XP
interval to finish a room bot or Fight Pit victory. The new-board check,
both room bot admission paths, Fight Pit entry and victory now share the
same XP validation. The interval starts at `50 * level * (level - 1)` and
ends immediately before the next threshold. Level 100 permits exactly
495,000 XP. A missing enrollment record retains legacy behavior.

For inconsistent enrolled saves the server omits trainer level, trainer
PvP and Fight Pit objectives from new boards. It preserves assignments
already drawn, leaves the save intact and rejects trainer combat before
spending energy or coupons. A conflict introduced after admission still
blocks the victory transaction. The server does not infer corrected XP.
Wild encounters, hunts and raids do not award trainer XP and do not use
the new interval check.

Run `node --test test/arena.test.js test/growth.test.js` from the server
directory. The fixtures cover both currencies, mismatched ownership,
a stale upper bound, XP at the next threshold, restoration of valid XP,
unchanged boards and a fresh draw. In the disposable Android checks,
`--check --events` temporarily sets the trainer's upper bound to current
XP and verifies unchanged energy and coupons before restoring the value.

## Android challenge countdown and one item claim

On the Android 2.41.0 (602) emulator in America/New_York, the original
Node list showed 0s daily and 3d 22h weekly at 20:20 UTC on December 30.
MariaDB had 13,200 and 358,800 seconds remaining. The five-hour error
matched the EST offset. A completed daily Connoisseur entry remained
claimable. Selecting the green row and pressing Claim showed one
Plutonic Rock. The stack went from absent to one. A host retry of
the same challenge ID returned 409, leaving one item, the same claim
timestamp, 1,000 coins and five coupons.

In the Android ARM64 library, MPChallengeData.SetFromDict (0x1587320)
stores Convert.ToDateTime at offset 0x50. MPChallengeCell.RefreshDisplayValues
(0x16a12b4) passes that field to TagGamesUtils.GetPrettyStringTimeLeftUntilDateTime
(0x16bb060), which compares it directly with DateTime.UtcNow. With a Z
suffix the parser localizes the value before this comparison. For the
challenge end_time only, Node sends UTC clock fields without an offset,
for example `2026-12-31T00:00:00.000`. JavaScript consumers should append
`Z` before Date.parse. The cooldown remains Unix seconds (1798675200 in
this daily case). The database still closes daily claims at midnight
UTC and weekly claims at Monday midnight UTC.

Reproduce from the PHP research checkout in default WSL with REA 6.8.0
and ARM64 SHA-256 `ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`.

```sh
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json > .research/rea-challenge-clock.json
bash tools/research/ghidra-targeted.sh "$PWD/.research/challenge-clock.json" '.*(MPChallengeCell|MPChallengeData).*'
bash tools/research/ghidra-targeted.sh "$PWD/.research/challenge-format.json" '.*(TagGamesUtils.*(PrettyStringTimeLeftUntilDateTime|TimeLeft|PrettyStringTime)).*'
```

Run `node --test test/challenges.test.js` from pocket_mortys_nodejs.
The concurrent draw checks all nine deadlines against MariaDB. The
rollover tests interpret the returned fields as UTC on any host.

For the Android check open Challenges on the watch, scroll from weekly
to daily and compare the countdown with ends_at minus UNIX_TIMESTAMP().
After restoring the isolated save, including its level-15 room access,
the same emulator at 20:25 UTC showed 4d 3h weekly and 3h 34m daily.
Connoisseur was grey with an opens-in timer of 3h 35min. The two timer
displays round minutes differently. Retrying the claim again returned
409 with the same stack and timestamp. This checks the display and
duplicate prevention. A live midnight rollover was not exercised.

Local PNGs, SHA-256. Raw captures are excluded from Git.

| Screen | Digest |
| --- | --- |
| Weekly before | `40c09c0c9d960eaaf9525b28c91f38cc2d5d55cbec4d3c8ac0fcfefce781ac54` |
| Daily before | `c4716ea328d87022c5dfc1b25f442379d6a5e5dd68bdf02d308d0b1fea85085e` |
| Claim | `5820f087d9b20345ee396a4727f153c530de39c2b34d27d0651081ff73220a31` |
| Weekly after | `129a79706f79f0a58bb12cab27af3280545f4e75d3f7b9f250ac0417421075e3` |
| Daily after | `68bc4b07c5f9de7b2be464954f72f7a4dac32d01ef37e6e3b664810e3abc74e7` |

## Weekly Connoisseur on Android 2.41.0 (602)

Continue the [half restore scenario](node-items.md#android-half-restores-and-weekly-progress)
at 38/40. A fourth Plutonic Rock on Fawn restored the last missing AP
(7/8 to 8/8). One Serum on Unkempt restored 11/23 to 23/23. Weekly
progress advanced to 39 and then 40. The watch showed one notification.
Select Connoisseur under Weekly Challenges and tap Claim. Android showed
two Pure Plutonic Rocks after a successful claim-reward request. MariaDB
recorded one claim timestamp and a new stack of two, separate from the
five regular rocks. After force-stop and Multiplayer login, Your Items
still displayed 5/10 regular and 2/10 Pure. The claim timestamp was unchanged.
The HTTP regression races two claims, expects one 200 and one 409,
then reloads the stacks and weekly cooldown.

Local screenshot hashes (SHA-256)

- Ready `8a9f8c0ec040d4a1bac3edaca10c19ca2aa4cdab6947003604b7a43db26d2f79`
- Reward `eac17fae9f5d8d972d2c92f2b19fcc12b60161053712338eda6d47fc32cfbc3d`
- Cold inventory `7345eb8ba7c626e25391a94663fadd637bafd151b935c7512c5ce115fab9c831`

## Mixed daily and weekly claims in Android 2.41.0 (602)

On emulator-5620 open MortyPad and select Challenges. The restored trainer
had five daily and four weekly assignments. Select each green row, press
Claim, then Continue. Scroll back to the daily rows after each claim.
Unity displayed the amounts in the reward column. The other columns come
from host reads of /session/player-details between claims and MariaDB.

| Selection | Reward | Coins | Coupons | Serum | challenge_reward |
| --- | --- | ---: | ---: | ---: | --- |
| Before | | 32,106 | 124 | 1 | true |
| Weekly Loyal Club Rick Customer | 3 Credits | 32,106 | 127 | 1 | true |
| Daily Morty Catcher | 750 Flurbos | 32,856 | 127 | 1 | true |
| Daily Connoisseur | 1 Serum | 32,856 | 127 | 2 | true |
| Daily Advance your Mortys | 500 Flurbos | 33,356 | 127 | 2 | false |

All four claim requests returned 200. After cold login all four claim
timestamps were present, the final balances persisted and the red badge
was absent. Run `node --test --test-name-pattern="mixed Android challenge" test/challenges.test.js`
from pocket_mortys_nodejs. This separate HTTP test seeds the nine rows,
checks the grant amount and resulting quantity, retries every claim (409)
and checks all assignments and cooldowns after each retry.

### Why the red badge can exceed the number of payouts

The watch initially showed six with four claimable assignments. Android
counts unseen challenges too. On ARM64, MPPauseState.ChallengesRetrieved
(0x15d04ec) passes the list to MPPauseUI.UpdateChallengePips (0x15d0570).
It skips cooling rows, looks up MPChallengeData.id (0x10) in the local
seenChallenges dictionary (0xc8) and counts a row if unseen or claimable.
The local dictionary was not extracted. The two extra IDs are unknown.
Keep the profile flag Boolean and preserve assignment IDs across list reads.

Reproduce with REA 6.8.0 and Ghidra in default WSL at the PHP research
checkout. Set POCKET_WINDOWS_PYTHON to the installed executable's WSL path.

~~~bash
set -eu
out=.research/claim-pip-$(date -u +%Y%m%dT%H%M%SZ)
mkdir "$out"
echo "$out"
bash tools/research/rea.sh --version
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json > "$out/artifact.json"
methods='MPPauseState\$\$ChallengesRetrieved|MPPauseUI\$\$UpdateChallengePips|MPChallengeData\$\$(SetFromDict|get_IsComplete|get_isComplete)'
bash tools/research/ghidra-targeted.sh "$(realpath "$out")/ghidra.json" "$methods" > "$out/run.log" 2>&1
"$POCKET_WINDOWS_PYTHON" -X utf8 -B tools/research/trade-cancellation-bounded.py "$out" "$methods"
~~~

| Local PNG | SHA-256 |
| --- | --- |
| board-watch-before | `910411b8e35ea1f0c14da10f10da72bf0848bd7d7fdf4364d8e233856b691298` |
| board-weekly | `3deee057bdf6afcdb5e2e988b8fd5fe7c2b6336016c6fef36f4dce8a67e2b99a` |
| board-coupon | `bf6114d3f09f5d089f7905645f32edeedb425b712ea98ddb2f56951366205a98` |
| board-daily | `0a6b5e77324de9d58bc5ec47eb455727639a94e7b3afd9b462c2ece6e04cb3ee` |
| board-catch | `41d7de86be613d3669642c57a26a64fdccfe6d3664c3f4a0efe152f1e52eff28` |
| board-serum | `beffb76f628c467ab983a89448aeae17a6601331ad61fc7315c74710d82c1a06` |
| board-evolve-ready | `5157471d01b5a793b6f2eb1ac436405ae55b7e3b0ec015f54904fd4714a9ea66` |
| board-evolve | `047f2243d71e826b329ec0da7a09b37ef4e1dbc76611903c72aa2a035665c6c4` |
| board-watch-after | `b1b1f89cad5de8c86ab314aea61e40432abf1ebdb5f9550e90e08a916d5c1862` |
| board-reload | `da8cfa575319c81671cb12b1509f4d4cd83c7bd82a860f118c7ae11c6a241032` |
