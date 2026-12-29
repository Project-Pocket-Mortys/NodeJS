# Isolated Node challenge boards

Use the campaign profile and migrations 001 through 008 in order on an isolated database. Set both PM_NODE_GROWTH=campaign-v1 and PM_NODE_CHALLENGES=rotate-v1 before startup. With either switch absent the original Node challenge handlers remain in place. The new table starts empty and never imports the old shared challenges. Expired assignments remain for inspection.

## Policy and evidence

The [PHP comparison and Android evidence](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/challenge-boards.md) link to the native list and grant consumers. The targets, payouts, bot credit and UTC schedule are approved replacement rules. Node draws up to five daily and four weekly objectives using the pinned 13 daily and 10 weekly definitions. Each cadence selects distinct supported tags by hashing the player, cadence, UTC expiry and template identifier. Daily boards expire at midnight UTC and weekly boards at Monday midnight UTC. The first eligible action or list creates the board under the account lock.

* A shop item purchase credits one purchase and the actual coins or coupons debited. Storage expansion is excluded.
* Wild starts, wins and successful captures count separately. A spent chip also counts as an item use, including a failed capture. Party and battle item uses, successful crafts and completed evolutions count on commit.
* Morty levels count by levels gained. Enrolled trainers receive bot completion credit on a win or loss with a verified actor and win credit on victory. Retreat gives no credit. The weekly trainer objective requires enrollment and level 95 or below when drawn.
* The daily ChallengeFriend objective pays two Great Serums on a separate claim after one approved friendship. See the [PHP policy and Android claim evidence](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/challenge-claims.md). Existing boards stay fixed until rotation.
* [Arena assignments](node-fight-pit.md) require a playable event at draw time. See [trainer battles](node-bots.md) for opt-in combat and victory awards.

## Friendship credit

POST /session/friend/request and /session/friend/response lock both accounts in player ID order in all profiles. Concurrent opposite invitations create one pending request. Only its recipient can approve or decline. Duplicate or ambiguous pairs fail without changing the relationship.

With rotating challenges enabled, approval checks both boards at one database timestamp. Only assigned FriendAdd objectives advance. Both writes commit with the relationship before any private notification. A failure on the second account leaves the pending request and both counters intact. Sending, declining and replaying earn nothing. The real HTTP and SSE regression checks both owners, a silent third connection, a blocked full-stack claim and recovery after reconnect.

## HTTP and events

POST /session/challenge/list with session_id returns an array of challenge_id, tag, tag_id (null), is_daily, progress, target, reward_type, reward_id, reward_amount, end_time (ISO UTC) and cooldown_expires (null until claimed, then expiry in Unix seconds). Progress stops at target. The owner receives one private challenge:complete with [] after a transaction completes one or more objectives in a room. POST /session/player-details exposes challenge_reward for pending claims even after reconnect.

POST /session/challenge/claim-reward also takes challenge_id. It returns challenge_reward, challenge and reward with type, amount, amount_received, absolute quantity and item_id for items. Missing inputs return 400, invalid sessions 401, unknown or foreign IDs 404 and expired, incomplete, duplicate or blocked claims 409. The account lock and conditional claim update protect the grant. A stack exceeding ten rolls back the claim so the owner can retry before expiry.

## Reproduce

From pocket_mortys_nodejs with dependencies installed and Docker running, use the sibling PHP checkout for regeneration only.

```powershell
node tools/export-challenges.js ../../pocket-mortys-php-server
git diff --exit-code -- lib/challenge-boards.json
node --test test/shop.test.js test/evolution.test.js test/growth.test.js test/wild.test.js test/effects.test.js test/items.test.js test/crafting.test.js test/challenges.test.js
```

The isolated fixtures exercise concurrent list and claim requests, expiry, shop rollback, stack retry, private notification across real SSE reconnects, chip and capture credit, bot rollback and wild progression. The [crafting fixture](node-crafting.md) verifies progress on a successful recipe. A party heal can complete both daily and weekly item objectives in one action, with one alert. A no-effect heal earns nothing. Partial absorption earns no evolution credit. The species change earns one. Forced progress failures restore the consumed stock, HP, donors, deck references and growth records in the corresponding tests.

The [paired bot check](node-bots.md#weekly-win-and-claim) covers the weekly win, reconnect and reward reload through emulator transports. Still verify the board, claim UI, reward display and expiry in Unity on Android 2.41.0.
