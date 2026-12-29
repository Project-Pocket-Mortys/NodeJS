# Friend trades on the isolated Node server

Run from pocket_mortys_nodejs with the prerequisites in [Android bootstrap](node-android-bootstrap.md).

```sh
node --test test/trading.test.js
node tools/android-server.js --check --trading
node tools/android-server.js --check --trading --events --shop-preview
```

The launcher uses PM_NODE_TRADING=exchange-v1 together with PM_NODE_GROWTH=campaign-v1. Existing tables and the growth migration suffice. Outside this profile the original trading handlers remain in place. The friend response fix applies in both modes. Only the recipient can consume a pending invitation. Approval updates the row and decline deletes it.

## Friend removal and refresh

Android 2.41.0 sends `session_id` and the other player's `player_id` to `POST /session/friend/remove`. The same operation cancels a sent invitation or removes an accepted friend. The client refreshes `/session/friend/list` on success. Each poll reads one database snapshot, so a concurrent approval first appears on either this refresh or the next. The response retains three arrays and a five-second poll interval. There is no new friendship SSE event.

The [native contract](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/friend-lifecycle-contract.md) traces Remove at RVA `0x1790880`, its error-only callback at `0x1793644` and the list consumer at `0x178f88c`. Reproduce with `bash tools/research/ghidra-friend-lifecycle.sh` from the prepared PHP research checkout in default WSL. REA 6.8.0 and Ghidra verified 102 bounded methods. The [PHP response](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/session/friend/remove/index.php) supplies the success object with success, message and removed_friend_id.

Node locks both participants in the same order used for friend approval. Missing pairs return HTTP 404 with PLAYER_ID_INVALID. Duplicate rows fail without deletion. Under exchange-v1, an open offer between the two players returns HTTP 409 with FAILED. This local safeguard keeps the bidder's reserved Morty visible until the offer is withdrawn or resolved. Other listings and completed trade history stay intact. Legacy battle invite tokens are outside this operation.

Run `node --test test/challenges.test.js test/trading.test.js` to check both directions, cancellation, concurrent deletes, rollback, trade visibility and re-adding after challenge completion. Each daily assignment can still pay only once. The combined rehearsal removes the friend after settlement and checks both lists and both trade histories. Android UI verification on Node is pending.

## POST workflow

1. Login sets an HttpOnly session_id cookie scoped to /trading/. Send session_id in the JSON body for get-trades, request-morty and offer-morty. For decisions and cancellations send the cookie or the current session as a Bearer token. Conflicting credentials fail.
2. /trading/config retains Node's displayed three coupons, three open requests and 1,440 minutes. The isolated profile accepts only free requests pending a pricing decision. Creation starts the cooldown even when cancelled. No coupon debit is enabled.
3. /trading/request-morty takes player_id, owned_morty_id, requested_morty_id, request_variant and is_free_trade alongside the session. /trading/offer-morty takes player_id, offered_morty_id and trade_request_id. A specific request matches species and variant. The any request accepts any variant.
4. /trading/get-trades shows personal requests and optionally confirmed friends' listings. Only the requester sees all incoming offers. Bidders see their own offers. Participant history returns the same last 20 entries under completed_trades and competed_trades.
5. /trading/offer-response binds trade_request_id, trade_offer_id and boolean request_accepted to the requester. Success returns [null,null]. Rejection leaves the request open. /trading/cancel-trade takes trade_id and /trading/cancel-trade-offer takes trade_offer_id.
6. After commit a new free listing sends `trade:request-submit` once to each connected accepted friend. This uses the board's friendship query in either direction. Pending contacts and the requester receive nothing. The requester receives trade:offer-submit for submissions and withdrawals. Bidders receive trade:offer-accepted or trade:offer-rejected for decisions, including rejection of outstanding alternatives on closure. These private events carry {}. Refresh the board on reconnect because there is no durable event replay.

## New listing refresh

Android 2.41.0 [trade subscriptions](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/trade-refresh-event-contract.md) bind the request handler at `0x17921cc`. It reloads the recipient's trade data and owned details (mask `0x78`). The empty payload and friend audience are Node policy. The board checks visibility again on read. Original recipients and cancellation notifications remain unknown.

Run `node --test test/trading.test.js` for competing submissions, visibility, rollback and retry. The Android server check with `--trading` waits for the friend's SSE refresh before reading the board and making an offer. This exercises transport independently of the Unity UI.

## Evidence and limits

Android 2.41.0 [request creation](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/native-trade-creation-contract.md), [offers](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/native-trade-offer-contract.md) and [decisions](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/native-trade-decisions.md) inform the payloads. The [PHP settlement](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/trade-response-implementation.md) and [refresh events](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/trade-refresh-implementation.md) are replacement references. Cookie transport in the Android app, UI refresh, paid listings and original server policy remain unverified.

Node locks participant accounts in sorted order and rechecks both spares at settlement. Active party members, locked instances, conflicting reservations and in-battle accounts cannot trade. The profile projects listing locks on reload. Exchange retains physical IDs, stats, attacks, damage and available growth records. It removes outgoing references from inactive decks, updates both collections and writes one completion in the same transaction. Original capture history remains intact. These integrity and visibility rules are local policy.

The HTTP suite checks duplicate decisions, competing bidders, unauthorized requests, deck edits, post-transfer wild XP and forced late rollback. The launcher uses two synthetic accounts, actual capture settlement with controlled rolls and live private streams. The optional emulator check exercises shell HTTP and UDP. The host drives gameplay requests. Android UI and two-device acceptance remain open.

### Evolution after exchange

