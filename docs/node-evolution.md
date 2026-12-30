# Evolution on Node

Upstream Node 3c3709c and PHP e3eb51f contain identical Android 1011 bundle blobs for appdata (59913b00) and mpdata (87c73334). The [PHP export](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/evolution-targets.md) checks the inferred multiplayer successor against each campaign link. The Node catalog stores [points, destination] for the 191 positive requirements among 564 species.

## Contract and replacement policy

The [Android 2.41.0 trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/evolution-transformation.md) records the threshold UI at ARM64 RVA 0x15eafd4 and the response handler at 0x17aa294. These establish the two response shapes. Original server inheritance and rejection behavior remain uncertain.

POST `/session/owned_morties/absorb` takes session_id, owned_morty_id and an array of absorb_owned_morty_ids. Each distinct eligible donor adds one point. Below threshold, modified holds the existing ID and new evolution_points. At threshold, created holds the complete player-details projection with a fresh UUID, new species and zero points. Both return decks and removed. The latter lists donors and, on transformation, the old target ID. No separate event is emitted.

The transaction preserves the numeric row, XP, variant, lock and attack slots including remaining and maximum AP. It removes donors from every owner deck, substitutes the new ID in place and marks the destination caught. With [campaign growth](node-growth.md) enabled and verified IVs and EVs, evolution updates the growth species and recalculates stats while preserving missing HP and fainted status. Unenrolled legacy rows retain their existing HP and stats.

