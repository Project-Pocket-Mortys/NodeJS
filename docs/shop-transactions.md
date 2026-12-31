# Node shop transactions

[Baseline comparison](node-comparison.md) and [restoration goal](restoration-goal.md).

POST /session/buy-item takes session_id and item_id. The server sets quantity
and price. Success returns absolute coins and coupons and a result containing
type ITEM, item_id, final quantity, amount_received 1 and amount 1. No SSE
event is required. There is no request nonce. Repeated eligible requests
purchase one unit each. A stack holds up to ten.

The seven existing Node offers retain their prices. Great Serum requires
level 4. Pure Plutonic Rock costs 800 coins starting at level 7.
Sensational Serum costs 1,000 coins from level 10 only with the verified Android preview below. The original bundle remains ineligible.
The client cannot override balances, price or target player.

Invalid bodies use 400 BAD_REQUEST. Invalid sessions use 401 NOT_AUTHENTICATED.
Conflicts use 409 with ITEM_NOT_AVAILABLE, PLAYER_LEVEL, ITEM_LIMIT, NO_COIN,
NO_COUPON or FAILED for ambiguous or malformed stock and balances. SQL
errors use 500 SERVER_ERROR. Storage retains its original text error shape
and charges five coupons for up to 100 additional slots, capped at 750.

A pooled connection holds the account row lock through both writes. The
pickup transaction also reacquires that lock and checks the original room
before granting resources. Existing pickup position and SSE logic remain
in place. The baseline shop requires no save conversion. The default crafting and shop tests
also race for the last space in a Serum stack.

## Purchases that finish while an earlier reply is pending

The [Android item callback at 0x17a9698](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/shop-transactions.md)
sets absolute balances and merges the item result. The [deck slot callback](node-deck-slots.md)
also sets an absolute capacity. A second request can commit while the first
waits for its acknowledgement, receipt verification or challenge delivery.

After a confirmed purchase, Node reads the relevant totals in one statement
for the same account and session. Item replies keep amount and amount_received
at one even if the last unit has already been consumed and quantity is zero.
Morty and deck capacity replies retain their existing fields. Receipts and
challenge credit still use the original transaction's debits. A failed refresh,
ambiguous stock or changed session leaves the original successful reply intact.
A later network delay can still reorder replies. Check player details before
retrying a purchase whose response was lost.

Run `node --test test/deck-slots.test.js test/shop.test.js` from the server
directory. The tests delay the first response until another purchase of
the same product and a Shiny Potion purchase finish. Each case runs with
normal commit and with a lost acknowledgement recovered through migration
018. The tests compare balances, stock, both capacities and the three
receipts. Other cases cover consuming the last Serum, a rotated session
and a failed refresh. The refresh requires no new migration.

## Great Serum purchases during raid settlement

Run `node --test --test-name-pattern=spaces test/raid.test.js` from
`pocket_mortys_nodejs`. The isolated trainer starts at level 4 with 500
coins, three coupons and eight Great Serums. The fixture sets the boss to
one remaining HP and wins through the battle routes. The first transaction
pauses before commit while a profile read checks the previous balances and
the second HTTP request submits its account lock.

| First transaction | Other request | Final wallet after recovery |
| --- | --- | --- |
| Buy one Great Serum | Claim returns NOT_ENOUGH_SPACE. Heal once and retry the pending claim. | 2,000 coins and 39 coupons |
| Claim rank one | Purchase returns ITEM_LIMIT without charging. | 2,500 coins and 39 coupons |

The Great Serum grant follows the reward Morty in the raid ladder. A rejected
claim therefore tests rollback of the collection, growth and Mortydex writes
as well as the earlier currency and item awards. Both orders finish with ten
Great Serums, one MortyNoDinos and one payout receipt. Only a successful
purchase creates a shop receipt. This checks Node transaction behavior
using MariaDB and HTTP. Android display timing remains unverified.

## Recovering a lost purchase confirmation

Apply `migrations/018-shop-receipts.sql` to a disposable copy of the
Node schema for receipt recovery. The migration creates one InnoDB table
and leaves existing saves intact. It also works without the campaign
tables. The server detects the table in the active database. Without
it, the baseline routes keep their original transaction behavior and an
unconfirmed COMMIT still returns an error.