Run `node --test --test-name-pattern="a traded Scruffy" test/trading.test.js`. The fixture starts with a level-8 Shiny Scruffy missing one HP and one Slam AP. Its owner unequips Slam, then exchanges Scruffy for a Rabbit. The recipient catches three Normal donors through HTTP using controlled chip rolls. Evolution replaces the public ID in the active deck and preserves the damage deficit and sparse slots. Unkempt inherits Flail one level before its own learnset permits moving it.

After removing Flail, the recipient uses a Meeseeks Box against a level-8 Mortox. The win adds 411 XP, reaches level 9 and offers Flail. Reequipping the original moves restores the saved Slam balance. Both trade histories retain the exchange, and the physical row retains its IVs and gains Mortox EVs. The test stages the initial spares, listing, spawns and inventory. It checks HTTP, database records and private event callbacks.

### Crowded boards

Both lists retain their 50-row limits. Under exchange-v1 the request list prioritizes the viewer's own listings, then eligible friend listings where the viewer has a pending offer. The offer list prioritizes the viewer's outgoing bids. Each group keeps newest-first order with the database row ID breaking ties. This local ordering keeps cancellation IDs available when unrelated activity would otherwise displace an open reservation. Disabling friend listings still hides their offers. If personal activity alone exceeds a page, older rows can surface as newer trades resolve. There is no pagination.

Run `node --test --test-name-pattern="crowded boards" test/trading.test.js`. A real offer under the isolated HTTP handler competes with synthetic listing and bid rows from 50 friends. The test checks each participant's view, withdrawal, cancellation and removal of the projected collection locks. The extra rows exercise visibility and do not represent playable teams.

### Older attack data on the trade board

The [Android GetTradeData callback at 0x1794d80](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/native-trade-offer-contract.md) iterates nonnull arrays and associates attacks with each displayed Morty. Empty arrays satisfy the loops. Android rendering of a specific damaged listing remains unverified.

Under exchange-v1, a Morty without a growth record uses the [legacy position rule](node-attack-ap.md#missing-attack-positions-in-older-saves) and Android AP maxima for trade display. An exhausted attack stays at zero. Neither listing nor exchange rewrites the saved move JSON. Fighters with growth records still require explicit, valid slots and maxima.

Node checks both outgoing loadouts before accepting an exchange. It also checks the selected fighter before starting a free request cooldown and both fighters before reserving an offer. A collision or unusable loadout returns HTTP 409. If a previously reserved fighter has invalid moves, get-trades retains the request, offer and Morty IDs but omits that fighter's attacks. Other fighters remain visible. Either owner can still cancel their own reservation. This recovery behavior is a local policy.

Run `node --test --test-name-pattern=trade.slots test/trading.test.js`. The cases compare both boards, saved data after transfer, cooldown rollback, private notifications and cancellation after damage. The paired Android shell check with `--trading` also lists and cancels a disposable legacy fighter. Both trainers see Outburst at position zero with 0 of 12 AP. The check verifies that release is blocked until cancellation and the original JSON stays intact.

## Trade acceptance after a lost database reply

An accepted exchange already inserts a row in completed_trades. If the
COMMIT acknowledgement is lost, the server discards that connection
and locks the inserted row by its numeric primary key on a fresh one.
It compares the random completion ID, both trainers and Mortys, the
request ID, offer ID and free trade flag. An exact match permits the
usual HTTP 200 response and private refresh notifications. The server
never repeats the transfer to recover a response.

Without a matching row or when verification is unavailable, the endpoint
returns HTTP 500 and sends no acceptance notification. Reload both
collections and the trade board before deciding whether to retry. An
already consumed offer still returns 404. Cancellations and rejections
do not write a completed exchange and have no such confirmation.

Run `node --test --test-name-pattern="trade acceptance after" test/trading.test.js`.
The disposable MariaDB tests cover a lost reply after a real commit,
disconnect before commit, unavailable confirmation and a changed offer ID.
They compare both physical rows and growth records and replay the old offer.

## Incoming and outgoing deck references

A trade sends the received Morty to storage. If either player's saved
deck already names the incoming ID, acceptance could silently place that
Morty on the team. A second spelling of an outgoing ID could also survive
deck cleanup. The server now checks all retained slots on both accounts
using the owned ID column's database comparison. Exact outgoing references
in inactive decks are still removed during transfer.

A conflict returns HTTP 409 FAILED. The offer stays open and no acceptance
notification is sent. Repair the affected deck through the deck editor,
then retry the same offer. The server does not change either inventory or
growth record on rejection. This is a Node consistency rule.

Run `node --test --test-name-pattern="trade deck integrity" test/trading.test.js`
from the server directory. Six cases cover both accounts, stale active
and inactive slots, and outgoing case variants. Each retries after an
HTTP deck repair, checks one private acceptance event and one completion
record, and compares the transferred growth inputs with their originals.

## Battle eligibility for listed Mortys

An older deck can already contain a fighter reserved for trade. An account
with no deck can also select its first owned Morty through the default
battle fallback. Node checks the entire party against stored trade locks,
open requests and offers before starting a battle. Ordinary favorites
remain eligible. This extends the existing deck editor policy to battle
entry. It is a Node save compatibility rule.

The default wild, room bot and friend paths use the same party reader.
Campaign battles and new Moving Mortys pass purchases check the party
inside the account transaction before payment. Rejection leaves the deck,
listing, inventory and balance intact. The player can withdraw the listing
or offer, or select a different team. The server never removes a stored
lock automatically.

Run `node --test --test-name-pattern="battle party refuses|listed fallback" test/trading.test.js test/legacy-capture.test.js`.
Nine HTTP cases cover campaign wild, default bot and Fight Pit entry
with a listing, an offer or a stored lock. Each retries after clearing the
reservation. A baseline capture case withdraws the listing for the
fallback lead and verifies that the catch uses one chip, enters storage
and leaves the missing deck unchanged.
