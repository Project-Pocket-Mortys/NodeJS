# Dimension quest checkpoints

For durable quest completion, apply `migrations/012-dimensions.sql` to a disposable copy of the Node baseline. Node detects the table for item and completion requests. The migration adds an empty per-user progress table. Existing items and avatars are never bulk converted. Set PM_NODE_DIMENSIONS=quests-v1 to require the table, enforce the room entry levels and enable the profile's registration and avatar shop rules. Campaign growth is optional.

The [Android callback analysis](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/dimension-progress-native.md) and [quest data](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/dimension-progress-data.md) establish the request shapes and shipped objectives. The [isolated PHP implementation](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/dimension-progress.md) supplies the inferred avatar mapping and replacement eligibility rules.

| World | Trainer level | Item callbacks in order | First completion |
| --- | --- | --- | --- |
| 5 Anime | 5 | ItemDragonsTear, ItemDragonsSweat | AvatarFrank |
| 6 Anatomy Park | 10 | None | AvatarDrXenonBloom |
| 7 Froopyland | 15 | ItemSentientSwitchblade, ItemWristMountedMatterScanner | AvatarBethTheDestroyer |

Use JSON POST with a string session_id. Android sends integer dimension numbers. Outside quests-v1 the server also accepts the original single-digit strings from "1" through "7".

* /session/dimensions/query returns seven ownership flags. /session/dimensions/buy accepts dimension_to_buy_id and returns PLAYER_ALREADY_OWNS_DIMENSION without charging.
* /session/dimensions/check-if-dimension-ftue-rewards-dispensed accepts dimension_id and returns the Boolean hasFTUERewardsBeenDispensed. Worlds 1 through 4 return false.
* /session/dispense-item accepts and echoes item_id. This profile recognizes the four documented quest items only. Previously owned items can restore consecutive steps. Replays never increase an existing stack or replace a consumed grant.
* /session/dimensions/dispense-dimension-ftue-rewards accepts dimension_id. Only this request records completion. Check the room, WORLD state, trainer level, absence of active battles and ordered progress under the account lock. The rewards array contains one AVATAR grant or is empty on replay or prior ownership. The selected avatar stays unchanged. No SSE event is required.
* /session/player-details exposes the resulting items and avatars. Malformed or ambiguous ownership records reject the mutation. A completion failure rolls back the avatar write.

Run `node --test test/dimensions.test.js` from pocket_mortys_nodejs with Docker running. The isolated MariaDB fixtures exercise all worlds, duplicate requests, wrong levels and rooms, saves, concurrent completion, foreign accounts and rollback. See the world 5, 6 and 7 device checks below. The server has no independent evidence of Android-only dialogue or navigation steps, particularly in world 6.

## Room changes during entry

With `quests-v1`, room selection skips blank, zero and null disconnect
markers. It also skips room IDs that identify multiple rows under the
database collation. A trainer can meet the advertised minimum even when
no usable room exists. The disposable Moving Mortys first-stop check
uses the same selection rule.

The join write checks the saved trainer level and rechecks the chosen
room ID, world, zone, UDP host and port. If a room changes between lookup
and that write, the request returns HTTP 409 before changing the player's
room or sending join notifications. No eligible room at lookup returns
HTTP 400 with `NO_ROOM_FOUND`. The default profile retains its existing
room selection behavior.

Run `node --test --test-name-pattern="quest transfer|disconnected room IDs" test/dimensions.test.js test/moving.test.js`.
The HTTP tests change the route after lookup, check the saved location
and wallet, then restore the target and retry. The hunt test supplies
only ambiguous or disconnected rooms in world 2 and verifies admission
in world 1 instead.

## Saved rooms at quest checkpoints

A valid room at join time can become stale before an item or reward
request. While holding the account lock, the tracked item handler, first
reward grant and Anatomy Park battle entry now require one connected
room matching the saved identifier exactly. The lookup shares the
join-room filter with Moving Mortys. A case-insensitive match alone
cannot start a Park battle. The original untracked item path remains
unchanged.

Run `node --test --test-name-pattern="disconnected room cannot grant|Park entry requires" test/dimensions.test.js test/park.test.js`.
The HTTP tests stage disconnected room identifiers in worlds 5, 6 and
7. Each new grant must return 409 without adding stock, an avatar or a
completion flag. Repairing the room allows a single grant. A later
retry after disconnect still returns an empty rewards list. The Park
test checks a case mismatch and a disconnect, then restores the exact
room, waits for the private start frame and retreats without a win.
These are replacement-server checks on disposable accounts.

### Room conflict during a grant

The baseline schema allows duplicate room IDs under its case-insensitive
collation. Locking the account and the original room row still allows
a concurrent insert. In the isolated Froopyland tests a second connection
inserted ROOM in world 1 after the scanner or completion write for room
in world 7. Both requests previously returned 200.

Tracked item grants and first-visit rewards now recheck the saved room
after their writes. A conflict visible to this final read returns HTTP
409 `FAILED`. The grant transaction rolls back inventory, avatar ownership,
progress and any completion receipt. The independent room edit remains.
This check cannot prevent a later room edit. An already completed visit
still acknowledges retries with an empty rewards array. The legacy item
path without a checkpoint table remains unchanged.

Run `node --test --test-name-pattern="late room conflict" test/baseline-dimensions.test.js test/dimensions.test.js`
from pocket_mortys_nodejs. Repair the room and retry twice. Concurrent
scanner requests both acknowledge one stored scanner. Concurrent completion
requests return one Beth award in total. The unmigrated Anatomy Park
case also rolls back its avatar and grants Dr. Xenon Bloom once on retry.

Anatomy Park also repeats its room check after preparing a battle and
before committing the encounter. Run `node --test --test-name-pattern="park checkpoints" test/park.test.js`.
After a stage-one win, reconnect and replay, a second connection inserts
PARK in world 1 while the server prepares stage two for park in world 6.
Both the enrolled trainer and the legacy trainer previously received 200.
The conflicting start now returns 409. The prior encounter rows and first
win remain unchanged, no live battle remains, and neither the trainer nor
the observer receives a start frame. Removing the conflicting row allows
stages two and three to finish and the separate avatar claim to pay once.
These tests use the synthetic teams on a disposable server.

## Baseline rewards and migration

The default server now authenticates dimension ownership and reward
requests. Android 2.41.0 reads `hasFTUERewardsBeenDispensed` at
`0x17aa790`. The old `dispensed` field and fixed world answers could
not establish a trainer's reward history. The server checks completion
separately from avatar ownership because Android can import avatars.

Without migration 012, Node has no independent completion record.
The status check returns false, so the client may start the dialogue
again. On an explicit completion request, Node checks the room, state,
trainer level, battle status and positive stock for the required items.
It saves the avatar under the account lock and returns an empty rewards
array if already owned. This is a compatibility policy. The baseline
cannot prove item order or prior local dialogue. In particular, the
Anatomy Park grant does not establish that any custom battle was won.

With migration 012, ordered checkpoints and durable status work without
a growth profile. Existing quest items can restore steps when the player
makes a request. A player who previously received or imported a reward
must still complete the quest to set its flag. Retrying a completed
request returns an empty array and keeps the avatar selection intact.