For an item, deck slot or Morty storage purchase the server creates a
fresh UUID. The receipt records the account key, product, coin and coupon
costs and timestamp. The receipt, debit, grant and challenge progress
commit together. A receipt insert failure rolls them all back. Receipts
are retained until account deletion. No session secret is stored.

If COMMIT throws, the worker discards that connection and checks the
specific receipt under a lock on a new connection. Only a match for that
account and product allows the staged response and challenge alert.
A missing receipt or a second database outage returns the existing HTTP
500 error shape. Reload player details before deciding whether to buy
again. A confirmed transaction can still lose its HTTP response. Android
supplies no purchase ID to deduplicate a later HTTP request.

Run `node --test test/shop.test.js test/challenges.test.js` in the server
directory. The baseline tests run without the migration and then apply it twice to an existing save. The campaign fixture
applies it twice and tests interrupted purchases before and after COMMIT,
two simultaneous identical requests, failed receipt writes, failed
challenge writes and a lost confirmation followed by an unavailable
receipt lookup. Tests use synthetic coins and coupons. Android retry
behavior remains unverified.

## Consistent profile reloads

POST /session/player-details reads the account, collection, deck membership,
inventory, avatars, Mortydex, trade reservations, raid permits and pending
challenge flag on one connection in an InnoDB read-only REPEATABLE READ
transaction. A concurrent purchase or claim can finish while the profile
is loading. The response uses the committed rows visible at the first
account read. A later request can see the newer state. Event clocks and
challenge expiry still use the database time when checked.

The successful response shape is unchanged. Missing, expired, case-mismatched
or ambiguous sessions and duplicate player identities return 401
NOT_AUTHENTICATED. A failed query returns 500 SERVER_ERROR without SQL
details. The server rolls back the transaction before releasing the
connection. No migration is required.

Run `node --test test/shop.test.js test/challenges.test.js` from
pocket_mortys_nodejs. The concurrency test executes a purchase after the
account lookup and before inventory reads, then repeats that timing with
a reward claim. Before the fix, the first profile showed 1,000 coins
alongside the new Serum and the pending reward. The expected progression
is 1,000 coins with no Serum, then 750 with one Serum and a pending reward,
then 950 with the same Serum after the 200-coin claim. The fixture also
checks rollback and connection release after a failed stock query.

The paired --shop-preview check requests a profile alongside each of the
nine enabled purchases. The wallet and inventory must both match the
state before the transaction or both match its receipt. The final reload
must show the complete inventory and zero remaining coins and coupons.

## Isolated tests

Use Node 24 and Docker. From pocket_mortys_nodejs run

~~~sh
npm ci --ignore-scripts --no-audit --no-fund
node --test test/shop.test.js
~~~

The suite boots the real game entry point on loopback with the public IP
lookup, timers, UDP and dotenv disabled. It loads only the CREATE and ALTER
statements from pocket_mortys.sql into a disposable MariaDB 10.11 container.
It never connects to an existing game database. The deliberate failed insert
produces ER_SIGNAL_EXCEPTION. The cleanup removes the container.

On 2026-12-28 the original isolated handlers allowed 14 successful purchases
against a ten-unit cap and two successful charges against five coupons.
A failed insert left 750 of 1,000 coins and no item. All ten tests passed
after the repair on Node 24.20.0. Android UI and competing inventory writers outside pickups and purchases still need verification.

## Android display preview

Use a separate test installation. From pocket_mortys_nodejs run

~~~powershell
node tools/android-server.js --check --shop-preview
node tools/android-server.js --check --shop-preview --events --emulator ../../pocket-mortys-php-server/.research/emulator/sdk/platform-tools/adb.exe emulator-5616
node tools/android-server.js --shop-preview
~~~

The final command leaves the local preview running. See [Android bootstrap](node-android-bootstrap.md) for connection details. The launcher leaves the game's current port mappings alone. A temporary insert trigger in the disposable database starts trainers at level 10 with 4,500 XP, 1,000 coins and five coupons. The starter stays level 5. These values are test inputs. No migration, permanent account, checked-in bundle or production shop setting changes.

