# Verifying the combined Node restoration

The local hayward/node-integration branch includes the stacked feature commits through dimension quests. The upstream comparison is [Node main at 3c3709c](https://github.com/Project-Pocket-Mortys/NodeJS/tree/3c3709ccc1097bc4bf8d1301d201a07e59c11bb9). See the [baseline comparison](node-comparison.md) and [restoration goal](restoration-goal.md).

See [deck slot purchases](node-deck-slots.md) for the Android callback, shop contract and raid-funded expansion check.

See [Shiny Potion fixtures](node-shiny-potion.md) for the activation and wild encounter checks.

See [Storage Rick](node-storage-tutorial.md) for the isolated tutorial and the Android capacity display limitation.

## Reproduce the server checks

Use Node 24.20.0 and Docker with Linux containers. From the Node repository root run the following in a disposable checkout.

```powershell
Set-Location pocket_mortys_nodejs
npm.cmd ci
npm.cmd test
node --test test/integration.test.js
```

Run `node --test test/challenge-journey.js` to verify [two automatic challenge rewards and a Moving Mortys pass](node-challenges.md#funding-moving-mortys-with-a-weekly-challenge) with two accounts.

For a fresh account that funds captures with pickups, crafting and shop purchases, run `node --test test/capture-journey.js`. See [From pickups to a wild victory](node-evolution.md#from-pickups-to-a-wild-victory) for the evolution and persistence checks.

The standard suite checks [world selection above level 50](node-dimensions.md#world-selection-above-level-50) after a bot win and fresh login at levels 51 and 100.

For a separate multi-minute journey from a new account through all three dimension quests, run `node --test test/trainer-journey.js`. See [From registration to Froopyland](node-dimensions.md#from-registration-to-froopyland) for the setup and checks.

The fixture creates temporary MariaDB 10.11 containers with loopback ports and in-memory data directories. It imports schema definitions from the Node dump and applies migrations 001 through 028 twice in campaign fixtures. It replaces startup network calls, UDP sockets, background intervals and production listeners. Tests exercise the Express routes on loopback. Some cases deliberately trigger SQL exceptions to prove rollback. Use the test runner totals to distinguish those from failures.

The combined scenario uses a single registered account with synthetic starting XP and funds, four forced successful capture rolls, seeded challenge and event schedules, and fixture room changes. It checks three purchases, four captures, evolution, challenge payout, bot and event entry conflicts, energy, permits, a pass, quest completion and a final player-details reload. It retreats from the trainer and event encounters. The dedicated fixtures test combat, earnings and claims separately.

## Isolated configuration

| Switch | Value | Evidence and checks |
| --- | --- | --- |
| PM_NODE_GROWTH | campaign-v1 | [Progression](node-growth.md), [wild battles](node-wild.md), [items](node-items.md), [crafting](node-crafting.md) |
| PM_NODE_TRADING | exchange-v1 | [Friend trades](node-trading.md), requires campaign growth |
| PM_NODE_CHALLENGES | rotate-v1 | [Challenges](node-challenges.md) |
| PM_NODE_BOTS | campaign-v1 | [Bot combat](node-bots.md) |
| PM_NODE_ARENA | encounter-v1 | [Fight Pit](node-fight-pit.md) |
| PM_NODE_RAID | asteroid-v1 | [Killer Asteroid](node-raids.md) |
| PM_NODE_MOVING | hunt-v1 | [Moving Mortys](node-moving-mortys.md) |
| PM_NODE_DIMENSIONS | quests-v1 | [Dimension checkpoints](node-dimensions.md) |

These are server process settings. The fixtures set them automatically. The opt-in profiles require an isolated database and newly enrolled campaign saves. Migrations install no live event schedules. Keep production settings, old saves and live purchases outside the test environment.

## Remaining acceptance checks

Android 2.41.0 build 602 has entered Multiplayer on the isolated Node server. Representative Unity runs include the [1,000-coin Sensational Serum preview purchase and reload](shop-transactions.md#android-2410-unity-transaction-on-december-30-2026), [Day Care evolution](node-evolution.md), [wild level-up and cold login](node-growth.md#android-wild-level-up-and-cold-login), [bot combat](node-bots.md), [challenge claim](node-challenges.md), [Fight Pit](node-fight-pit.md), [raid](node-raids.md), [Moving Mortys](node-moving-mortys.md) and [dimension quests](node-dimensions.md). The preview price check applies to that manifest and fixture.

The [Android Scruffy journey](node-growth.md#android-scruffy-journey) verified capture, evolution, deck editing, wild XP, Fixer-Upper and cold login together. The host initiated battles and a disposable trigger fixed the first Scruffy capture roll.

The [Fawn rematch](node-wild.md#android-map-capture-after-a-loss) verified a loss, recovery, capture and cold login through Unity with ordinary rolls and on-map encounters.

The [Spoon to Fork run](node-growth.md#ordinary-spoon-captures-and-fork-progression) verified ordinary spawns and capture rolls, Android evolution, level-eight Poke and cold login. A host client caught three Spoons and handled six wins.

* Repeat the full family journey using only Android controls. Repeat the Froopyland quest with a partial scan restart and the alternate STAB choice.
* Repeat the paired room privacy and reconnect checks inside two Unity clients and verify battle animations and event timers. The [Android capture restart](node-wild.md#android-capture-after-a-committed-move-loses-its-reply) verified Play and storage after a committed capture lost its response. The [pre-commit run](node-wild.md#android-rollback-before-commit) reproduced BATTLE_TIMED_OUT about 180 seconds after ready and verified rollback and subsequent battle entry. A [cold launch after ES_CLOSED](node-wild.md#delayed-disconnect-after-play) stayed connected for 212 seconds after login. Android also recovered a [paid Moving Mortys pass after worker loss](node-moving-mortys.md#worker-exit-after-payment). The [Moving Mortys combat restart](node-moving-mortys.md#worker-loss-after-hunt-damage-and-victory) verified interrupted damage, teleport, victory and one storage reward. The [Fight Pit worker restart](node-fight-pit.md#android-worker-loss-after-victory-and-payout) verified victory, full-bag retry and a single payout. Repeat worker loss during raid combat and payout on Android. Live battle state resides in the Node process and cannot resume on a different worker.
* Review guessed multiplayer rules and original-server gaps in the linked feature notes. Retain the tested replacement rules unless stronger evidence becomes available. For the combined test checkout use `hayward/staging-18-save-recovery`. Each [draft in the stack](https://github.com/Project-Pocket-Mortys/NodeJS/pull/3) targets the previous batch, starting with PR #3 against main.

See [Android bootstrap](node-android-bootstrap.md) for isolated server and emulator shell checks and remaining device limits.

## Room stream ownership

Node keeps one current SSE response per player. A replacement registers before ending the older response. Only a close on the current stream can abandon the player's active battle. This is Node's recovery policy. It does not replay missed frames. The initial room lookup discards stale results if a join or leave completed while SQL was in flight.

After a successful room write the server moves the listener and UDP registration together. Leave detaches room delivery while preserving the private stream. A failed database write must preserve the subscription and must not announce a departure. Run `node --test test/wild.test.js` to exercise two accounts over HTTP and SSE. The room emote sequence expects Before, Back and Final only. AfterLeave, Elsewhere and Transferred belong to the other account's room. In the overlapping stream test the old response ends and only the replacement receives the capture result and challenge notification. Android's reconnect timing still needs direct verification.

## Event entry deadlines

The isolated server checks MariaDB time after encounter cleanup and challenge accounting, immediately before requesting commit. Earlier checks alone allowed an admission to pass its deadline while database writes were pending. A late request returns HTTP 409 and rolls back the entry, payment and challenge changes together. The server publishes no battle start for that request.

| Operation | Last eligible instant is before | Error code |
| --- | --- | --- |
| Fight Pit bot entry | Entry close | `ARENA_NOT_ACTIVE` |
| Killer Asteroid entry | Entry close | `FAILED` |
| Moving Mortys battle | Next jump or event end, whichever comes first | `EVENT_INACTIVE` |
| New Moving Mortys pass | Grace start | `EVENT_INACTIVE` |
| Existing pass lookup via purchase | Event end | `EVENT_INACTIVE` |

An existing pass survives a rejected battle start. Purchases that cross a jump within the sales window return the new stop. The check uses the local replacement schedule. It cannot guarantee that the database acknowledges commit or the device receives the frame before the deadline.

Run `node --test --test-name-pattern=crossing test/arena.test.js test/raid.test.js test/moving.test.js` from the server directory. The helper advances only the test transaction's MariaDB clock during challenge accounting and restores it before releasing the connection. Normal-time retries and the next scheduled stop are checked separately.

## Combat deadlines

The initial admission and each turn have distinct cutoffs. Fight Pit permits ongoing fights until kickout, raids until cleanup and Moving Mortys until the next jump or event end. For a turn, the server checks the earlier of the original battle cutoff and the deadline read under the event lock. It checks MariaDB and process time after challenge accounting and before requesting commit. Abandonment may still be recorded after expiry.

The `crossing` tests above also cover a Fight Pit finishing item, a final raid hit and a hunt storage grant. They move only the transaction's database clock to the boundary. The late attempt returns HTTP 409 without publishing victory, spending the item or AP, recording points, paying XP or granting the reward. The original entry cost stays paid. The tests restore the clock to show that an otherwise legal turn can still succeed once. This does not allow a retry after the actual deadline.

### Interrupted battles across modes

If a worker loses its in-memory battle, the isolated Node server reserves the party for up to 181 seconds after the last saved action. For enabled event modes, the reservation also ends at Fight Pit kickout or settlement, raid boss defeat, cleanup or rank freeze, or a Moving Mortys teleport or event end. Closing registration alone leaves ongoing fights protected. This is a recovery policy for the replacement server.

A successful database-backed entry marks the expired encounter `ABANDONED` in the same transaction as the new battle. A failed entry rolls both changes back. Buying a hunt pass and checking eligibility for a legacy bot leave the previous encounter untouched. Expiry alone grants no refund, score or reward.

Run `node --test test/raid.test.js` from `pocket_mortys_nodejs` with the isolated database setup above. The tests remove a worker's in-memory battle, try another mode before and after the deadline, and check saved outcomes, payments and private battle starts.

### Party changes after worker loss

While a recent event encounter still reserves the party, Node returns HTTP
409 for deck edits and selection, healing, out-of-battle item use, attack
changes, absorption, release previews and releases. Trading checks all
participating accounts under the existing ordered locks. These checks use
the same deadlines as battle entry and preserve the running worker's
account-wide restrictions, including changes to stored Mortys. They do
not retire old receipts or charge another entry. Ordinary wild battles
and non-event bots create no extra wait after worker loss.

Run `node --test --test-name-pattern="event reservation|heal sees|lost worker releases|interrupted hunt" test/raid.test.js test/trading.test.js test/arena.test.js test/moving.test.js`
from the server directory. Tests drop the live timer and battle while
keeping the SQL encounter. They check for unchanged inventory and party
data, no trade notifications, and successful retries after a raid defeat,
Pit timeout or hunt expiry. The healing race commits shared defeat between
session lookup and the account lock. READ COMMITTED lets the reservation
check see that result. These tests simulate process loss inside the fixture.

Run `node --test test/event-inventory.test.js` for campaign crafting,
Shiny Potion activation, tutorial storage expansion and the fixture gacha
pack. Each action used to succeed after losing the live battle. While an
enabled event reserves the party (up to 181 seconds since the last encounter
update), each now returns the same HTTP 409 and error code as during live
combat. The tests compare SQL snapshots and SSE counts, simulate shared
boss defeat, retry successfully and reload the profile to check stock,
grants and balances. The retry leaves the encounter record for the next
battle admission. These checks do not enable any optional features.

### Claims while another event reserves the party

The same test file covers both directions. During a saved raid,
`/arena/rewards/claim` returns 409 FAILED. During a saved Fight Pit
battle, an otherwise payable `/event/claimRewards` also returns 409
FAILED. Losing the worker used to allow both grants. The tests compare
the event, rank, battle and inventory rows and count SSE frames before
and after rejection. After shared boss defeat or Fight Pit kickout, the
claim succeeds within its original reward window. The stored grants match
the response and replay returns ALREADY_CLAIMED without another payout.
This preserves Node's live battle policy. It neither extends a claim
deadline nor changes the pending reward lists.

## Event entry and private stream loss

The Fight Pit, Killer Asteroid and Moving Mortys battle entry responses omit the battle ID. The client needs the private `battle:start` frame to submit readiness and moves. Before this fix a missing stream could leave an inaccessible ACTIVE encounter and consume a payment. A prior login's stream could also receive a new battle.

The isolated Node policy checks the current session's writable stream immediately before committing the encounter, after the debit, match and challenge writes. A missing or stale stream at that point returns HTTP 409 FAILED and rolls back the transaction. A new connection for the same session can receive the frame. Buying a Moving Mortys pass is a separate transaction. Failed battle entry preserves the pass and its existing HP.

If the stream disappears during COMMIT or the local write fails, the server keeps the committed entry response and payment, abandons the encounter and releases the party. It does not send a private result to another login. A successful local write is not an acknowledgement from Unity. After delivery, the existing disconnect cleanup applies. There is no paid entry replay or refund, and clients should reload balances after an uncertain response. These are replacement server rules.

Run `node --test test/arena.test.js test/raid.test.js test/moving.test.js` from pocket_mortys_nodejs. Tests cover a real stream closed during coupon payment, a stale login, same-session replacement, a simulated disconnect at commit, failed local delivery, permit preservation and hunt retry. The [paired check](node-android-bootstrap.md) with --events drops the trainer stream before each battle type and verifies reconnection and entry balances.

## Room battle delivery

Campaign wild and bot starts also require the current session's writable stream because the HTTP response contains only a success flag. The stream check runs inside the admission transaction and again before private delivery. A same-session replacement can receive the start. Missing and stale streams at the commit check return HTTP 409 with `{"success":false}`, roll back the encounter and free the spawn.

If a local write fails after commit, the room handler returns 409 after attempting abandonment under its existing party reservation. The committed encounter remains as an ABANDONED receipt on successful cleanup. A database error schedules another cleanup attempt. No chip or turn is spent. This differs from the paid event entry response above. A normally delivered wild start still announces the busy spawn before sending the private start. A bot sends the private start first.

The paired Android transport scenario in `tools/room-encounters.js` disconnects before both requests, checks for zero receipts, reconnects and opens a wild battle. It closes the last stream before readiness, verifies the neighbor sees BATTLE and WORLD for that spawn without private frames, then checks the abandoned receipt at turn zero. The subsequent full room sweep must reuse both opponents. The HTTP regressions in `test/wild.test.js` and `test/growth.test.js` also exercise failed local writes and a mismatched login. These checks run against the replacement server and do not establish original service behavior or Unity rendering.

## Private battle views

The [Android friend invite producer](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/friend-battle-invite-contract.md) sends `PvF`. The [native battle start analysis](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/private-battle-start-views.md) establishes role types, active IDs, move history and optional player fields. This is static Android evidence. Node retains its existing human combat resolver.

* A `PvF` invite starts with `battle_type` set to `PvF` and empty metadata. The in-memory battle still uses `PvP`. Each recipient is the local PLAYER (4), with the other trainer represented as USER (2). Only the local side receives its wallet, account XP and private party progress. The invitation preview omits lock and Fight Pit fields.
* The attack turn and forced-opponent-switch response share the opponent combat fields. Only participants in the original room can ready an active human battle. Campaign starts retain the session for server-side checks and omit both internal metadata objects on the wire.
* Run `node --test test/battle-views.test.js test/wild.test.js` in pocket_mortys_nodejs. Three synthetic accounts use separate event streams. Two accept an invitation, ready, attack and retreat. The observer's ready request fails and its stream receives no private battle frames.

The isolated fixture tests the HTTP and SSE exchange. Android friend battle playback and human combat parity remain open. Human attacks still use the preexisting 20 damage placeholder.

### Friend invitation lifecycle

POST `/session/battle-invite/create` returns the recipient's active deck in `to_player.owned_morties`. The recipient's private `battle-invite:received` event shows the sender's active deck in `from_player.owned_morties`. Both previews preserve slot order and expose only owned_morty_id, morty_id, hp and variant. Acceptance reads both decks again. The first living member leads. A voluntary switch changes the battle's active member without reordering the saved deck.

Node checks both players' saved event reservations before publishing an
invitation and again before accepting it. A reserved party returns HTTP 409
with `OPPONENT_STATE_INVALID` on creation or `FAILED` on acceptance. A
failed creation leaves no pending invitation. A failed acceptance preserves
the original token until expiry, revocation, decline or disconnect. Neither
check changes payment or retires the event receipt. This recovery policy
uses the existing event deadlines. It does not provide distributed locking
between independently running servers.

Run `node --test --test-name-pattern="saved Pit reservation" test/battle-views.test.js`
to simulate losing a Fight Pit encounter while the two private streams
remain connected. The tests cover either player, retry at kickout, a single
friend battle start per recipient, and cancellation while still reserved.
A process restart would also drop the streams and invalidate the invitation.

The two-stream regression in `test/battle-views.test.js` edits both trainers' second decks so each newly added Morty leads. Before the fix the invitation query returned the starter first. The test checks both previews, both `battle:start` views, the paired switch results and the order persisted in MariaDB. This establishes consistency within the replacement server. Unity display order remains unverified.

The [Android invitation handlers](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/friend-battle-invite-contract.md) clear pending state on connection, match cancellation by invitation ID and treat acceptance separately from battle start. Node uses the existing 25-second signed invitation with a single pending record per sender in the battle worker. Restart or replacement of either session stream invalidates the invitation. The lifetime, same-room check and conflict responses are local server rules.

* POST `/session/battle-invite/create` takes session_id, opponent_player_id and battle_type. A live sender and recipient in the same room are required. A second pending send returns SENT_INVITE_PENDING. A failed receive write releases the pending record.
* POST `/session/battle-invite/revoke` takes the sender's session_id and token. Only the recipient gets `battle-invite:revoked` with battle_invite_id.
* POST `/session/battle-invite/response` takes the recipient's session_id, token and boolean accept. Decline sends `battle-invite:declined` to the sender. Acceptance validates both parties and room before consuming the invitation, publishing `battle-invite:accepted` to the sender and starting both views. Decline, revoke and acceptance compete for one decision. A completed token cannot start another battle after retreat.

Run `node --test test/battle-views.test.js` for simultaneous sends, response and revoke races, expired tokens, stream replacement and rejection before party validation. Run `node tools/android-server.js --check --events --shop-preview --trading` for the two-trainer invite, revoke, replay, new match and retreat sequence. The server has no durable invite queue or delivery replay after a stream write fails.

### Human attack selection and timers

The [paired Android capture](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/android-shared-attacks.md) includes initial READY, ATTACK, result READY and another ATTACK. The [native timer handler](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/shared-turn-native-contract.md) can start a countdown during presentation. The [selection trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/paired-selection-contract.md) shows no turn nonce.

Node accepts a player's ATTACK after that participant's READY. The actor must be the current living lead in the original room. An attack must occur once in its equipped list and have positive AP. Struggle requires exhaustion. The first choice stays queued until resolution or retreat. A matching retry while queued succeeds without another debit. Changing a queued selection returns 409. Each result clears readiness so a delayed attack before the next READY fails. A replay after a later READY remains indistinguishable from a new selection.

The 30-second countdown is a replacement rule. It starts when both participants are ready and targets only those still choosing. The timeout uses the first usable equipped attack or Struggle on exhaustion. It cannot resolve a later turn. The test in test/battle-views.test.js exercises the two timers directly with synthetic battle slots. AP remains local to the match. Active matches remain in memory and cannot resume after a worker restart.

### Voluntary friend switches

The Android [two-switch capture](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/android-shared-switches.md) and [mixed attack and switch capture](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/android-shared-mixed.md) demonstrate paired choices, both mixed presentation orders and fresh READY messages. The researchers supplied the action order and damage.

Send SWITCH with the current owned_morty_id and the healthy bench ID as move_id. An identical pending request is idempotent. A conflicting selection returns HTTP 409. The first choice leaves the active member and deadline unchanged until the other trainer submits or the move timer supplies an attack. Each trainer gets one private turn result.

Node uses the existing speed order of the two outgoing members, with the inviting trainer first on a tie. An attack targets the member active at that step. The SWITCH action retains incoming HP at the moment of entry. A knockout before a queued switch cancels that choice and opens replacement selection. These are local rules. Human attacks still use fixed 20 damage.

Run `node --test test/battle-views.test.js` for both mixed orders, simultaneous switches, a timeout and a knockout. The trading rehearsal adds two captured members to the active decks, switches to them, retreats and restores the saved decks before trade.

### Friend knockout replacements

The paired Android sessions show the surviving trainer [declining](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/android-shared-replacement.md) or [switching too](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/android-shared-optional-verified.md). The [PHP action builder](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/lib/friend_battle_phase_replacement_actions.php) supplies the CONTINUE frame shape. These captures used staged damage and establish client acceptance only.

After FORCE_SWITCH or ASK_SWITCH, send the outgoing active owned_morty_id and the incoming healthy bench ID as move_id. Only ASK_SWITCH allows NONE with a null move_id. Node keeps the first answer private and waits for the second. Duplicate decisions return HTTP 409. Both trainers then receive one result with their own move log, an empty opponent object and one SWITCH action per incoming Morty. Node uses the observed optional-first order regardless of request order. Neither NONE nor a second result is emitted. Both clients send READY again.

Run `node --test test/battle-views.test.js` from pocket_mortys_nodejs. The paired tests inject synthetic benches into the in-memory match and exercise both arrival orders through another attack pair. Unity playback against Node and original damage rules remain open.

### Friend retreat and interruption

The [paired Android RUN capture](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/android-shared-run.md) and [PHP result constructor](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/lib/friend_battle_forfeit.php) establish two separate result screens for an initial retreat. Node applies this presentation to voluntary human retreats in either direction. Later-turn use is a compatibility choice.

Send `POST /session/battle/move` with the current session_id, battle_id, type RUN, active owned_morty_id and null move_id. An omitted move_id remains accepted for existing callers. The runner receives `outcome: RUN` and `battle_abandoned: false`. The peer receives `outcome: WIN` and `battle_abandoned: true`. Both have empty turn_datas and empty player and opponent dictionaries inside player_datas. No inventory, AP, XP, challenge or payout write occurs. A repeated request after removal returns HTTP 404 without publishing another result.

The [session disconnect trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/shared-battle-startup-contract.md) shows the client leaving the battle on stream closure. On disconnect, stream replacement or campaign login rotation, Node releases both trainers, cancels timers and clears queued actions. It broadcasts WORLD state without reporting a gameplay outcome. The still-connected peer's Unity recovery remains unverified. Campaign room transfers are blocked while a human match is active.

Node also uses its existing 180-second event wait as a local cleanup deadline at startup and after each result or switch phase. Repeating READY cannot extend the deadline. Both READY signals replace it with the regular move timer. The isolated tests invoke the waiting callback directly. The trading rehearsal sends both READY requests and checks both private retreat bodies before trading.

## Currency refresh during combat

Android 2.41.0 sends `POST /session/player-details` with `session_id` and `include: ["currency"]`. Its [resource callback](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/battle-resource-refresh-contract.md) applies the fields present in the reply. Sending the collection can replace the Mortys referenced by a running battle. The [paired PHP emulator capture](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/android-currency-refresh.md) confirms continued play with that key omitted.

Node now omits only `owned_morties` for that exact array in all profiles. The authenticated read still uses one database snapshot. It skips the collection and reservation queries. An empty list, duplicates, strings, numeric-key objects, other selectors and requests without `include` keep the full profile, including active deck ordering. The post-battle selector is `["currency","morties","attacks","decks","items","shiny_potion"]`.

From pocket_mortys_nodejs run `node --test --test-name-pattern="currency refresh" test/wild.test.js`. It checks the shape before and between turns, spent AP, encounter state, session isolation and the full collection after capture. The [Android shell rehearsal](node-android-bootstrap.md) requests the wallet after a stream replacement and before ready, then compares post-capture and unfiltered profiles. Unity playback against Node and deliberately delayed client processing remain unverified.

## Signing in again during an encounter

In both the default and campaign profiles, /user/login issues a fresh session ID. The server locks the account row while updating that ID and last-seen data. A failed login or failed write leaves the old session in place. After commit, the worker ends the previous stream, invalidates outstanding stream lookups for the retired session and drops its UDP registration and position. A replacement stream using the same session ID still preserves the battle.

A new login abandons an active campaign encounter or default wild or bot battle from the prior session and frees the opponent. If a turn already holds the party reservation, cleanup retries after that operation. A previously committed capture or other turn remains durable. Its private frames belong to the originating session. The replacement should reload player details. The server neither transfers an old turn to the new session nor refunds committed event entry costs. These are single-worker recovery choices.

The wild HTTP tests cover a delayed stream lookup, a pending capture result, database rollback, chip protection and starting another battle after login. The Pit test checks energy and standings after login. The paired launcher signs the same trainer in again during a wild encounter, reloads the party and inventory, sends a retired UDP packet and verifies that the neighbor receives the new position. This checks scripted transport behavior. Android's own login UI remains unverified.

## Inactive sessions and battle cleanup

The 15-second worker scans for players in a room whose last activity is more than 60 seconds old. A scan result can become stale before the worker reaches that player. Cleanup reserves the party and conditionally clears the room only if the account, player, session, room and idle deadline still match. A busy party waits for a later sweep. A successful ping or replacement login invalidates an old candidate. A delayed ping can only refresh its original session.

The database transaction also marks each matching live campaign encounter abandoned at its current turn. A failed write rolls both changes back. After commit, the server releases the opponent, sends the owner the abandoned result, removes the old UDP registration, announces the room departure and closes the matching stream with session_expired. The session can rejoin. This preserves the existing timeout policy and does not implement PvP forfeits.

Run `node --test test/wild.test.js` from pocket_mortys_nodejs. The fixture invokes the actual worker with aged synthetic timestamps. Cases cover a fresh ping, a replacement login and battle, a delayed ping from the retired session, a reserved party, a forced SQL rollback, overlapping sweeps, rejoining and a stale move. The two-stream test checks private abandonment before expiry and one public departure. The SQL trigger case deliberately logs ER_SIGNAL_EXCEPTION.

Default wild and bot battles have no SQL encounter row. For these fights the worker matches the owner and session, commits the room change and only then stops the in-memory timer and releases the opponent. Idle eviction sends one private ABANDONED result before closing the stream. A new login closes the retired stream without replaying a result.

Run `node --test --test-name-pattern=retired.session test/legacy-capture.test.js test/legacy-bots.test.js` on the disposable baseline. Both cases establish a real SSE connection before READY. They check the old stream, opponent state, retired move and second account after login and idle eviction. A deliberate SQL error keeps the original battle playable until the next successful sweep. The bot fixture admits the second trainer immediately after cleanup. The wild fixture checks unchanged HP and chip stock.

## Party order at default battle entry

The room roster and campaign battles use deck order. The default wild and trainer routes formerly selected the first living member in deck order but serialized the party in collection order. They now load the selected members and their attacks together, project them in saved order and select the first living member. Fainted members keep their places. The legacy first-owned fallback still applies when no deck is configured.

Duplicate active deck rows, repeated IDs, unresolved members, foreign ownership and a fully fainted party return HTTP 409 without a battle start. This is a Node consistency rule. No saved deck is rewritten.

Default wild entry checks that the session still has a recipient and the spawn remains reserved. The server locks the account and checks the session, room and active deck ID before recording the sighting. Losing the stream before the final check rolls back a new MortyDex entry. A disconnect after commit can still leave a sighting without delivery. No capture or chip debit happens at admission.

Run `node --test test/legacy-capture.test.js test/legacy-bots.test.js` with Docker. Fixtures cover reversed collection order, a fainted first slot, a missing deck, ambiguous teams, a replacement login during inventory loading and a disconnect after the sighting insert. These are HTTP, SSE and database checks. Unity party rendering remains open.

## Delayed challenge, Fight Pit and raid claims

The [Android reward handler](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/challenge-rewards-native.md)
at ARM64 RVA `0x1592464` assigns `quantity` to the wallet or item stack.
A delayed claim could reverse a later shop debit on screen. After a successful
commit or confirmed receipt recovery, Node samples balances, relevant stock
and, for challenges, pending assignments in one read for the same account
and session. Only the last assignment to each total is refreshed. A raid
can award coupons twice in one result. Earlier components, grant amounts,
the stored award, and Morty data are preserved.

Run `node --test test/challenges.test.js test/arena.test.js test/raid.test.js`
from the server directory. The fixtures delay acknowledgement while a shop
purchase or another claim completes. They check the saved grants, current
totals, duplicate rejection, pending challenge flag and single Morty grant.
A rotated session, ambiguous inventory or unavailable refresh leaves the
original successful response intact. Never retry a grant to refresh its
display. Later network reordering remains possible. Reload player details
for current totals. Unity presentation remains unverified.

## Ranked payout recovery

Migration `021-ranked-payout-receipts.sql` creates an optional InnoDB table
on the disposable schema. It records a fresh attempt UUID, account ID,
event kind and event ID inside each successful Fight Pit or Killer Asteroid
claim. [Challenge claims](node-challenges.md#challenge-claim-recovery)
use the same receipt table with a daily or weekly kind and the assignment
UUID in event_id. Deleting the account removes its receipts. Existing grants stay
unchanged. No historical payouts are inferred or imported.

Both /arena/rewards/claim and /event/claimRewards still rely on the locked
player's grants for single payment. The server stages the receipt after the
ranking savepoint and before distributing the tier. Full bags undo both the
receipt and all grants while keeping the frozen ranks. The claim remains
pending only during the event's existing reward window. No deadline changes.

If the database loses the COMMIT acknowledgement, the worker discards that
connection and locks the receipt on a new connection. It sends the original
success response only for an exact match on the attempt and owner, event
kind and event ID. It never repeats a payout during this check. A concurrent
retry can legitimately win after rollback. Its receipt cannot prove success
for the first request.

An absent receipt, missing migration or unavailable verification connection
leaves an uncertain commit as HTTP 500 FAILED. A worker crash or lost HTTP
response still requires reloading player details and the pending list. A
repeat claim on an already paid tier returns ALREADY_CLAIMED during the
reward window. The UUID stays internal to Node.

Run `node --test --test-name-pattern=ranked.payout.commit test/arena.test.js test/raid.test.js`
from pocket_mortys_nodejs. The MariaDB fixtures drop acknowledgements before
or after commit, fail the second connection, race a separate claimant request
on the same account and exercise an older schema. The successful responses
are compared with saved grant JSON, including the raid reward Morty's ID.
Run both files without the filter for full inventory and expiry checks.

## Event entry with damaged saves

The isolated server now validates the first living member of the active deck before admitting a Fight Pit, Killer Asteroid or Moving Mortys battle. It also checks before charging for a new Moving Mortys pass. Previously the first attack could fail after payment because entry checked only for a living member. This is a replacement safeguard derived from the existing campaign turn checks.

The server locks the saved party and validates the lead's level, health, combat stats, growth record where present, and attack slots. A usable move or an exhausted set eligible for Struggle is required. Older fighters keep the [legacy attack position and AP rules](node-attack-ap.md#missing-attack-positions-in-older-saves). Entry never repairs a save. Damaged reserves do not change eligibility unless they become the lead.

A rejected lead returns HTTP 409 before entry or pass payment. No new battle starts, the free tutorial remains available, and no spending challenge advances. Buying the same mode again on an existing pass still returns its shard while the party needs repair. A subsequent battle rechecks the party. The check neither refunds earlier purchases nor changes the event clock.

From pocket_mortys_nodejs run `node --test --test-name-pattern=event.entry test/arena.test.js test/raid.test.js test/moving.test.js`. The isolated Android launcher with `--check --events` temporarily stages an empty attack list, checks all three denials and unchanged balances, then restores the exact saved JSON before normal admission. This checks server traffic independently of the in-game UI.

### Switching during event battles

The [Android switch contract](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/battle-switch-contract.md) identifies the outgoing fighter with owned_morty_id and the replacement with move_id. The [Fight Pit turn trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/arena-turn-native.md) describes the client's decision at 0x1576f1c to continue, switch or finish. Handling a damaged reserve is a Node recovery policy.

Fight Pit, Killer Asteroid and Moving Mortys now check the selected reserve under the same locks and rules as the initial fighter. An unusable selection returns HTTP 409 without changing the active ID, consuming a turn, triggering retaliation or publishing a turn result. The original deadline continues running. The session can select another fighter or send RUN. A valid forced replacement does not add raid participation or trigger a boss counterattack. A valid voluntary switch still costs the turn. No move data is repaired on selection.

From pocket_mortys_nodejs run `node --test --test-name-pattern=event.switch test/arena.test.js test/raid.test.js test/moving.test.js`. The tests cover retry into an exhausted legacy fighter followed by Struggle, voluntary switching under fire and retreat with a retained Moving Mortys pass. The isolated `--check --events` rehearsal stages a damaged capture on the bench, rejects a Pit switch, restores the reserve's attacks in the database and rejects an attack from the stale party. It then retreats through the same ready window and checks the restored collection and decks.

If the only living reserve is unusable, the server still supports retreat and timeout. Whether Unity presents a retry or retreat control after this rejection remains unverified.

### Retreat after a party change

A saved party that no longer matches the admitted fighters previously
blocked RUN along with attacks. The owner could be left waiting for
timeout. Campaign retreat now uses the original battle snapshot and
leaves saved fighters and decks untouched. Session ownership, room,
opponent, event status, encounter turn and deadlines still apply.
This is a Node recovery policy. The [Android wild encounter check](#android-wild-attack-rejection)
below covers changed reserve HP. Rejected actions in paid events still
need separate UI checks.

* Wild retreat releases the spawn and leaves changed HP intact.
* A Fight Pit retreat costs ten points down to zero, even before ready.
  Concurrent requests cannot settle the same match twice.
* Raid retreat retains the admission cost and adds no damage.
* Moving Mortys retains the paid pass and the opponent's remaining HP.

Run from pocket_mortys_nodejs with the [Android setup](node-android-bootstrap.md).

```sh
node --test --test-name-pattern=changed.party.retreat test/wild.test.js test/arena.test.js test/raid.test.js test/moving.test.js
node tools/android-server.js --check --events --shop-preview --emulator "$adb" emulator-5616
```

## Single Morty grants

Android 2.41.0 ARM64 uses the [same reward parser as coupon packs](node-gacha.md#applying-a-pack-in-order)
for the player rewards in a battle turn and for a raid claim. In the PHP
research checkout, use the extracted library and REA setup from that page
and run the following command in default WSL.

```sh
bash tools/research/ghidra-targeted.sh /tmp/storage-rewards.json '^(MPBattleTurnOpponentData..SetFromDict|MPRaidBossInfoState.*UICollectHandler|NetworkGeneralAPI.*ClaimEventRewards).*'
```

* MPBattleTurnOpponentData.SetFromDict at RVA 0x1585818 converts the reward
  array with MPRewardData.GetRewardDatasForDictArray. This applies to
  captures and Moving Mortys wins delivered in battle:turn-result.
* The raid callbacks at 0x15d54cc and 0x179c520 pass source 13 to that
  converter and call MPPlayerData.ApplyRewardDatas.
* Node supplies `amount: 1` and `amount_received: 1` for each successful
  single grant in lib/morty-reward.js. This represents the stored count.
  The parser initializes omitted amounts to zero. Original server payloads
  and the visibility of quantity labels in Unity remain unverified.
* Only the legacy capture path can set added_to_active_deck here. Capture
  with campaign stats, hunt wins, raid claims and fixture packs go to
  storage. The formatter derives species, level and variant from the
  returned owned record. It leaves earlier saved rewards unchanged.

Run from pocket_mortys_nodejs with a disposable database and the emulator
setup described in [Android bootstrap](node-android-bootstrap.md).

```sh
node --test test/legacy-capture.test.js test/wild.test.js test/moving.test.js test/raid.test.js test/gacha.test.js
node tools/android-server.js --check --events --shop-preview --emulator "$adb" emulator-5616
```

The event check compares the private hunt turn and raid HTTP claim with
the reloaded collection by owned ID, including the two grant amounts
in each response. It also checks that the original deck is unchanged.

## Android wild attack rejection

Unity 2.41.0 (602) on emulator-5620 used the isolated Node campaign
server started at bda6a76. In Mortyland the party was a level-100
starter with 236 HP and 12 Outburst AP plus level-5 Bacterium with
20 HP. On the host, use the test session to select a room spawn from
/session/room-details and POST /session/battle-wild-morty. The two runs
here used the Rookie at (13, 62).

1. After battle:start, change only the disposable reserve's saved HP
   from 20 to 19. Choose Attack and Outburst in Unity. The move returned
   HTTP 409. The game displayed ?Waiting for opponent...? without a
   visible retry or Run button. Let the original 30-second selection
   window expire. The encounter became ABANDONED at turn zero.
2. Unity returned to Mortyland without another login. Your Mortys showed
   236/236 and 19/20. MariaDB still held 12 Outburst AP. Start another
   fight against the released spawn. Restore Bacterium to 20 after
   admission and choose Outburst again.
3. After the second 409, send RUN from the host using the same session,
   battle ID and active owned ID before the deadline. The move returned
   200 and Unity displayed ?You ran away from the wild Morty!? before
   returning to WORLD. The second encounter recorded RUN at turn one.
   The party retained 236 and 20 HP with 12 Outburst AP.

The second run verifies protocol recovery. The host supplied RUN.
A player in the first run could simply wait for the timer. These are
replacement-server observations and do not establish original error
handling. No server timeout or automatic retreat rule changed.

Run `node --test --test-name-pattern="rejected wild attack times out|changed party retreat" test/wild.test.js`.
The HTTP regression expires the scheduled callback after a rejected
move and repeats it to check duplicate suppression. Two SSE clients
verify the private result and public release. A rematch must reload
the changed reserve.

| Local screenshot | SHA-256 |
| --- | --- |
| Rookie | `46de655e7ae9e6dd53d596d7eb7287393fbe198953c11d89c546e44910c41cdc` |
| After 409 | `1db63bba7438beaade183c2892bf5d0890437b4d293d1da8c107eb3bdd63c781` |
| After timeout | `cefc217031d963ec13baa166e79c5aa3a7306c3c3b0b77f0d102dcac4d032deb` |
| Saved party | `c6f7d08b41c3cc2e10255943974503ad5fb7f6c6c00fdf641a3d44c95047f623` |
| Host retreat | `7c0d121a13c5ebe13dac794100e1c11e504bc262c7123b771727a871ab993aff` |