Run `node --test test/baseline-dimensions.test.js` in the server directory.
The tests use the baseline schema, then apply migration 012 to existing
accounts. They cover races, unauthorized requests, grants in all three
worlds, prior avatar import, upgrade from legacy stock and a fresh login.
Unity dialogue and the empty reward screen remain device checks.

## Older saves with both quest items

With migration 012, a successful item callback records every consecutive
step supported by the locked inventory, even when the callback names the
first item. Previously, replaying the first callback left the second step
unrecorded. Removing the second stack then allowed another grant. The
response still echoes only the requested item. The server leaves existing
quantities unchanged and waits for the completion request to award the avatar.
This is a Node save recovery rule. Missing inventory from before the first
checkpoint cannot establish past ownership.

Run `node --test --test-name-pattern=legacy test/dimensions.test.js` in the
server directory. The Anime and Froopyland cases simulate removal of the
second stack, verify rejection of a repeat grant and check completion from
another room with a renewed session and a separate account.

## Quest items without migrations

The default /session/dispense-item handler accepts the four quest IDs in the table. The [Android request and callback trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/dimension-progress-native.md) identifies the two Anime and two Froopyland calls. The success callback at 0x17aad00 needs an item_id to continue. Restricting the fallback to these IDs is a local policy. The previous handler accepted arbitrary items, including shop stock.

The handler locks the account before checking inventory. It grants one copy when no row exists and echoes the same ID on retries with positive stock. A zero stack retains HTTP 409 ITEM_ALREADY_OWNED because the default schema has no independent record of consumption. Duplicate or malformed rows reject the write. A deleted row cannot be distinguished from a first request without checkpoint history. Apply migration 012 for ordered steps, room and level checks on item requests and durable completion.

Run `node --test --test-name-pattern="default quest" test/shop.test.js` from pocket_mortys_nodejs against the disposable baseline schema. The tests cover simultaneous grants, two accounts, retries, invalid sessions, consumed and duplicate rows, and denied non-quest items without wallet changes.

## Avatar ownership and selection

On the baseline schema and in both isolated profiles, POST /session/player-avatar/buy and /session/player-avatar/set-active accept session_id and player_avatar_id. Both share an account lock and the same ownership reader as dimension grants. Corrupt JSON, repeated IDs or multiple inventory rows reject the operation without replacing the save. Existing ownership lists are preserved. All imports use the checks below. New registration validation remains specific to campaign growth and dimension quests.

* Buy appends a new catalog ID once, selects it and returns absolute coins and coupons, coins_deducted 0 and the existing AVATAR result. No external payment is involved. Repeating a grant retains one copy. A failed selection rolls back the new ownership entry.
* Set-active requires prior ownership and returns success true. Unknown catalog IDs return PLAYER_AVATAR_ID_INVALID. An unowned selection returns PLAYER_AVATAR_NOT_OWNED.
* Pending a policy decision, the quests-v1 fixture blocks a new shop grant for the three rewards above with INVALID_PLAYER_AVATAR. Existing owners may select them. This safeguard is local policy. The client may still present these as free selections. Ownership does not complete the quest and completing it does not change the selected avatar.

### Baseline avatar verification

Run `node --test test/baseline-avatars.test.js` from pocket_mortys_nodejs.
No migration or profile switch is required. The fixture races two imports
against a free avatar purchase, verifies the exact acknowledgement array,
checks both balances and reloads the selected avatar. It also checks
session isolation, unowned selections and malformed ownership lists.
The baseline keeps the existing zero-cost policy for catalog avatars.
The three quest rewards remain restricted in the quests-v1 shop only.
Importing an avatar supplies no evidence of completing a quest. See the
interactive campaign check below for the Unity selection menu.

### Standalone dimension quests

Run `node --test test/standalone-quests.test.js` from pocket_mortys_nodejs with Docker running. The fixture applies only migration 012 twice to the baseline schema. It enables quests-v1 and leaves campaign growth off. This lets developers test first visits without changing the starter, trainer XP or battles.

The test registers a trainer, sets level 5, signs in through HTTP and SSE and enters Anime. Frank cannot be bought or selected before ownership. After the two quest items, the test races completion against a single-player avatar import. Both grants must survive. Selection, the Android completion Boolean and wallet balances persist through a second login. With both profiles off, the original completion handlers return fixed responses and do not save first visits.

### Registration and single-player imports

With campaign growth or dimension quests enabled, POST `/user/register` requires a nonempty array of distinct catalog IDs in `player_avatar_ids`. The first ID becomes active. Malformed lists return HTTP 400 `PLAYER_AVATAR_IDS_INVALID` before account creation. The [Android bootstrap capture](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/account-bootstrap.md) shows AvatarRickDefault. The native constructor also supports several avatars.

POST `/session/player-avatar/migrate` takes `session_id` and `player_avatar_ids`. The account lock protects the merge with shop and quest grants. It leaves the active avatar, balances and quest checkpoints unchanged. For example, importing AvatarRickKarate returns the following JSON array, including on retry.

```json
[{"player_avatar_id":"AvatarRickKarate"}]
```

Node acknowledges all requested IDs to allow recovery after a lost response. Empty or oversized lists return HTTP 400 `PLAYER_AVATAR_IDS_LENGTH`. Other invalid lists return HTTP 400 `PLAYER_AVATAR_IDS_INVALID`. These validation and replay rules are local choices. The catalog has 202 distinct IDs. The server trusts the client's single-player ownership for catalog imports, including prior ownership of quest avatars. A new shop grant still obeys the separate quest policy. The original server's eligibility checks are unknown.

Run `node --test test/growth.test.js test/dimensions.test.js` from pocket_mortys_nodejs. The shop preview rehearsal also imports an avatar, reconnects, retries and selects it before the three quest checks.

### Android 2.41.0 evidence

REA 6.8.0 in default WSL verified ARM64 libil2cpp.so SHA-256 ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326. The targeted Ghidra export uses native RVAs. Reproduce from the PHP research checkout under Bash with the Android library and dumper output available.

```bash
bash tools/research/ghidra-targeted.sh "$PWD/.research/ghidra-node-avatars.json" 'NetworkPlayerAPI\$\$(BuyAvatar|UseAvatar|Register)|NetworkPlayerAPI.*<(BuyAvatar|UseAvatar)>b__0|MPSalesmanRickCustomization(State|UI).*\$\$.*|MPPlayerAvatarDefs\$\$.*|MPPlayerData\$\$.*Avatar.*'
```