The trigger seeds only inserts that request an auto-generated user ID. Preserve
positive user IDs when restoring a synthetic dump. Otherwise the launcher treats
those rows as registrations. Run `node --test test/shop-preview.test.js` to check
both paths. Replaying the users insert from the [Fawn rehearsal](node-wild.md#restored-fawn-as-the-active-fighter-android-2410-build-602)
in a fresh MariaDB 10.11 fixture preserved level 17, 14,582 XP, bounds 13,600
and 15,300, 32,106 coins and 124 coupons. This change takes effect when the
launcher creates a new database. It cannot recover previously overwritten fields.

The launcher generates manifest 1016 and mpdata 1054 in memory. The Node baseline 87c73334 blob is identical to the input of the [reviewed PHP builder](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/tools/research/build_shop_catalog.py). The source and output SHA-256 digests are enforced in tools/shop-preview.js. A UnityPy comparison found 15 TextAssets. Only ItemInfo changed. Its uncompressed UTF-8 payload begins at byte 1228848 and spans 29995 bytes. The replacement preserves byte length and changes the level-10 ItemSensationalSerum cost from 0 to 1000. The output matches the PHP 1052 preview byte for byte. A separate version avoids collisions with earlier Node and PHP tests. Use a separate installation or a fresh cache for the older 1015/1053 baseline.

The launcher derives the ninth offer from the same SHA-256 checked bytes it serves. The peer trainer receives the exact cost of all nine items. The driver checks HTTP receipts against ItemInfo and reloads the wallet and inventory. A request carries no manifest version, so keep the preview server isolated from clients using other assets. A launch without the preview retains ITEM_NOT_AVAILABLE for Sensational Serum.

### Android shop limit and Big Spender

Use the verified preview above on emulator-5620, Android 2.41.0 build 602.
Start with Big Spender at 0/3, 33,356 coins, 127 coupons, eight Great
Serums and zero Sensational Serums. In Salesman Rick's Items menu the
prices were 500 and 1,000 coins respectively. Only synthetic coins were
spent. The balances below were checked in the isolated database.

| Action | Coins | Great Serum | Sensational Serum | Big Spender |
| --- | ---: | ---: | ---: | --- |
| Buy Great Serum | 32,856 | 9 | 0 | 1/3 |
| Buy again | 32,356 | 10 | 0 | 2/3 |
| Tap Buy at capacity | 32,356 | 10 | 0 | 2/3 |
| Host POST at capacity | 32,356 | 10 | 0 | 2/3 |
| Buy Sensational Serum | 31,356 | 10 | 1 | 3/3 |
| Claim 200 Flurbos | 31,556 | 10 | 1 | Claimed |

Unity displayed the bag limit locally. The launcher saw two buy-item
requests before the separate host request, which returned 409 ITEM_LIMIT.
The valid third purchase put one badge on Challenges. The green daily row
offered 200 coins. Claiming cleared the badge and the profile flag.

Run `node --test test/serum-preview.js` from pocket_mortys_nodejs with
the pinned Git blob available. The HTTP regression races two requests
at nine Great Serums. It checks one debit, one stock increment and one
objective increment, then verifies the preview purchase emits one private
completion alert. A duplicate reward claim returns 409.

After force-stop and login, Your Items displayed 127 Club Rick Credits,
10/10 Great Serum and 1/10 Sensational Serum. The host profile read
returned 31,556 coins, 127 coupons and challenge_reward false.

| Local PNG | SHA-256 |
| --- | --- |
| shop-board-prices | `a9f291bd3f50b35935286827bc296d82ff19db7c2ca064a4c171480c831a0b83` |
| shop-board-ten | `034846769d9cd0925ad80778d92c765190514b3ffd7ffe84e8895a9a02c9ebf4` |
| shop-board-cap | `73705143ddd6fc165e972ac81240076aaeb92f578b0433aed88a6f51fd836b77` |
| shop-board-complete | `dc57dfb75c16a542bdef0d8860f4e07d9da2cf04ac713beec1c6c45a5e2a7790` |
| shop-board-badge | `5e84bcf9205effb60bf14dec477de389b625ef826dd3552496572d4e3745013e` |
| shop-board-ready | `b431682a96c2940971da670cbf3dae5d7fa53f49d91b7b70d9ced6c74bd71d89` |
| board-shop-reward | `7e312f2152efb362f57dde0f14c4be2c29013dd799283e7a76f922086a604fc7` |
| shop-board-clear | `977a73155b3023f34b278c9dfbb32cd06c6e7f7ed49866db76aa7f280d0d4a57` |
| shop-board-credits | `8cef3ef88a83e473eac6229362ad1fad323886cfdff5b270ab0358e259558bf9` |
| shop-board-stock | `f3c3de39a13f9c334fec813d6d4e6ff6d6ae0d2cb6638f5c760cd439a5f4bfec` |

### Android 2.41.0 Unity transaction on December 30, 2026

On emulator-5620, build 602 fetched the preview manifest and entered
multiplayer. In the MortyPad, open Salesman Rick's, choose Items, scroll
past Great Serum and select Sensational Serum. At trainer level 10 Unity
displayed 1,000 coins and enabled Buy. The updated launcher reused the
synthetic trainer after a local fixture restart. One tap on Buy sent
`POST /session/buy-item` and returned HTTP 200. Unity confirmed the
purchase. MariaDB showed one unit, zero coins and five coupons. After
force-stopping the app, launching again and entering multiplayer, Your
Items displayed Sensational Serum 1/10, 200 HP and five Club Rick Credits.
The database totals still matched. No real purchase or external checkout
was involved. Level 9 rejection was tested over HTTP only.

Local screenshot SHA-256 values in order of selection, confirmation and
inventory after login (raw captures excluded from Git)

* `4e357c3b30924adc5281b28a8fc0b08a566840adc2b90338c7335837c774ca0c`
* `1489bc7faaf68feb7d71d511e8ad8ec29502da8dc805c9bad0b09f57f5f58814`
* `c570b13812c1424b3d8d36b2e0a26be47b9aea523ac8633b4b5c6b1efa2ad818`

Run `node --test test/serum-preview.js` from pocket_mortys_nodejs with Docker running and Git blob `87c73334aaeef61ea20e107c52fb2398f07ec5c4` available locally. The test uses the launcher's offer builder and rejects the original unmodified bundle.

The fixture checks rejection at level 9, at 999 coins and with ten items. A deliberate SQL trigger failure logs ER_SIGNAL_EXCEPTION and must leave inventory, money and pending challenge progress unchanged. Two concurrent requests at level 10 with exactly 1,000 coins must produce one Serum, zero coins and five unchanged coupons. The two purchase and spending objectives complete with one private alert. The test restores the regular catalog and checks that a full-health use preserves the item and a damaged starter can use it once.

The [Android trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/shop-transactions.md) identifies the level and price consumers. The price is a replacement policy for the verified preview.

## Room pickups

POST /session/collect-pickup accepts session_id and pickup_id. Only the collecting account receives its absolute wallet or stack quantities in contents. Each row includes type, amount, amount_received and quantity. Item rows include item_id. A full ten-unit stack still reports zero received while other rewards commit. The local safeguard rejects ambiguous, invalid or already oversized stock with 409 FAILED, rolls back the whole crate and keeps it available. This does not change pending-claim rules for event and challenge rewards.

In a single Node worker the pickup reservation covers connection acquisition through commit and removal. A failed acquisition releases the reservation for retry. The room receives room:pickup-removed with pickup_id followed by room:pickup-added with the replacement's pickup_id, placement and contents. A duplicate after removal returns 409 PICKUP_ALREADY_COLLECTED. The fixture races two trainers for one crate and races pickup collection against buying the last open stack slot. Cross-worker synchronization and restoration of in-memory room state are outside this check.

Android 2.41.0 ARM64 evidence uses REA 6.8.0 and Ghidra on the [same binary as the room encounter checks](node-wild.md#generated-room-encounters-and-android-spawn-events). NetworkRoomAPI.PickupAddedHandler at RVA 0x17b1cf0 passes the decoded payload directly to AddPickupFromDict. PickupRemovedHandler at 0x17b1d78 reads RoomPickupRemovedResponse.pickup_id at offset 0x10. The RequestPickupCollect callback at 0x17b3f94 uses RoomPickupCollectResponse.contents at 0x18 to construct MPRewardData. BotAddedHandler and BotStateChangedHandler at 0x17b16e0 and 0x17b18e0 pass the decoded dictionary to UpdateBotFromDict at 0x17ae448, which reads bot_id directly.

The Android launcher check moves a host UDP peer to a generated pickup, collects it and compares the receipt with the next profile read. The other stream observes the replacement, which must match a fresh join. It also checks BATTLE and WORLD state notifications for each generated bot. The bot UI remains outside this pickup check.

### Delayed collection replies

After notifying the room, the server reads current balances and stack quantities for the same player and session. Only the last total for each resource changes. The earned amounts and order stay intact. If the session changes or the read fails, the committed receipt remains the response. A later write can still race network delivery.

Run `node --test --test-name-pattern="delayed pickup" test/shop.test.js` from the server directory. An injected purchase spends 250 coins on Serum after a crate grants 125 coins and two Serum. The reply now reports 875 coins and Serum totals [1, 3] instead of 1125 and [1, 2]. Tests cover the baseline schema, lost commit acknowledgement with migration 024, changed session and read failure.

Separately, Android 2.41.0 on the isolated emulator collected a Bacteria Cell at Mortyland (42, 64) from (43, 64). Pressing A again opened the replacement crate. MariaDB recorded 32,000 ? 32,106 coins, 124 coupons unchanged, one new Paralysis Cure and unchanged stacks of ten Halzingers and ten Morty Manipulator Chips. Unity displayed the full chip warning. A Battery appeared in room details at (2, 79). Replaying the crate ID over HTTP returned 409 PICKUP_ALREADY_COLLECTED with two receipts total and no further changes. This run used generated loot without an injected delay.

Local PNG SHA-256 fingerprints for the isolated run

- Bacteria Cell reward `c182cd2b7e2d9c0a248e6355beaf822562305e128c2d90fe0468cf5ac4be0aa6`
- Replacement crate `24db8919c1ae633e77de154a974c2766b88a7eef039c5922f2548fcd9260d6ab`
- Full stack warning `bb228905bec64dcdc61181b9d62392943a215112435c1efea1e235bdf16f91e7`

## Shop and Moving Mortys wallet checks

Run `node --test test/moving-calendar.test.js test/moving.test.js`.
The enabled hunt tests race a 250-coin Serum against an easy pass with
1,000 coins available, then a five-coupon Shiny Potion against a hardcore
pass with five coupons available. Exactly one request succeeds in each
race. The tests compare the receipt to the saved wallet, item stack,
pass count and profile reload. Another test replays an easy purchase
after both shop purchases and checks the original shard and current
balances. The [default calendar](node-moving-mortys.md) rejects purchases
while playable hunts are disabled. These checks use synthetic accounts.

## Pickup recovery after a lost acknowledgement

Optional migration 024 adds an InnoDB receipt keyed by room and pickup ID. It can be applied independently on the baseline Node schema. The existing in-memory reservation remains active during the transaction. Each attempt inserts a private UUID and owner under the same transaction as all crate grants. A grant failure rolls back the receipt as well. A capped stack with zero received remains a valid grant.

When the commit acknowledgement is lost, Node discards the connection and checks the UUID, owner and room pickup on a fresh connection. A confirmed grant returns the original contents and sends the usual removal and replacement frames. If verification fails, the request returns HTTP 500 without broadcasting. Reload player details to check the wallet and stacks. On a subsequent collection attempt, a stored receipt retires the stale pickup, broadcasts its replacement and returns HTTP 409 PICKUP_ALREADY_COLLECTED without exposing the earlier rewards. A rolled-back attempt leaves the pickup available.

No client request or response fields change. Without migration 024 the baseline has only the single-worker reservation and cannot distinguish a committed grant from a failed commit after connection loss. Migration 024 prevents duplicate payment for the same room and pickup ID. It does not synchronize different workers' spawn lists or restore rooms after restart. There is no automatic pruning. Deleting an account clears the receipt owner while preserving the room and pickup key against stale retries.

Run `node --test test/shop.test.js test/capture-journey.js` in pocket_mortys_nodejs. The fault tests use two accounts, real MariaDB commits and synthetic connection errors. The journey matches every collected pickup ID against the saved receipts after reconnect, capture, evolution and a subsequent wild victory.