A locked target can receive donors. Donor locks, trade references, incompatible variants, excess points, a missing living survivor or an active battle prevent consumption. POST `/session/owned_morties/lock` requires the owning session and a boolean is_locked for changes. Supplying a player ID cannot override the session. Battle starts and deck changes share an in-process reservation with absorption. Multiple server processes would require shared coordination. See [legacy saves](#legacy-saves) for supported deck encodings.

## Reproduce

From the Node repository root with Node 24, Docker and a sibling PHP clone containing e3eb51f, run

```powershell
node pocket_mortys_nodejs/tools/check-evolutions.js ../pocket-mortys-php-server
Set-Location pocket_mortys_nodejs
npm ci --ignore-scripts
node --test test/shop.test.js test/evolution.test.js
```

The isolated Express and MariaDB tests inject late SQL failures to exercise rollback. Expected ER_SIGNAL_EXCEPTION logs accompany these cases. The battle tests exercise the shared party reader and synthetic battle state. Full Android verification remains open. After user review of the terms and isolated Node routing, check both thresholds, reconnect, inspect the dex and start a wild encounter with the evolved lead on deck zero. Check the second account retains its own team.

## Deck changes around evolution

The Android 2.41.0 ARM64 constructors NetworkPlayerAPI.EditDeck (RVA 0x17a2ce8) and SetActiveDeck (0x17a3b24) use session_id and an integer deck_id. Edit also takes the ordered owned_morty_ids array. REA 6.8.0 and Ghidra on the [room analysis binary](node-wild.md#generated-room-encounters-and-android-spawn-events) confirm that MPStorageDecksState.UIWithdrawHandler (0x15ee0d4) checks deck count and living count before SetActiveDeck. The [PHP native trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/trade-party-transition-contract.md) documents the callbacks and nested error.code enums. New rejections use FAILED, DECK_ID_INVALID, OWNED_MORTY_IDS_INVALID or OWNED_MORTY_IDS_LENGTH. They no longer expose database error details.

Both /session/deck/edit and /session/deck/set-active serialize changes with the account and party locks. Nonempty edits also activate the slot. Each candidate must have one to five distinct owned instances, at least one living member and no trade lock, listing or offer. Rejecting reserved saved decks follows the PHP replacement policy. The native activation path alone does not establish that restriction. Favorites remain eligible. Explicit empty edits retain the previous deletion behavior and leave the active index unchanged. An empty active slot can require selecting a populated slot. Invalid entries cannot silently turn into a delete. The optional [friend trade profile](node-trading.md) tests ownership transfer, deck cleanup and subsequent wild XP.

Run `node --test test/evolution.test.js` for withdrawal, stale identifiers, conflicting offers, concurrent absorption, blocked in-battle changes and late SQL rollback. The launcher check uses a captured instance as the lead in deck 1 against a replacement wild spawn, attempts a mid-battle switch and restores deck 0 after retreat. These checks use disposable accounts and host HTTP/SSE. Client UI ordering still needs verification.

### Imported parties at battle entry

The Node editor, default capture placement and battle loaders share a limit of five members. This is the existing Node party rule. Imported saves can bypass the editor. Previously a six-member party could spend coupons on a Pit fight, use a raid permit or buy a Moving Mortys pass. The loaders now reject oversized parties before any of those writes. Repairing the deck to five allows entry. A previously paid hunt pass remains usable after the repair. No saved party is truncated or rewritten.

Friend invites validate both active decks at preview and again at acceptance. Duplicate deck rows, repeated IDs, missing or foreign members and teams without a living member prevent admission. An invalid preview sends no invitation. A failed approval leaves the invitation available until its original expiry. The default wild and bot first-owned fallback for accounts without a configured party remains separate.

Run `node --test test/arena.test.js test/raid.test.js test/moving.test.js test/legacy-bots.test.js test/battle-views.test.js`. The disposable `--check --events --shop-preview --trading` network check stages another trainer's ID in a saved deck, expects HTTP 409 on invitation, restores the original deck and continues through a friend battle and trade. The rejected preview uses the existing OPPONENT_STATE_INVALID code as local policy. Android UI handling is unverified.

### Room deck synchronization

POST `/session/join-room`, its peer notification `room:user-added` and POST `/session/room-details` preserve active deck order. They omit stale references owned by another trainer and interpret the saved trading lock strings `1` and `true` as locked. This read-only projection leaves saved deck slots untouched. The level and placement fields of each envelope retain their existing shapes.

The regression in `test/wild.test.js` sets deck 1 active with the lead inserted after the starter and a foreign ID between the two. Before repair the join returned all three entries in database order. The test checks both HTTP responses and the peer's room event callback against the two owned IDs and their lock flags. It does not establish the original server's behavior for inconsistent saves.

## Release preview and confirmation

The isolated PM_NODE_GROWTH=campaign-v1 profile exposes two POST routes. Both take session_id and a nonempty owned_morty_ids array of distinct instance IDs. Success returns active_deck_id and the complete decks array with deck_id and ordered owned_morty_ids.

* /session/owned_morties/attempt-release-multiple checks the selection and returns the unchanged decks. It reserves nothing after the response.
* /session/owned_morties/release-multiple independently checks the selection under the account and party locks. Direct confirmation is supported. It prunes every affected deck, keeps empty inactive slots and removes the selected instances in one transaction. Migrations 001 and 005 cascade growth and stored AP removal. The Mortydex, wallet, inventory and historical receipts remain intact. No room event or payout is generated.

REA 6.8.0 in default WSL verified the Android 2.41.0 ARM64 library SHA-256 ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326. The existing Ghidra export identifies NetworkPlayerAPI.AttemptReleaseMortys at RVA 0x17a3688 and ReleaseMortys at 0x17a38fc. See the [native request and parser evidence](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/morty-release-contract.md) and [PHP replacement rules](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/morty-release-implementation.md).

Node rejects the whole selection for either lock flag, Fight Pit assignment, pending listing or offer, ongoing battle, ambiguous identity or unsafe deck. Active members must resolve to the owner. Keep at least one active member and at least one living member if any were alive. Invalid lists and missing or foreign IDs use OWNED_MORTY_ID_INVALID. Session and state failures use FAILED. These protections and status choices are replacement policy.

Run `node --test test/release.test.js` for concurrent confirmation, late rollback, listing races and invalid selections. Run `node tools/android-server.js --check --trading` for capture, preview, reservation, exchange, former-owner rejection, release by the new owner and profile reload. This uses disposable trainers. The Android party check below covers Stats. The Day Care check covers bulk selection and storage refresh.

### Android party release

On Android 2.41.0 (602) against isolated Node, open MortyPad > Your Mortys
with a living starter and a disposable second member. The fixture had four
Bacterium Mortys among nine owned instances. Select the second member and
open Stats while the trainer is OCCUPIED.

1. Lock the level 5 Bacterium Morty. The padlock appeared, Release became
   unavailable and only the selected database row acquired the lock.
2. Unlock it, select Release and cancel. All nine instances remained,
   the active party still had two members and no release receipt existed.
3. Repeat and confirm. The server logged two lock requests across these
   steps and one release-multiple, all HTTP 200. No attempt-release-multiple
   appeared in this Stats flow. Keep direct confirmation independently validated.
4. The party immediately showed just the level 14 starter at 36/41 HP.
   Restart Multiplayer and reopen Your Mortys. The same party appeared.
   MariaDB retained eight instances including the other three Bacterium
   Mortys, one release receipt, four completed Moving Mortys passes,
   33,000 coins and 144 coupons.

The Android Stats regression in test/release.test.js also submits a locked
release and repeats the confirmation. Those are synthetic server checks.

| Check | Local PNG SHA-256 |
| --- | --- |
| Lock | `40bbaaed7c36ed217542f6771deccd5641469da8ac73adcd843e0594750d1335` |
| Confirmation | `88a946393de21c27f4a8379928dedd5ba5247f513180cd47be03c6e5dbf90042` |
| Party | `9edd7854c12accd99ee8a7fb8ed7617ab61a26b20c43c5d4e0ac82e8a8477fd8` |
| Cold login | `5a4e8ac757c45e8fdf79c97917ca647033270454df3b7d0fe6bc15cc560752d0` |

### Android Day Care bulk release

On the disposable Android 2.41.0 (602) account above, enter Day Care in
Plumbubo Prime 51b at (25,52). Choose Storage, Deck A, Edit and scroll
down past the party to Owned. Four level 5 No Dinos Mortys from isolated
raid payouts were in storage. The counter read 8/750.

1. Hold an owned row for about a second until the background turns pink.
   Select two No Dinos rows and press Release. Check the selected rows
   before accepting the first prompt.
2. Accepting the first prompt sent POST attempt-release-multiple (200).
   Android displayed a second confirmation with the count of two.
   The eight owned rows and prior release receipt count were unchanged.
3. Accepting the second prompt sent POST release-multiple (200). Two No
   Dinos copies remained. The counter changed to 6/750 immediately and
   stayed there on reopening Edit. The active starter, four raid grant
   records, four completed hunt passes, 33,000 coins and 144 coupons
   remained. MariaDB recorded one additional release for the batch.

Both paths use the /session/owned_morties/ prefix. Run
`node --test --test-name-pattern="Day Care previews" test/release.test.js`
to check the read-only preview, instance selection, unchanged decks and
rejected duplicate confirmation. The duplicate is a synthetic request.

| Check | Local PNG SHA-256 |
| --- | --- |
| Owned | `592c82c5b1d00125cfb93bad9bd906326de4595d65393a90928a0213db526438` |
| Two selected | `71c193a582fa784f58b6d13893e0ac2dede222472c77da842e9fdc133c5b7f28` |
| First prompt | `125476a8ea99cd64d0a187ff5025c3777ca6c919a29f2f000afe5b32e04a6445` |
| Count prompt | `0967b8f0c67f0b6a87b56086b1af24306020a374da1a3c8a8edfc2d1a21f7b19` |
| Remaining copies | `c37c391ab0dd8f86e1a624cc2a3bdaba7d3904a3165922473bc98f13b81f5d88` |
| Reopened Edit | `3bb22e619e1919eda3dda5d1b6aca0889134c6bdb06a99b446a1e01e7a720eef` |

### Android Day Care evolution across login

On Android 2.41.0 (602) in Plumbubo Prime 51b, use Day Care (25,52) >
Evolve Mortys. This run used an isolated Node trainer with level 5 Moving
Mortys rewards in storage. The starter stayed in the active deck.

1. Choose the Pulsing Bacterium Morty at zero points, then Blender. Select
   both Normal Bacterium donors and Blend. Unity displayed two points and
   two filled segments. Both donors disappeared. The recipient retained
   its public ID, 125 XP, 20 HP, 10 attack, 9 defence and 10 speed.
2. For the last point we inserted a synthetic level 5 Normal donor with
   a fresh ID, zero points and matching growth inputs in the disposable
   database. Restart Multiplayer. Return to Day Care and check that the
   Pulsing recipient still has two segments before selecting it.
3. Blend the last donor. Unity announced one point and then displayed
   the evolution into Land Fish Morty. The next progress bar was empty.
   With no further donor the Blender button was disabled.
4. Open Stats. Number 456 showed level 5, 22/22 HP, 12 attack, 11 defence,
   11 speed, Curl 10/10 and Blink 12/12. MariaDB retained the recipient's
   numeric row, Pulsing variant, 125 XP, IVs (HP 5, attack 11, defence 3,
   speed 3) and zero EVs. The public ID changed, both species columns
   became MortyLandFish and the Mortydex recorded the catch. There were
   two absorb receipts for three donors.

Run `node --test --test-name-pattern="Day Care preserves" test/growth.test.js`
for the HTTP and database checks. The cold login and animation were manual.
This verifies compatibility with the replacement inheritance policy.

| Check | Local PNG SHA-256 |
| --- | --- |
| Recipient | `8dad69bb9a7e5d366a7a899f77e0e5de95a4dbcea2444e0720be73c8fdd28f7f` |
| Normal donors | `90578b34be1e1e34e976765c1740d40c0b94afd8410a244a301c05af6092a411` |
| Two points | `fbb806e4c45de5832726cba1c8ee46548c13a4215543d95992153705dfe3d052` |
| Cold login | `e0a9ed9cb3c589ee89a14bf5bd2ef5297fecbb1e41ba10e139e0aac000abc1c0` |
| Evolution | `5837bf4f8657af8cb18486d1d0ef845cd5eb91315a9155723a40b778aade1e89` |
| Stats | `9c105da91002b18c823a8a8eb08a4dae16896f2654edf43daab844a277ca608d` |

### Wild XP after Day Care evolution

Continue with the level 5 Pulsing Land Fish above. In Storage > Deck A >
Edit, add it from Owned, exit Day Care and use Your Mortys > Switch to
move it ahead of the level 14 starter. Confirm the saved order. From the
isolated host, use the current session's room-details to select a wild
MortyScruffy and POST its wild_morty_id and session_id to
/session/battle-wild-morty. This exercises Android battle playback but
does not test walking into the encounter.

The first attempt ended at attack selection (ABANDONED, zero turns). We reopened the encounter
and chose Curl three times in Android. Level 5 Scruffy started at 19 HP and
fell to 10, then 1, then zero. The evolved row had one wild XP award of 32.
XP rose from 125 to 157 with the next level at 216. Android showed roughly
35% progress and Curl 7/10, Blink 12/12 both immediately and after restarting
Multiplayer. MariaDB retained the evolved ID and IVs. The new EVs were
45 HP, 35 attack, 40 defence and 40 speed. Trainer XP stayed at 14,582.

The Day Care regression above fixes enemy IVs and combat rolls for a
three-turn win. It checks battle:turn-result against the reloaded profile,
rejects a repeated final attack and verifies one award on the retained row.
The replay uses its own damage rolls. The device run stayed at level 5.

| Check | Local PNG SHA-256 |
| --- | --- |
| Lead | `25f0ccff38f8fec861176ee39d75af520c7a8d425457f2fdc375c58b98f7c874` |
| After victory | `a385663fa46550cbbff5615e079b6f354ee61506395b7025d8af28321d7a2b50` |
| Cold login | `17c74d023ac6f4f5e66a34206a478128bb6423828e747e8c868c5d9fce2556ea` |

## Evolved fighter progression

Run `node tools/android-server.js --check` from pocket_mortys_nodejs. The [emulator option](node-android-bootstrap.md) carries the same HTTP and SSE sequence through an Android shell. This is a scripted transport check. The Day Care run above verifies Unity playback for one stored family. The Android XP check above covers a wild win and cold login.

The disposable fixture provisions four normal level-5 Scruffy specimens with verified inputs and one battle item. The target starts at 215 XP with four HP missing and 7 of 12 Slam AP. The check uses the live deck editor, absorbs one donor then two, retries the transformation and verifies that only the new Unkempt ID remains on the active deck. Its HP is 18 of 22. Learning Fixer Upper early must fail.

The evolved lead wins a generated wild encounter with Mr. Meeseeks. The turn result must include a level-up and Fixer Upper for the new ID. A repeated finishing move fails. After replacing the stream, the profile must match the final XP snapshot. Learning the new move then grants 18 AP while Slam stays at 7. The original numeric row must retain its IVs, gain the defeated species' EVs and have exactly one award for that battle.

## From pickups to a wild victory

Run `node --test test/capture-journey.js` from pocket_mortys_nodejs with Docker running. This opt-in test uses the disposable MariaDB fixture and the login-issued SSE URL on loopback. It inserts one room in world 1 and supplies movement coordinates through the in-memory position map. Registration, inventory, rolls, captures, deck changes, absorption and combat all use the game server. The account starts with one starter, one chip and zero coins.

1. Keep the level-1 trainer in world 1. Compare the current eight wild opponents with the stored collection and favor a family requiring two or three donors with an inherited damaging move. Collect pickups and follow their replacement events. Craft a supercharged battery and a chip. Spend 500 earned coins per purchased chip and reconcile stock with successful and failed capture attempts.
2. Capture wild opponents at full health. Keep unrelated catches in storage and refresh the room roster after each catch until a family is complete. After an unsuccessful throw, retreat if the fight continues and retry after healing. Replay successful throws and require HTTP 404. Check the number of durable captures against the collected group.
3. Put the group in deck 1. Absorb one donor, check the partial point, then absorb the remaining donors. Verify the removed IDs and inherited attacks. A repeated transformation must fail. Log in again and compare the entire created Morty with the profile and the replacement ID with the active deck. Compare every unrelated catch against its original reward.
4. Win a wild battle using an inherited attack. A repeated finishing move must fail. Sign in again and compare the complete saved Morty with its final XP snapshot. Trainer XP stays zero. The wallet and chip count must still match the pickup and purchase records.

The fixture allows 2,500 pickups, 60 captures, 24 post-evolution battles and six minutes. Room composition, items, IVs and combat rolls vary. A missing compatible family or an exhausted test limit fails the run. The test does not exercise Android movement or the evolution animation.

| World 1 run | Pickups | Chips bought | Chips used | Total captures | Family size | Final Morty XP |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Blue Shirt to Red Shirt | 451 | 29 | 52 | 18 | 3 | 168 |
| Strawberry to Orange | 499 | 25 | 46 | 19 | 4 | 170 |

These two runs each preserved 15 unrelated catches. The previous test scanned all seven worlds at trainer level 1. Its results could not establish progression within the world levels advertised at login.

## Legacy saves

The Node schema stores deck membership as TEXT. The original Node server included a fallback for escaped arrays in decodeOwnedIds. The [PHP release handler](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/morty-release-implementation.md) accepts escaped arrays too. These are storage compatibility rules. Android still receives arrays.

The shared reader in lib/party.js accepts an array, a JSON array, or one extra JSON string encoding of the array with or without its outer string quotes. Profile, lock, deck, trade, campaign battle, evolution and release reads use that decoder. A preview leaves the original text intact. Evolution and release store ordinary JSON in decks whose membership changes. No bulk save conversion runs. The legacy capture path leaves an unreadable deck untouched and keeps the new Morty in storage.

Collection mutations still reject repeated encoding, mixed escapes, scalar IDs, comma-separated strings, duplicate members and invalid ID types. Legacy read-only party projections retain their existing single-ID and comma-separated fallbacks.

Run `node --test test/release.test.js test/evolution.test.js test/wild.test.js` with the isolated MariaDB setup. The fixtures cover profile order, lock profile, release preview, confirmation, rollback on invalid decks, evolution across three decks, and a wild encounter ending in retreat. They use synthetic saves. Original player saves and Android presentation remain unverified.

### Loading and repairing older single-ID and comma-separated slots

Node's legacy battle reader accepts these TEXT forms, but a profile reload
previously returned HTTP 500. Full and currency-only player details, favorite
responses and the deck editor now display a bare UUID, a JSON-quoted UUID,
or a comma-separated list of up to five UUIDs in saved order. The fallback
checks distinct IDs, exact spelling and one owned row per ID in the same
transaction. An invalid fallback returns 409 FAILED on profile and favorite
requests. The editor continues to omit unreadable slots from its response
so the player can correct another slot. Valid JSON arrays use the existing
reader.

This compatibility choice does not establish an original Android storage
format. Reading never converts a deck. Explicitly save each affected slot
with `/session/deck/edit` to store normal JSON. Activation of legacy text
and collection rewrites remain subject to the strict decoder. The evolution
tests check that absorption stays blocked until all affected slots are
saved and then replaces the target across all three slots.

Run `node tools/android-server.js --check --default-capture --emulator "$adb" emulator-5616`
on the disposable launcher. After the starter catches a reserve, the check
stages the two IDs as comma-separated text, reloads the ordered profile
and faints both members. It verifies that the editor rejects a defeated
party, heals both members without changing the saved deck text, then
saves the deck explicitly and switches into the captured reserve after
Struggle recoil.

## Interrupted collection changes

Optional migration 022 adds collection_receipts. The isolated campaign fixture applies it twice to verify repeatability. Each successful absorb (partial or complete) and confirmed campaign release records a private UUID, user and operation in the same transaction as the collection edits. Preview requests write nothing. Account deletion cascades to receipts. No receipt field crosses the Android interface.

When MariaDB loses the COMMIT acknowledgement, Node discards the connection and locks the exact receipt on a fresh connection. Only a matching receipt permits the staged response and any private challenge notification. Without migration 022, or when verification fails, an ambiguous commit returns HTTP 500 and suppresses the notification. A missing donor alone cannot identify the transaction.

After a worker exit or a lost HTTP response, sign in again and read session/player-details before attempting further changes. The profile includes the saved evolution points or new identity, current decks and pending challenge indicator. A repeated request with consumed IDs can fail with 409 or 404. Receipts do not replay HTTP responses or missed SSE events.

Run `node --test test/challenges.test.js test/release.test.js test/collection-restart.test.js` from pocket_mortys_nodejs. The restart test exits four workers immediately after their real commits for partial absorption, evolution, crafting and healing, reconnects over SSE and checks profile recovery after each exit.

## Growth validation before donor removal

In campaign growth mode, absorption checks each recorded donor against
its owner, species, stats and level interval before deleting anything.
Partial absorption also validates the target. At the threshold, the
existing evolution calculation checks the target in the same transaction.
An inconsistent record returns HTTP 409 and leaves the collection,
evolution points, dex, decks and challenge board intact. A missing record
still follows the older save path. This does not assign IVs to old saves.

Run `node --test --test-name-pattern="absorption protects" test/growth.test.js`
from the server directory. The Android launcher also tries to absorb a
legacy donor and a donor with invalid XP together. It checks the deck,
collection and legacy AP history, restores the synthetic XP and completes
the partial and final steps through the normal routes.

## Retained deck references during collection changes

The deck editor compares owned IDs exactly. On the baseline database,
an ID that differs only in letter case can still resolve to the same
Morty. Previously a donor could disappear from the collection while a
differently spelled ID remained in an inactive deck.

Before deleting donors, replacing a target ID or releasing a Morty, Node
checks the slots that will remain against the database's own ID comparison.
A conflicting reference returns HTTP 409 FAILED. The release preview uses
the same check. The player can correct the affected deck and retry. The
server preserves unrelated slots and does not guess which spelling to keep.
This is a save integrity rule for Node.

Run `node --test --test-name-pattern="deck integrity" test/evolution.test.js test/release.test.js test/trading.test.js`
from the server directory. The fixtures cover donor and target IDs, release
preview and confirmation, and [both sides of a trade](node-trading.md#incoming-and-outgoing-deck-references).