* MPRegisterUsernameState.Register at RVA `0x15d9410` reads PlayerDefs.AvatarID. NetworkPlayerAPI.Register at `0x17a20c8` takes GetSPAvatarsToMigrate, removes the selected ID and inserts it first. GetSPAvatarsToMigrate at `0x17a2310` filters against multiplayer IDs and existing multiplayer ownership using predicates at `0x17aa1c8` and `0x17aa22c`.
* NetworkPlayerAPI.MigrateSPAvatars at `0x17a5338` skips an empty migration. Anonymous type 45 carries session_id and player_avatar_ids. The callback at `0x17aa068` uses ParseHTTPResponse with eMigrateSPAvatarsError and an array of dictionaries, then calls MPPlayerData.SetAvatars at `0x1590c7c` with clearing disabled. The reader uses player_avatar_id. For the same Ghidra command above, use method filter `MPRegisterUsernameState.*|NetworkPlayerAPI.*(Register|MigrateSPAvatars|GetSPAvatarsToMigrate).*|MPPlayerData.*SetAvatars` and a separate output file.
* NetworkPlayerAPI.BuyAvatar at 0x17a4ee8 and UseAvatar at 0x17a5110 construct anonymous type 44. The managed BuyAvatarResponse has coins, coupons and result at offsets 0x10, 0x14 and 0x18. The callback at 0x17a9a70 reads avatar and currency data. The managed enums eBuyAvatarError and eUseAvatarError supply the error names.
* MPSalesmanRickCustomizationUI.AddCell at 0x15e1d28 checks local council eligibility, ownership and cost. A zero cost can produce cell state OWNED even without multiplayer ownership. UIUseHandler at 0x15e111c calls BuyAvatar when the multiplayer list lacks the ID and UseAvatar otherwise. A zero-cost row alone does not prove visibility. The server has no independent local council progress and preserves Node's free selection policy for ordinary catalog IDs.
* UnityPy identified PlayerAvatarInfo at offset 1161848, length 52985 in the pinned uncompressed Android mpdata. All 202 entries specify coins and zero cost. The exporter verifies both SHA-256 digests before reading IDs. No campaign prices are merged.

From pocket_mortys_nodejs run `node tools/export-avatars.js` to compare the catalog or append `--write` to regenerate it. Run `node tools/android-server.js --check --shop-preview` to exercise the grant, selection, profile reload and replay sequence. After a level-10 rejection in world 7, the launcher sets the disposable trainer to level 14 with 10,499 XP. The first quest item must still fail. The trainer returns to world 1 and beats a room bot with one fixture Mr. Meeseeks per opponent. The winning turn must supply the level-15 snapshot with the earned XP and bounds 10,500 through 12,000. A replay must fail. After a stream reconnect the profile must match that snapshot before the trainer can complete Froopyland and select the reward. Adding --emulator as described in [Android bootstrap](node-android-bootstrap.md) carries those requests through the shell. The shell alone does not exercise Unity menus or quest dialogue.


## Quest eligibility from trainer victories

Run `node --test --test-name-pattern="bot XP unlocks" test/growth.test.js` from pocket_mortys_nodejs. These disposable trainers use the following fixtures.

| World | Starting level | Starting XP | XP after win | New level | Next threshold |
| --- | --- | --- | --- | --- | --- |
| Anime | 4 | 999 | 1,001 | 5 | 1,500 |
| Anatomy Park | 9 | 4,499 | 4,501 | 10 | 5,500 |
| Froopyland | 14 | 10,499 | 10,501 | 15 | 12,000 |

Each test checks rejection before the win and verifies that the failed attempt leaves no progress row. A level-5 starter defeats a level-1 MortyDefault using AttackOutburst. The two trainer XP must appear in the battle result, MariaDB and the reloaded profile. Each ordered quest must then award its avatar once. These short tests stage the starting XP and room locations.

## From registration to Froopyland

Run `node --test test/trainer-journey.js` from pocket_mortys_nodejs with Docker running. This separate test can take several minutes. It creates seven room definitions in temporary MariaDB, registers one account and opens the SSE path and token returned by login on the loopback server. The first session must have a level-1 trainer at zero XP and the level-5 starter at 125 XP.

The trainer fights generated bots using AttackOutburst and visits the healing endpoint between battles. The test supplies the bot coordinates in the server's in-memory position map because this fixture has no UDP listener. It uses the real room, battle, quest and profile routes. It never writes trainer levels, XP, inventory or opponent stats. Rooms populate on first visit. The test chooses the highest-level bot, favors smaller teams on ties and rotates after a defeat or retreat. The test leaves the starter's attack selection unchanged.

Each join checks the world against the current session:start player_level bounds. The trainer fights in world 1 until level 5, world 2 until level 10 and world 6 until level 15. At each threshold the test signs in again, compares the session level with the saved profile, then visits Anime, Anatomy Park or Froopyland, submits the ordered items and claims the avatar. A final login must preserve the trainer and starter XP, four items, three completion flags and three unique avatars. Repeating the claims must return empty rewards. The final database check reconciles both XP totals against all recorded bot awards.

Room rosters, combat rolls and battle counts vary. The run stops after 20 consecutive unsuccessful encounters, 5,000 attempts or ten minutes. These limits apply to the test only. Unity movement, attack prompts and quest dialogue still need in-game verification.

A run following the advertised world limits finished in 277 seconds. Anime unlocked at 1,003 XP after 154 victories, Anatomy Park at 4,505 XP after 387 and Froopyland at 10,526 XP after 610. The trainer had eight unsuccessful encounters. The earlier route entered worlds 2, 3 and 4 below the minimum levels in the login payload. Its battle counts do not describe this route.

The long journey conservatively stays inside both bounds.

## Room eligibility

With `PM_NODE_DIMENSIONS=quests-v1`, `POST /session/join-room` checks the saved trainer level in the room update. Worlds 1 through 7 require levels 1, 5, 15, 30, 5, 10 and 15 respectively. The same table supplies the login payload and quest checks. All seven dimensions are owned in this mode. The server uses the destination room's world and ignores any request level. A failed minimum check returns HTTP 409 with `{"success":false}` before changing the room, UDP registration or SSE audience. An unlisted world returns HTTP 400 with `NO_ROOM_FOUND`. The default mode retains its prior behavior.

This is a replacement server rule based on the existing Node thresholds and the Android selector below. Original rejection codes are unknown. The standard tests in `test/dimensions.test.js` exercise each minimum and the preceding level. The two-player stream case in `test/wild.test.js` checks the old room still delivers emotes without a false departure.

## World selection above level 50

Node advertises a maximum of 50 for every world. Campaign trainer progression permits level 100. Android 2.41.0 parses both bounds, but the world selector checks the minimum and ownership. The server preserves the advertised maximum and does not enforce it on entry. A rejection based on the advertised maximum would strand high-level accounts.

### Android evidence

The ARM64 libil2cpp.so SHA-256 is `ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`. Addresses below are native RVAs. From the PHP research checkout in default WSL with the extracted Android split, dumper mappings and Ghidra project prepared, repeat the REA 6.8.0 inspection and targeted export.

```bash
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json
bash tools/research/ghidra-targeted.sh /tmp/node-world-levels.json 'MPWorldDefs.*|MPWorldSelectUI.*|DimensionOverviewButton.*|MPPlayerData.*Level.*|MPWorldSelection.*'
```

| Method | ARM64 evidence |
| --- | --- |
| MPWorldDefs.SetUp | The dictionary lookups at `0x177810c` and `0x1778128` resolve through slots `0x2f8e0e8` and `0x2f8e0f8` to the dumper strings min and max respectively. The range constructor call is at `0x17781ac`. |
| Range&lt;int&gt; | The constructor stores both integers at `0x221cc2c`. The getters at `0x221cc3c` and `0x221cc4c` read minimum at offset 0x10 and maximum at 0x14. |
| MPWorldSelectUI.SetCurrentWorldId and SetUp | On the normal path, `0x1651c18` loads the minimum and `0x1651c1c` stores it at 0xa8. SetUp stores the supplied trainer level at 0xac at `0x165105c`. |
| SetupDimensionButtons and IsPlayerLevelHighEnough | The button comparison at `0x1651e6c` sets the lock below the minimum. At `0x1652e38` the predicate reads both adjacent fields and returns trainer level greater than or equal to the minimum. |
| MainMenuBtnPressedHandler | For selection, `0x16531f4?0x16531fc` branches away below the minimum. The ownership check at `0x1653204` precedes dispatch to WorldSelectedEvent at `0x1653228`. |

This establishes the selector's comparison given its inputs. Other screens, upstream level conversion and original server restrictions remain unverified.

### Node regression

From `pocket_mortys_nodejs` run `node --test --test-name-pattern="world selection" test/growth.test.js`. The isolated fixtures start one XP below levels 51 and 100. A bot win adds two XP at level 50 and one at level 99 due to the campaign cap. The tests verify the battle snapshot, rejected replay, persisted XP, fresh login SSE, player details, ownership and seven HTTP room joins per account.

To finish Android verification, use isolated level 51 and 100 accounts. Check the displayed trainer level, select each owned world, confirm the room loads and repeat after reconnecting. Record any failure before changing the advertised maximum or join checks.

## Anatomy Park custom battle research

Android 2.41.0 ARM64, Unity 2022.3.62f2, metadata 31. REA 6.8.0 inspected libil2cpp.so with SHA-256 `ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`. Targeted Ghidra 12.1.4 output uses native RVAs below.

| Method | RVA | Observation |
| --- | --- | --- |
| AnatomyParkFTUEManager StartFTUEPart3, Part6 and Part8 coroutine MoveNext | 0x163237c, 0x1633498, 0x1634450 | Calls SendInviteCustomBattle with AnatomyParkFTUE1, AnatomyParkFTUE2 and AnatomyParkFTUE3 respectively |
| NetworkBattleInviteAPI.SendInviteCustomBattle | 0x178bc48 | POST /session/battle-custom-battle uses anonymous type 8 with battle_config_id and session_id. The old Node handler required dimension_id. |
| SendInviteCustomBattle callback | 0x178d17c | Parses HTTP error state. No roster parsed from HTTP success. |
| NetworkBattleAPI.BattleStartHandler | 0x1788674 | PvCB selects MPOpponentData, ordinary metadata and opponent type 8. MPBattleOpponent.IsCustomBattle at 0x15747a0 checks 8. |
| MPOpponentMortyData.SetFromDict | 0x158cb1c | Reads custom_morty_name_localisation_id into member offset 0x60. |
| MPTextDefs.GetCustomMortyNameFromLocalisationId | 0x1777d34 | Splits on a vertical bar with one space on either side, expects three components and calls GetLocalizedString with page, third component as ID and second as tag. |

The Android 1011 text.assetbundle SHA-256 is `bbe4b3036a907354dd7cad8122c0f557491e3259b6f4f349eda27caa913bc7a8`. UnityPy 1.25.2 found six EN entries in DimensionFTUEQuests (eGooglePage 25), keyed ANATOMYPARK_DIMENSION_FTUE_DISEASEDMORTY1 through 6 with a label property. The inferred syntax is `DimensionFTUEQuests | label | ANATOMYPARK_DIMENSION_FTUE_DISEASEDMORTY1`. These are display labels. The bundle does not establish the species mapping or which labels belong to each battle.

From the PHP reference checkout with the existing Android extraction and method map, run in default WSL. Keep generated output outside tracked files.

```bash
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json
bash tools/research/ghidra-targeted.sh /tmp/park.json '.*(SendInviteCustomBattle|IsCustomBattle|AnatomyParkFTUEManager|GetCustomMortyNameFromLocalisationId|MPOpponentMortyData.*SetFromDict|BattleStartHandler).*'
```

From the Node server folder run `node tools/android-server.js --check --shop-preview --events --trading`. Append `--emulator $adb emulator-5616` for the disposable emulator shell transport. The automated shop preview check injects synthetic Park teams during its world 6 visit.

The test pairs labels in numerical order with MortyBacterium and MortyMutantFlu at the lead's level. It spends six staged Meeseeks Boxes, rejects capture, stale results and concurrent starts, checks unchanged XP, collection and wallets, and verifies that completion still requires the separate avatar callback. The encounter ledger and regular item-use counters apply. The test supplies no trainer win credit, XP, dex progress or extra payout. These fixtures establish neither original balance nor Unity playback. Before enabling gameplay, resolve team selection, reward policy and how to reconcile an existing partial client save with an empty server history. The Unity checks below use the peer teams.

### Optional peer roster rehearsal

Use `--park-peer-fixture` on the disposable launcher to try the three teams
described in [RE Online's pinned Park notes](https://github.com/molnarnoah/Pocket-Mortys-RE-Online/blob/f7b2a96aaaa134555790ff053660d2599c624de4/src/routes/pm.ts#L1565-L1598).
Keep this separate from `--park-fixture`, which retains its two opponents
per stage. The ordinary server has neither roster enabled.

| Invitation | Species in encounter order | Android label suffix | Level relative to best party member |
| --- | --- | --- | --- |
| AnatomyParkFTUE1 | Flu | 1 | -1 |
| AnatomyParkFTUE2 | Default, Hobo | 2, 3 | -1, -1 |
| AnatomyParkFTUE3 | Shadow, Blob, Pale | 4, 6, 5 | 0, -1, -1 |

UnityPy inspection of the Android 1011 text bundle identified suffixes
1 through 6 as Hepatitis A, Gonorrhea, Hepatitis C, Tuberculosis, Bubonic
Plague and E. Coli in the English label fields. That ordering puts Blob
before Pale under the peer mapping. Android confirms the labels only.
The peer attributes species choices to video observations, explicitly
guesses Default and infers scaling from a level-81 party. The rehearsal
uses the highest level in the locked active deck, including reserves,
and clamps results to levels 1 through 100. Requests cannot supply teams.
The existing checkpoint and avatar rules apply without extra rewards.

From the server folder, with Docker and the Android assets available, run

```sh
node --test test/park.test.js test/park-peer.test.js
node tools/android-server.js --check --shop-preview --park-peer-fixture --events --emulator "$adb" emulator-5616
```

The tests check opening attacks at all 100 levels and a level-5 lead with
a level-81 reserve. The emulator shell check exercises HTTP and SSE, an
interrupted invitation, six Meeseeks knockouts, reconnects, three stored
wins and the separate first-visit award. The device run below verifies the peer team labels. Original sprite
matches, ordinary combat balance and old partial quest saves remain open.

### Ordinary attacks, defeat and replay

Run `node --test --test-name-pattern=ordinary test/park-peer.test.js`
from the server directory. The HTTP test opens a fresh private SSE stream
for each invitation and uses Outburst and forced switches. A level-5 starter
wins the first battle, carries damage into the second and faints. Player
details must show the HP and AP changes. Stage three and the avatar claim
remain locked, while the first victory stays recorded.

After healing, the test adds three level-5 MortyDefault reserves through the
storage helper and selects the party through deck edit. The trainer wins
stage two, heals and finishes stage three with a forced switch. Each terminal
turn must match its MariaDB outcome and turn count. A late move cannot
advance the quest. Only the first claim returns AvatarDrXenonBloom.

The test seeds trainer level 10 and world 6, fixes random draws at their
midpoint and uses the optional peer teams. It exercises Node combat and
checkpoint recovery. Original roster selection, difficulty and forced
switch presentation in Unity remain open.

### Interactive Park rehearsal

The isolated launcher accepts `--park-fixture` for a disposable test account
with a fresh local quest history. Use the [Android setup](node-android-bootstrap.md)
and append the flag to the interactive launch command. For example, with
an idle fixture port and the test emulator already configured, run

```powershell
node tools/android-server.js --emulator $adb emulator-5616 --route-app --shop-preview --park-fixture
```

The optional shop preview starts a new trainer at level 10. Without it,
reach level 10 through normal play. The Park switch supplies no items,
currency or client progress. Verify that the three invitations in world
6 each open a battle, the six localized names render, a loss permits a
retry and the separate final request awards Dr Xenon Bloom once. A
partial client save may request a later stage before the test database
has the earlier wins. No automatic save conversion is performed.

Without teams, the server rejects a valid stage with HTTP 409 FAILED.
A dimension ID alone or an unknown stage returns HTTP 400 BAD_REQUEST.
These are local error choices. The Android 2.41.0 ARM64 metadata lists
FAILED as value 11 of eSendInviteError (type 472). No private start frame
or successful admission is generated for a disabled battle.

Run `node --test test/park.test.js test/baseline-dimensions.test.js`.
The attack test supplies a level-10 trainer, a level-5 starter and 6,000
synthetic coins. Enemy IVs of 8 and fixed midpoint combat draws cause an initial loss.
The test heals, buys Serums, then clears all three teams using Outburst
and in-battle healing. It checks AP, stock, wallet, XP and one avatar
award. This is a server rehearsal. Native dialogue, visual presentation
and the original enemy rosters remain unverified.

### Anatomy Park recovery in the isolated checks

The same Android build restores three local flags. MPAnatomyParkFTUEInfo's constructor at RVA 0x15e4198 reads MultiplayerSaveData offsets 0xe6, 0xe7 and 0xe8 for completed parts 3, 6 and 9. They populate the runtime flags at 0x14 through 0x17, 0x18 through 0x1a and 0x1b through 0x1c respectively. ResetFTUE at 0x15e4968 clears runtime state and calls ResetAnatomyParkFTUE at 0x1499510. SetUpToFTUEPart8 at 0x15e49c4 saves the first two flags and clears the third. PlayNextFTUE at 0x162fcd8 can clear paired flags after a lockout at the healing centre. To reproduce, include `MPAnatomyParkFTUEInfo|ResetAnatomyParkFTUE` in the Ghidra method alternatives above.

The server has no verified way to read those local flags. In the disposable check, migration 016 creates an empty park_wins table with unique first victories per account and stage. The account lock serializes admission, victory and the separate first-visit reward request. Each victory commits with the last turn, its item debit and encounter outcome. Retreat, loss and disconnect do not advance the stage. A local reset can replay an earlier stage before the avatar claim. Replays retain the first victory and still spend any items used. The claim requires a win at each stage in order. Losses preserve earlier wins. Existing completed visits return the usual empty reward on retry even without win rows. This gate applies only to world 6 with synthetic teams loaded.

The isolated park stages now accept older saves without trainer or
fighter growth records. Admission still requires level 10, world 6,
WORLD state, a living party and a valid stage. An inconsistent trainer
record still rejects entry. The checkpoint and avatar award depend on
stage completion and do not change trainer or fighter XP. If the private
battle:start write fails, Node abandons the encounter, returns HTTP 409
and allows another attempt at the same stage. This is a replacement
recovery rule for the unpaid park invitation.

Run `node --test test/park.test.js` in the server folder. Both enrollment cases force a failed victory insert, verify rollback, reconnect, replay stage one, check isolation between two trainers and race two final claims. The isolated database loader applies the additive migration twice. The Android transport rehearsal disconnects before the first READY and reconnects after every win, comparing each stored battle ID against a committed WIN before the final award.

### Lost item and completion responses

Run `node --test test/dimension-restart.test.js` with Docker available.
The three-worker test uses the [Android callback order](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/dimension-progress-native.md)
and a disposable level-15 trainer. Two workers exit after MariaDB commits
and before Express sends the response.

* After the first Dragon's Tear, sign in again. The previous session fails
  authentication. Early completion, an item request in another world and
  a scanner request before the blade all fail. Repeating the Tear request
  in Anime succeeds without increasing its quantity.
* After the Anime completion, sign in again. The completion check is true
  and a repeat request returns an empty rewards array. The reloaded trainer
  still has the original avatar selected and can select Frank.
* Complete Anatomy Park and Froopyland, then sign in again. Verify all
  completion flags, one copy of each item and avatar, unchanged balances
  and Frank still selected. All three completion retries return no rewards.

This exercises the standard quests-v1 profile without the optional park
battle fixtures. The native dialogue and local save transitions remain
unverified against Node.

### Quest item confirmation after an interrupted commit

Android advances the [item callback](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/dimension-progress-native.md)
on a successful response. The Node reply acknowledges possession with
the requested item_id, including when the player repeats an earlier step.

If MariaDB loses the commit acknowledgement, Node discards the original
connection and locks the account again on a fresh connection. It checks
the session, owner and numeric inventory row, requires one unambiguous
positive stack and, on a tracked server, verifies that the checkpoint
reached the requested step or later. This confirms the state required
by the callback. It cannot identify which request originally granted an
existing item. Recovery performs no second grant and needs no new table.

A rollback without the required state, an unavailable confirmation read
or a replacement stack returns HTTP 500. The caller can repeat the same
item request after checking player details. On a baseline server without
012, only the inventory and account checks apply. Avatar completion uses
the separate receipt below.

The dimension tests below inject lost commit replies in both schemas.
They include existing stock with a rolled-back checkpoint and a replacement
row with the same item ID. The emulator shell check reconnects and repeats
each of the four grants before completion. It checks one copy per item,
a pending completion flag and unchanged balances. Unity dialogue remains
unverified.

### First-visit counts and lost commit replies

In the PHP research checkout, run this in default WSL with REA 6.8.0
and the prepared Android 2.41.0 ARM64 split. The Ghidra wrapper checks
the library SHA-256 before analysis.

```bash
bash tools/research/rea.sh --version && bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json > .research/rea-node-avatar-reward.json && bash tools/research/ghidra-targeted.sh "$PWD/.research/ghidra-node-avatar-reward.json" ".*(MPRewardData..(Cast|GetRewardDatasForDictArray|GetResultMessage)|DispenseFTUERewards|MPRewardUI..CreateRewardContent).*" > .research/ghidra-node-avatar-reward.log 2>&1
```

The DispenseFTUERewards callback at RVA 0x17aa8d0 passes the rewards
array to MPRewardData.GetRewardDatasForDictArray at 0x165ef50. It
separately checks AVATAR and player_avatar_id for ownership. Cast at
0x165e340 reads amount and amount_received into offsets 0x18 and 0x1c.
See [reward initialization](node-gacha.md#applying-a-pack-in-order).
Node now reports both counts as one for a newly stored avatar. An
existing owner or repeated completion still gets an empty array.
This describes the stored grant. The original count values remain unknown. Unity showed a Frank avatar
without a numerical quantity in the world 5 check below.

Optional MariaDB migration 027 follows 012. It adds a nullable, unique
completion_receipt to dimension_progress. Existing completions remain
null. A new completion writes its own UUID in the same transaction as
the avatar grant, including when an imported avatar already belongs
to the player. After a lost commit acknowledgement Node discards the
connection and locks that receipt on a new connection. Only a matching
user, dimension, avatar and completed status confirm the staged reply.
An unconfirmed result returns HTTP 500. Query the completion flag and
reload ownership before retrying. A response lost after commit still
requires the existing login recovery path. The receipt stays private.

From pocket_mortys_nodejs run

```sh
node --test test/dimensions.test.js test/baseline-dimensions.test.js test/dimension-restart.test.js
node tools/android-server.js --check --shop-preview --park-peer-fixture --emulator "$adb" emulator-5616
```

The database tests cover a commit, rollback, failed confirmation read
and migration replay over an existing completion. The transport check
uses isolated peer teams for Anatomy Park and checks all three grants,
selection, ownership, balances and empty retries.

## Quest progress during interrupted event battles

While a saved event battle reserves the party, tracked quest item grants
and first completions return the same 409 FAILED as a live fight. Checking
an existing completion still returns an empty reward list on replay.
Run `node --test test/event-inventory.test.js` in pocket_mortys_nodejs.
The world 5 cases verify rollback of the new checkpoint, no inventory
or avatar changes, and a single grant after shared boss defeat and retry.
The compatibility path without a checkpoint table is unchanged.


## Anime Dimension in Unity 2.41.0 (602)

Use the interactive Android bootstrap with `--route-app --shop-preview
--events --hunt-swap-stop --hunt-text-preview --trading --park-peer-fixture`
and a fresh disposable account. The English hunt preview was active on
the API 30 test device. No quest progress was seeded. Enter the portal
in Mortyland at trainer level 10 and select Anime Dimension (minimum 5).
Check the world through the unique room_ids row matching users.room_id.
The legacy users.world_id stayed at 1 even in the world 5 room.

1. Talk to Anime Rick, follow Elle northwest of the portal, cross east
   past Day Care and Salesman Rick's, then descend the city stairs and
   walk east to the witness. Follow Elle north. No checkpoint existed yet.
2. Approach the dragon marker and finish Elle's dialogue. Unity showed
   Dragon's Tear x1. MariaDB showed step 1 and one ItemDragonsTear.
3. Go west across the bridge to the purple Anime Citizen. Follow the
   paper marker northeast. During the conversation with Anime Rick
   after Frank's note, step 2 held one of each dragon item. Completion,
   avatar and receipt were still null.
4. Finish the dialogue and wait for Anime Rick to leave. Unity displayed
   the Frank avatar. The completion now had a timestamp, AvatarFrank
   and a receipt. Ownership contained AvatarRickDefault and AvatarFrank.
   The active avatar stayed AvatarRickDefault with 1,000 coins and five
   coupons. Both items remained at one each.
5. Force-stop the test client, rearm the offline probe and launch again
   without clearing data. Multiplayer returned to the world 5 portal.
   After the running tutorial, no Anime Rick introduction or quest
   marker reappeared. The same completion timestamp, receipt, avatar
   list, balances and item counts survived login. This checks a returning
   local save. A fresh installation still needs a separate check.

| Local screenshot | SHA-256 |
| --- | --- |
| Tear quantity | `822e62bbabf4458cb9009ba64a84814ab419d797328494674f71174dee6de7f6` |
| Dialogue at step 2 | `86e7722adde03a00405d0ba9b27bba84cc1488b848eab78c3f992f1999d3cfaa` |
| Frank grant | `5acec456e50975047734b2b53154583453997ac7e9bcdb90216a6be07ee2a916` |
| Use Frank | `238bf2e3aeb3762bc77f4e0f4cd033580f99989fc090da507e00d32ce6d23739` |
| Active Frank | `608b53573246c02d86777361f752e68a16f8fef0a45bf9acadf3d9105685d074` |
| Cold return | `482d2eade6e08a9cad28da7e270fde6de97d085235ca96fff9d87b9581f87782` |

After the cold return, open Salesman Rick's from the Morty Pad. Choose
Customize, scroll to Frank and press Use. POST /session/player-avatar/set-active
returned 200 without a purchase. Unity marked Frank active and rendered his
world sprite. Only the selection changed in MariaDB. The menu also marked
Beth the Destroyer and Dr. Xenon Bloom owned while the database held only
Rick and Frank. The menu checkmarks alone do not prove ownership.

## Haunted Liver in Unity 2.41.0 (602)

Continue with the same trainer, Frank active and the peer Park fixture.
Enter world 6, walk through the central turnstiles and follow the marker
west around the tables and north through the Haunted Liver arch.
The custom battle invitation and ready requests returned 200. Against
a single level-100 starter, Unity displayed level-99 Hepatitis A Morty
with 261 HP. The injured starter lost after two turns. The ledger recorded
LOSE with no Park win. The client returned to the Healing Center with
zero HP. Interact with Surgeon Rick and choose Heal. POST /session/heal
restored 232 HP and both moves to full AP.

The original Node fixture omitted opponent.username. Android 1011 English
TextDefs BATTLE_START_TRAINER and MP_BATTLE_FINISHED_TRAINER_LOST each
have one name placeholder. Unity left it blank in both messages.
The fixture now supplies Anatomy Park as the team name. This English
display choice is local to PvCB and does not establish an original
trainer identity or avatar. Individual names still use shipped labels.

After restoring the disposable account to a fresh fixture with the same
options and a new world 6 room, Unity replayed Rick's introduction.
The retry showed ?You are challenged by Anatomy Park!? and the name in
the HUD. The opponent portrait was still a white rectangle. A second
defeat message has not been checked with the new label. Two Unleash
attacks defeated the level-99 opponent. Unity returned to Dr. Xenon
Bloom's dialogue. MariaDB recorded one stage 1 win, no dimension 6
completion and no new avatar. The wallet and Frank selection were intact.
The next two encounters are documented below.

| Local screenshot | SHA-256 |
| --- | --- |
| First opponent | `bee6dc1a180e7bcb65fc240be15786eae018b7eb9b3df970b12a61c8fb76d802` |
| Blank defeat message | `1757453e114f8da9d749d6c3d415a6662758eeaeb90505cb0be69d80b16be975` |
| Retry introduction | `fc06c1acc7aab7f3e71bd021966b41a4dada32e6af0dd8c1225af6e16e07be2c` |
| Knockout | `143dc6cb279f7583dff23019fc49e27bec15894110cc9fde94005d7ec6a86791` |
| After victory | `edc0d087b5c41e4612855bfd96f906e9f418bcfcbf2b75baf65eab93c3420f5e` |

## Alveoli Forest and Intestine Ride in Unity 2.41.0 (602)

After clearing Haunted Liver, finish the dialogue and follow Dr. Xenon
Bloom north past Swap Stop to the Alveoli Forest fence. For this check,
add five ItemMrMeeseek to the disposable account after the first win,
before the next invitation. Leave the starter at 9 HP. In the battle,
choose Item, Mr. Meeseeks Box and Use once per opponent. After stage 2,
go east past Morty Labs to the Intestine Ride and speak to Bloom again.

| Stage | English name | Level | HP at entry | Boxes after use | Saved wins |
| --- | --- | --- | --- | --- | --- |
| 2 | Gonorrhea Morty | 99 | 229 | 4 | 1 |
| 2 | Hepatitis C Morty | 99 | 281 | 3 | 2 |
| 3 | Tuberculosis Morty | 100 | 232 | 2 | 2 |
| 3 | E. Coli Morty | 99 | 245 | 1 | 2 |
| 3 | Bubonic Plague Morty | 99 | 318 | 0 | 3 |

HP reflects this run's generated stats. The order verifies that the
replacement roster renders in Unity. It cannot establish original teams
or combat balance. After the third victory the account still had only
Rick and Frank, with Frank active. No world 6 completion existed.
Bloom directed the player to Pirates of the Pancreas. The peer Park
test checks the debit, presence of the win for that battle and absence
of completion after every turn. Run from pocket_mortys_nodejs with Docker.

```sh
node --test test/park-peer.test.js test/park.test.js
```

| Local screenshot | SHA-256 |
| --- | --- |
| park2a | `b2d35ebbd3953bdb7434f7050c735ace03fa233b29bb5e8785818213c251ff0a` |
| park2b | `6023363e3133b06c480c9a9eda4b98e394c10aa69bf84e3121b6681f09e50679` |
| park3a | `e564de2f057a82a515f0def8328c481589cea9deba7d4ed7c23f6359bf42fd53` |
| park3b | `8bd4147f49f101975a2ec99329ee769377b735315909419ee7f8ccac5dea0937` |
| park3c | `139527955079bdffc6a288c13dfdd8645571a94d710987f7f7231c6ec1d23762` |
| park-rejoin | `04408606ed684c597613a1f4155361edd10c95d1a79b025584dc44c301573662` |
| park-bloom | `12be5964db331b9e7ee60cc81077f9b021e0dda834abfb21624b1cae9cc3f161` |

### Cold return before the Park reward

After stage 3, heal at Surgeon Rick and restart the app without clearing
local data. On the same device and account, Multiplayer loaded world 6,
checked the reward flag and resumed Bloom's post-battle dialogue at the
portal. All three wins remained. No replay of the fight was required.

Go through the turnstiles, east along the park sign, then north toward
Morty Labs. Take the stairs south immediately west of the orange building.
Go east past the Colon Log Ride sign to the pirate entrance. Talk to
Bloom and finish Rick's dialogue. Unity sent one POST to
/session/dimensions/dispense-dimension-ftue-rewards (200), then refreshed
player details. The screen showed the Dr. Xenon Bloom avatar. The world 6
row held step 0, a completion timestamp, AvatarDrXenonBloom and a receipt.
Battle progress lives in park_wins, independently of the item step.

After Continue, a separate HTTP check on that session returned
`{"hasFTUERewardsBeenDispensed":true}`. Reposting dimension_id 6 returned
`{"rewards":[]}`. The receipt and timestamp stayed unchanged, ownership
held one Bloom, Frank remained selected, and balances stayed at 1,000
coins and five coupons. This verifies same-device recovery and an HTTP
retry. A new installation with no local flags remains untested.


## Froopyland in Unity 2.41.0 (602)

Continue the disposable Park run. Stage the trainer at level 14 with
10,499 XP and bounds 9,100 to 10,500 as in tools/room-avatars.js.
Leave the level-100 starter and the two completed quests in place.
After login, selecting Froopyland showed a disabled Teleport button
and a level-15 requirement. Return to Mortyland and walk north.

For this run the host read /session/room-details and posted the
one-member team's bot_id with session_id to /session/battle-bot on
the isolated listener. A [later Froopyland fight](node-bots.md#android-trainer-win-in-froopyland)
verified the roaming sprite and Battle button separately. Unity received the live invitation result and
played the battle. Choose Attack and Outburst. Against level-3 Spooky
Morty the ledger recorded 7 trainer XP and zero starter XP. Unity
displayed level 15. MariaDB held 10,506 XP with bounds 10,500 to 12,000.
Without signing out, return to the portal, dismiss Rick's dialogue
and select Froopyland. Teleport was enabled and the room resolved to 7.

### Reproduce the seven scans

At the portal, follow Beth's dialogue. Each /session/dispense-item
returned 200. Unity showed one Sentient Switchblade, then one
Wrist-Mounted Scanner. Step advanced from 1 to 2 and the tracker
opened at 0/7. The table gives one working route. Player positions
are the placement pair from /session/room-details while the choice
was visible. Face the object, press A, select SCAN and dismiss the
dialogue. Each interaction added one to the tracker.

| Count | Map object | Player position | Face |
| --- | --- | --- | --- |
| 1 | FTUE_Flower_02 | 89, 74 | North |
| 2 | FTUE_Bush_02 | 55, 78 | North |
| 3 | FTUE_Tree_01 | 38, 59 | East |
| 4 | FTUE_BonePile | 31, 28 | North |
| 5 | FTUE_Bush_01 | 18, 21 | North |
| 6 | FTUE_Flower_01 | 62, 7 | South |
| 7 | FTUE_Tree_02 | 69, 28 | East |

From pocket_mortys_nodejs with UnityPy 1.25.2, run the following
against the extracted Android base. The tool checks the resource hash
and lists object centers in X and Z under MPDimension7/Nodes/FTUEAssets.
The stock and diagnostic maps gave identical results. A changed
resource failed the hash check.

```sh
python3 tools/froopyland-map.py ../../pocket-mortys-php-server/.research/android/base.apk
```

At 7/7 the account still had step 2 and no completion. Follow Beth to
the castle and walk to the marker at 13, 25. Finish the King Tommy and
Beth dialogue. Unity posted /session/dimensions/dispense-dimension-ftue-rewards
once (200) and refreshed player details. The server stored one
AvatarBethTheDestroyer and a receipt. Frank remained selected. A host
check returned true for hasFTUERewardsBeenDispensed and a second HTTP
claim returned `{"rewards":[]}` with the same receipt.

Use Salesman Rick's Customize menu to select Beth. Unity sent set-active
without a purchase. A cold login on the same device restored Beth in
world 7 at level 15 without the quest tracker. All three receipts,
four single quest items, 1,000 coins and five coupons persisted.
No separate award popup was captured. The STAB route, progress after
a partial scan restart and a fresh installation remain unverified.
The server has no individual scan evidence to enforce the local 7/7 count.

| Local screenshot | SHA-256 |
| --- | --- |
| froopy-locked | `0404078cf97be01e354b91c0f3622c576e0fc04168e9bea2161571b84208c2fc` |
| froopy-bot | `77edb422bb59f47a9b00ee2246f0eafaf2162684825c8f90093e66f8f82eed1b` |
| froopy-level | `d52fa8a8c4bf626d51c9a0d2a856930040e12d626fb7f3d94eaa5122029ee0e1` |
| froopy-enabled | `fe03f13ea88794a89083b3e164f136e15650f24765e7bc488253ec4d5cd94044` |
| froopy-blade | `037a69f5101959437530de7b23ed838362634423aee6e48ecd7360f02ea7f975` |
| froopy-scan | `b4b4680a7c13f1d2f04efcb4017b18bdbbbabbfc5cdfcb98c8fa65216fb99bb7` |
| froopy-zero | `83e97bab2ccb226f772a99229213d1cb9b33a46e49aeaa1fadf9100e09e47e62` |
| froopy-seven | `fa784ed111a21c07b7a6164ff8ac69f80806185a84b0651c846c039a408bd937` |
| froopy-beth | `11a9c644c9cc6fabc7f8aa3f15e8ef8e2c9f653eb738cf83c01f31289c8f3b06` |
| froopy-reload | `278def3e45a0cd97b69b32098c50c3722793d3983731574b9ea2fd172406af20` |

### Froopyland resume and STAB or SCAN

The quest has two distinct records. Node stores the item checkpoints and
final completion. Android stores the four part flags and the seven points
of interest. A server response of false after both item grants is correct
until the final reward commits. Never infer a finished quest from the
scanner or invent a server counter for location choices.

Reproduce from the Node repository root with the prepared PHP checkout
and default WSL. REA 6.8.0 inspects the artifact. The Ghidra wrapper checks
the 2.41.0 ARM64 SHA-256 and exports the selected methods. The script checks
sixteen RVA mappings, the five save keys, seven default entries and
the local file read and write references. Review the control flow in the PHP
checkout's ignored .research/node-froopy.json against dumper/dump.cs.

```powershell
wsl.exe -- bash pocket_mortys_nodejs/tools/inspect-froopyland.sh ../pocket-mortys-php-server
cd pocket_mortys_nodejs
node --test --test-name-pattern="Froopyland checks" test/dimensions.test.js
```

| ARM64 RVA | Client behavior |
| --- | --- |
| 0x163a220 | Setup uses cached hasCompletedEntireFTUE when present. Otherwise it requests CheckIfDimensionFTUERewardsDispensed for dimension 7. |
| 0x163a68c, 0x163a5a4 | ContinueSetup caches the reply. True skips the quest. False enters InitFTUEs. A cached true destroys the tutorial object during initialization. |
| 0x163a8fc | PlayNextFTUE tests MultiplayerSaveData offsets 0xe9 through 0xec in order and starts the first incomplete part. |
| 0x163acdc, 0x163ae00 | PlayPOIInteraction and DecisionCallback route the player's choice to the dialogue coroutine. |
| 0x163b4a4 | The dialogue key includes STAB (0) or SCAN (1) and the point type. After dialogue both paths set the same point type to true in areFroopylandPOIsInteractedWith at 0xf0 and call SaveDataController.Save with 0x80. |
| 0x15e4a50, 0x15e4c84, 0x163ce4c | The client checks completion and counts interacted points. Part 3 initializes the progress display from saved state. |

### Local quest data in Android 2.41.0

The same ARM64 trace links the dialogue callback to local persistence.
The offsets below refer to MultiplayerSaveData except where noted.

| ARM64 RVA | Evidence |
| --- | --- |
| 0x149951c | ResetFroopylandFTUE clears the four bytes at 0xe9 through 0xec and replaces the dictionary at 0xf0 with the default table. |
| 0x1768014 | GetDefaultPOICompletedLUT adds seven false entries keyed 0 through 6. The IL2CPP enum order is BUSH, BONEPILE, RAINBOWTREE, DARKRAINBOWTREE, RAINBOWDAISY, RAINBOWTULIPS, DARKBUSH. |
| 0x14995b0 | SerializeValues writes HasPlayerCompletedFroopylandFTUEPart1 through Part4 from 0xe9 through 0xec and completedFroopylandFTUEPOIs from 0xf0. |
| 0x149b2a4 | DeserializeValues dispatches on those same five keys. A present dictionary value passes a type check before assignment. A null value can also be stored at 0xf0. |
| 0x1497548 | SaveDataController.Save checks bit 7 (MULTIPLAYER = 128 in dump.cs), writes its multiplayer object at controller offset 0x68 to multiplayer.dat and also calls SaveActiveSaveContainerLocalAndCloud. |
| 0x14ab8ac | SaveDataController.Load deserializes multiplayer.dat and assigns a non-null, type-compatible object at controller offset 0x68. |

The script checks Ghidra output for this pinned build. It ignores literal
initialization when checking field references. A changed decompiler can
require manual review. These checks establish a local storage path.
They cannot confirm a successful disk write, the save chosen after a
conflict, cloud synchronization or whether later setup resets the flags.

For device acceptance, use a separate disposable trainer and Android
profile. After both grants, choose STAB at one point and SCAN at another.
Record 2/7, force-stop after dialogue, relaunch and revisit both points.
Check whether the count resumes at 2/7 without a second item grant.
Before the castle callback expect step 2 and no completion reward.
Retain the completed profile for comparison.

The regression opens new login streams before and after the final callback.
It checks the retired session, another account, the unchanged item inventory
and the saved completion record. It simulates returning to dimension 7 by setting
the fixture room and world state. Only the SCAN path above has been played
through in Unity. STAB and a cold restart partway through the seven locations
still need device checks. This trace does not establish cross-device sync.

## Avatar selection and delayed shop replies

The Android ARM64 BuyAvatar callback at 0x17a9a70 branches on
MPPlayerAvatarDefs.CurrencyType. It writes the absolute coin value at
+0x10 for type zero and the coupon value at +0x14 otherwise. See the
avatar trace above. Even a free selection can overwrite a newer client
balance when its response arrives late.

Run `node --test --test-name-pattern="delayed avatar reply" test/deck-slots.test.js`.
The HTTP test delays the response after committing AvatarBugAnne in
OCCUPIED. It purchases a Serum and Shiny Potion on the same session.
The previous avatar response still reported 1,000 coins and ten coupons
after the two purchases left 750 and five. The buy handler now uses the
shop's post-commit wallet read. It preserves coins_deducted zero and the
original AVATAR result. A changed session or unavailable read keeps the
committed response. Reload player details if the client becomes stale.
Set-active still returns only success. This cannot order packets after
the final read.

### Android menu check

On emulator-5620 with Android 2.41.0 (602), start with the default Rick
and all three first-visit avatars. In MortyPad open Salesman Rick and
Customize. The list showed Bug Anne as Owned before the account had
AvatarBugAnne. Choosing Use sent POST /session/player-avatar/buy and
added Bug Anne once. The server retained 32,000 coins and 124 coupons.

After cold login the world showed Bug Anne. With the wallet fix loaded,
select Morty Jr. for the first time and then Dr. Xenon Bloom from the
completed Anatomy Park quest. Both cells said Owned. Morty Jr. used
buy (200) and became the sixth entry. Dr. Xenon Bloom used set-active
(200). The same six IDs remained, all three quest records retained
their avatar IDs and neither balance changed. The concurrent purchase
timing above was tested over HTTP separately from this Unity menu run.

| Local screenshot | SHA-256 |
| --- | --- |
| avatar-bug-owned | `da39220e004c5af4c9347bd1d360ef6e432f4271de5042d113067645a8784180` |
| avatar-bug-selected | `3df58f705386229de0dca519e2f3595166f4b3070a128477b1497568a64a67a8` |
| avatar-reload | `5d7e4b83a3aab83d77e9aadff16feefda4ac9defa5f55dd62502d10769bdc0da` |
| avatar-new | `2cf2f7877e5859363f3c29409db47adb14ca5e0901e7b9860253ed7b041df8dc` |
| avatar-park | `c9b95d631c566d81c8dfe1e7763efdb70ed2cfd1ddb4026cc843da8eaf538279` |
