# Android attack slots and AP on Node

## Evidence

The [Android 2.41.0 slot trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/learn-attack-slots-contract.md) establishes four nullable slots and explicit response positions. [AP inspection](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/learn-attack-ap-bounds.md) identifies the static maximum lookup at ARM64 RVA 0x1765538 and current pp parsing at 0x1583dd4. The exporter pins 690 AttackInfo values including the negative Struggle sentinel. The [wild attack trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-self-hits.md) describes the exhausted-slot case. These references do not establish the original multiplayer refill policy.

## Operations

* POST /session/owned_morties/learn-attacks takes session_id and owned_morties entries containing owned_morty_id and attack_ids. Retain the first four slots. Null holes keep their positions. All-null entries leave the instance untouched. Response owned_morties contains updated instances. No lab fee is charged. Missing inputs give 400 BAD_REQUEST and unknown sessions give 401 NOT_AUTHENTICATED. Rejected batches return 409 FAILED and roll back together.
* For the [growth profile](node-growth.md), verified instances require WORLD or OCCUPIED outside battle and distinct moves. New selections must be available to the current species at its level. An inherited move can stay in its existing slot. New moves start full. Equipped moves use attacks_array. Migration 005 stores unequipped balances against the numeric growth row. Re-equipping preserves spent AP including zero. Evolution retains this row and consuming a donor deletes its balances through cascading foreign keys.
* POST /session/battle/move on verified wild and bot attacks checks the active identity and compares live slots with the locked database row. One AP is spent per executed attack. On victory the debit, XP and EVs commit together. The private battle:turn-result attacker_morty_datas carries the remaining pp. AttackStruggle requires all slots at zero and returns no slot change. This covers AP handling only. See [wild combat](node-wild.md) for damage, recoil and enemy AP. PvP and other modes still need verification.
* POST /session/heal restores equipped AP and HP for the active deck only. It leaves unequipped balances intact. Active battles block healing and attack edits.
* Legacy edits preserve current AP by attack ID across sparse slot changes, including zero. Moves without history start at two AP capped at the Android maximum. Default wild battles spend saved AP even without growth records. Other legacy battle modes retain their earlier AP behavior. No old attack rows are rewritten on startup.

## Default wild turns

The [default wild route](node-wild.md#default-node-chip-handling) checks move IDs, positions and remaining AP against the locked save. It validates balances against the Android maxima and restores missing or stale pp_stat values on a paid attack. The live view of an older save can have a different maximum. A changed balance still rejects the turn. Verified campaign attacks retain the stricter maximum check.

Run `node --test test/legacy-capture.test.js` without growth migrations. Fixtures cover a missed chip and an attack followed by retreat and healing, two simultaneous attacks, exhaustion and Struggle, a fainted lead with a sparse slot, and rollback on an HP write failure.

## Legacy attack edits and AP recovery

The locked legacy row supplies the balance for each retained attack, including inherited attacks after evolution. The editor accepts an array or a single saved attack and refreshes pp_stat from Android data. Duplicate copies of a retained attack or an out-of-range balance reject the batch. A player can remove a damaged entry.
### Optional history for older saves

Apply `migrations/019-legacy-attack-ap.sql` on a disposable schema copy. It works independently of the growth flag and migration 005. The latter requires a growth record, so 019 stores only legacy balances in a separate InnoDB table keyed to the numeric owned row. No stats or historical AP are backfilled. The unmigrated schema still forgets removed moves.

The editor records valid removed attacks and consumes their history on re-equipping, in the same transaction as the equipped slots. A current slot takes precedence. Removing a duplicate or invalid slot discards its unusable balance. An invalid remembered balance rejects restoration and rolls back the batch. Evolution keeps the target row and deleting donors cascades to their history. This extends Node's verified-save policy to older accounts. Original multiplayer refill behavior is unknown.

Run `node --test test/evolution.test.js` to check both schemas, migration replay, a rejected batch, invalid history, donor cleanup and simultaneous retries. The Android server check swaps a legacy donor's seven-AP Slam for Cry, reconnects, restores Slam in slot 1 and verifies cleanup after absorption. The check uses HTTP and SSE transport with synthetic accounts.

The evolution fixture reorders exhausted Flail and partially spent Lick after transformation, adds Cry, retries the edit and reloads player details. It also checks single-object saves and rollback for invalid balances.

The editor previously returned HTTP 200 for a legacy member with AttackCry in slots 1 and 3. Plutonic Rock validation in lib/items.js rejects repeated attacks, leaving that member unable to restore AP with a rock. Both editing paths now enforce distinct non-null moves within each member's first four slots. A duplicate returns HTTP 409 FAILED and rolls back the entire batch. This is a Node consistency rule. Existing saves stay intact and a legacy member can submit a corrected selection.

Run `node --test --test-name-pattern="legacy learning" test/evolution.test.js` from pocket_mortys_nodejs with Docker running. The regression compares all fixture tables after rejection and reloads a successful edit where two members share AttackCry in different positions. A fifth slot is still ignored.

## Reproduction and gaps

Apply migrations 001 through 007 only to an isolated schema. From the Node repository root run

```powershell
node pocket_mortys_nodejs/tools/export-attack-ap.js ../pocket-mortys-php-server
git diff --exit-code -- pocket_mortys_nodejs/lib/attack-ap.json
Set-Location pocket_mortys_nodejs
npm ci --ignore-scripts
node --test test/shop.test.js test/evolution.test.js test/growth.test.js
```

The disposable fixtures exercise database rollback, sparse edits, a three-turn wild victory, bot victory, foreign ownership, stale AP, exhaustion, healing and reload. They inspect private SSE callbacks. The full-slot level-up check below covers Android playback and cold login. The Morty Labs check below covers saving an empty slot and relearning after login. A repeated nonterminal request after the first commit is indistinguishable from a new attack without a verified turn identifier. The live battle is still process-local.

On an isolated Android client, start at level 5, win enough XP to unlock AttackCry, then place it in slot two and AttackOutburst in slot four. Check the gaps and AP after a reload, swap Outburst out and back, then heal. Confirm an exhausted attack stays at zero until restored and a second account receives no private turn result.

## Evolution and inherited slots

Run `node tools/check-evolutions.js ../../pocket-mortys-php-server` from pocket_mortys_nodejs. Comparing all 191 transitions with the shipped level tables finds 72 affected source species. Of the source species and attack pairs, 150 unlock later at the destination and 20 disappear from its learnset entirely.

The HTTP tests in test/growth.test.js evolve level-8 Scruffy with 3 Flail AP into Unkempt, who unlocks Flail at 9. They also evolve level-20 Beth with exhausted Denial into Rick, who lacks Denial. Both retain the slot on evolution. The target's unequipped move returns with 2 AP, the donor's 5 AP history is deleted and the replaced slot keeps its spent balance.

Both lab and level-up edits now preserve a retained attack and its AP in the same slot. Moving or reselecting it requires current eligibility. After staging Unkempt at level 9 the test re-equips Flail in a different slot with 3 AP. These limits are a compatibility choice. The original server's policy and Android UI playback remain unverified.

Run `node --test --test-name-pattern="inherited Flail" test/wild.test.js` from pocket_mortys_nodejs for the battle boundary. The fixture starts Scruffy at 728 XP with one Flail AP. It evolves Scruffy through HTTP, edits another slot and stages the wild opponent at one HP in memory and MariaDB. Flail wins the battle at level 8. The private turn result must show level 9, zero AP and no duplicate learn prompt. A replay must fail and the reloaded snapshot must match. Removing and re-equipping Flail in another position at level 9 must preserve zero AP. This test uses stream callbacks and a disposable database.

### Android editor evidence

Android 2.41.0 ARM64 libil2cpp SHA-256 is `ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`. The following addresses are RVAs.

* `MPMortyLabAttacksUI.SetUp` at `0x15bb014` copies the Morty's existing keyed attacks at offset `0x38` into the editor at `0x50`. `RefreshLearnedAttacks` at `0x15bd4b8` renders equipped slots. `RefreshForgotAttacks` at `0x15bd20c` queries the species through the current level for available choices.
* `MPLearnAttacksUI.SetUpMorty` coroutine at `0x15b57f8` copies the existing list into `newAttacks` at `0x88`. The confirmation coroutine at `0x15b50f4` changes one key. `NetworkPlayerAPI.EditMortyAttacks` at `0x17a2f30` sends all four slots, including unchanged entries.

Reproduce the editor trace from the prepared PHP research checkout with REA 6.8.0 in default WSL.

```powershell
wsl.exe --exec bash tools/research/ghidra-targeted.sh /tmp/node-inherited-moves.json 'MPMortyLabAttacksState.*|MPMortyLabAttacksUI.*|MPLearnAttacksUI.*|MPMortyData.*Attack.*|MPOwnedMortyData.*Attack.*'
```

### Player state returned by attack edits

The learn-attacks response includes a wallet and the changed Mortys. Under exchange-v1 the same reservation lookup as player details overlays open listings and offers on the stored is_trading_locked flag. This matches the [PHP response projection](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/session/owned_morties/learn-attacks/index.php#L194-L242). Resubmitting a reserved Morty's attacks leaves the reservation in place. Withdrawing an offer clears its temporary flag on the next edit. No derived flag is written to the collection.

With isolated raids enabled, edits return the active event permit count, including zero, using the same lookup as player details. On expiry the saved account balance becomes visible again. The edit does not grant or spend permits. These projection rules keep the replacement server consistent across requests.

Run `node --test --test-name-pattern="attack edit snapshots" test/raid.test.js test/trading.test.js` from the server directory. The [Android check](node-android-bootstrap.md) with `--events --trading` resubmits both trainers' existing slots before settling a trade. It compares the private balances and full returned members against the pre-edit profiles. The same check later reconnects after an evolved Morty levels up and equips AttackFixerUpper. The level-up editor is verified below. The evolution scenario still needs Unity editor verification.

### Full healing and trade reservations

For both legacy and verified growth rows, /session/heal takes each equipped maximum from Android AttackInfo. A stale saved pp_stat no longer prevents recovery. The transaction still validates current AP against the bundled maximum and rejects duplicate IDs, duplicate positions, unknown moves and the Struggle sentinel. It restores HP and AP together, keeping attack positions. Healing leaves unequipped AP history unchanged. Verified battle and editor checks still require matching saved maxima. See the [PHP heal implementation](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/session/heal/index.php#L145-L185) for the full-refill precedent.

With exchange-v1 enabled, the healing centre and /session/use-item now apply the live listing and offer flags used by player details. A temporary reservation stays out of the database's permanent lock field. The [PHP item projection](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/lib/healing_items.php#L100-L113) uses the same rule. The test deliberately stages an older deck containing a reserved member. Ordinary deck edits still reject that assignment.

From the server directory, run `node --test test/growth.test.js test/trading.test.js`. The isolated Android check stages incorrect AP maxima after evolution and learning, heals, reconnects and compares the returned member to the saved collection. The trade test checks both sides through an AP item, a full heal and transfer.

## Single-attack legacy saves

The registration response and legacy editor already accept a single attack object in attacks_array. Previously player details and battle entry returned an empty list for that shape, and healing could overwrite the stored move with an empty array. The shared decoder accepts serialized JSON or driver-decoded data. A single attack is projected as a one-element array. Reading a profile does not rewrite the row. A successful attack debit, AP item or heal saves the array form.

For legacy rows, healing still accepts an empty list and uses the array index when a position is absent. Invalid JSON, duplicate slots, unknown moves and out-of-range AP fail the entire heal with HTTP 409. A missing or stale maximum is repaired from the Android catalog. This extends the existing verified-save refill policy. It cannot recover moves already erased by a previous heal.

Run `node --test test/legacy-capture.test.js test/legacy-bots.test.js` on a disposable database. The single-object fixture spends an AP in each mode, checks the half-AP rock and verifies full healing at a sparse position. A damaged reserve tests rollback of the lead's HP and AP. The Android transport rehearsal reads the single-object donor through player details before swapping moves and reconnecting.

## Missing attack positions in older saves

Node uses the same fallback as the existing legacy heal path. A missing or null position takes the zero-based array index. A single unnumbered attack gets position zero. Explicit sparse positions remain unchanged. This is a save compatibility rule inferred from Node's healing behavior. Android expects explicit positions on the wire.

Previously an omitted position could become null in player details or wild battle entry. Bot entry placed all such attacks at zero. The read paths now project the same positions without rewriting stored JSON. For legacy fighters, a successful AP debit or rock use saves the resolved positions. If the inferred position collides with an explicit one, the server rejects the AP change and leaves the inventory and move data intact. In the campaign profile, fighters with growth records still need explicit positions for spending AP or using a rock.

Run `node --test test/legacy-capture.test.js test/legacy-bots.test.js test/items.test.js test/wild.test.js`. These cases cover a single object, two unnumbered attacks, mixed sparse slots, collisions, campaign capture and a damaged verified fighter. The Android shell evolution scenario starts with a single unnumbered donor move, checks the profile, swaps moves and verifies retained AP after reconnect. The shell test does not exercise Unity's attack menu.

## Recovering an empty campaign move list

A verified campaign Morty with an explicit empty `attacks_array` can
recover a previously unequipped move through an ordinary
`POST /session/owned_morties/learn-attacks` edit in WORLD. This is a
Node save recovery rule. Android establishes the slot and AP fields.
The original service's handling of damaged saves is unknown.

Every selected move must be eligible for the current species and level,
with a valid balance in migration 005's `morty_attack_ap` for the same
physical Morty. The edit moves each selected balance back into its
requested slot. Zero stays zero and qualifies for Struggle when all
equipped attacks are exhausted. If a selected move lacks a balance,
the batch fails with HTTP 409 and leaves the history intact. A lost
equipped move has no history by default. The server cannot recover its
old AP. Once a valid list exists, ordinary learning rules apply again,
including full AP for newly selected moves with no history.

This path does not change malformed nonempty slots, legacy edits, combat
admission or forced-switch rules. No repair happens on login or during a
battle. An empty list with no eligible history remains unresolved.

From the server directory run

```sh
node --test --test-name-pattern="empty verified slots|recorded zero AP" test/growth.test.js test/raid.test.js
node tools/android-server.js --check --events --shop-preview --trading --emulator "$adb" emulator-5616
```

The database tests cover partial and exhausted balances, failed batches,
ineligible moves, invalid AP, a forced raid switch and Struggle. The
disposable Android check unequips Slam after evolution and leveling,
stages a lost list, rejects an unknown balance, restores seven AP in
slot 2 and reloads after reconnect. Whether Unity exposes the editor for
a damaged instance remains unverified.

## Interrupted attack edits

Optional migration `028-attack-receipts.sql` extends the collection receipt
enum from migration 026. Apply pending migrations in order on a copy
of the database. Replaying 028 preserves existing operations. Earlier
enum definitions do not include the new operation.

When the schema supports it, a successful nonempty learn-attacks batch
writes one private receipt for the account in the same transaction as
the equipped slots and remembered balances. This applies to verified and
legacy fighters. An all-null request writes no receipt. On older schemas
edits still work without confirmation after a lost commit acknowledgement.

If MariaDB drops the commit reply, the worker discards the connection
and checks this attempt's UUID, owner and operation on another connection.
Only a matching receipt permits the staged success response. A rollback
or unavailable confirmation returns HTTP 500 SERVER_ERROR. If the
worker exits or the response is lost, reload player details before
editing again. The receipt is internal and cannot deduplicate a second
client request. It follows the existing account deletion cascade.

Run `node --test test/growth.test.js test/collection-restart.test.js test/capture-upgrade.test.js`.
The restart test interrupts one batch after commit, signs in again and
checks the starter's new position and the evolved fighter's exhausted
Slam. The Android transport check above counts the successful edits
around the rejected recovery request and verifies the restored balance.

### Level-up replacement with four occupied attack slots

Android 2.41.0 (602) submits the choice while the player is still in the
post-battle UI. With a verified starter, the old WORLD-only check returned
409 even after the bot battle ended. Unity said the Morty forgot Cry,
then MortyPad Stats and the saved row still showed Cry. Allow OCCUPIED
alongside WORLD for verified attack edits. Keep the live battle and
event reservation checks, ownership and level eligibility checks in place.
The victory still offers the new move without changing any slot itself.

In the isolated campaign fixture, stage a verified level-13 MortyDefault
at 2,743 XP, one point short of level 14. Set the four moves to Outburst
10/12, Cry 7/18, Flail 5/10 and Belch 12/18. Use the test session to start
a level-1 trainer via /session/battle-bot in Plumbubo Prime 51b. In Unity
use Outburst to win, then choose Cry when the Learn Move screen offers Swing.

Run `node --test --test-name-pattern="full attack slots" test/growth.test.js`.
The test uses one opponent. It rejects a live edit, checks the private
unlock, submits the level-up choice twice, verifies the profile and checks
the remembered balance for Cry.

In the second Android run, the campaign bot had two opponents. Three
Outbursts including one miss left 7/12 AP. The starter reached level 14
at 2,744 XP with 36/41 HP. MariaDB showed OCCUPIED on the choice screen.
After advancing past ?Morty learned Swing?, learn-attacks returned 200.
The second slot held Swing at 8/8 and morty_attack_ap remembered Cry at
7 AP. MortyPad Stats after cold login showed Outburst 7/12, Swing 8/8,
Flail 5/10 and Belch 12/18. The wallet stayed at 33,000 coins and 144 coupons.

| Check | Local PNG SHA-256 |
| --- | --- |
| Initial AP | `01e5485a83fae510edf954fb26902bf2f6ca0708a28b1416677150aae05d4257` |
| Original offer | `09623cef2b686b9ff11b445a3e42b49f0b49d5e0cbfc9cdee97edaf46652971e` |
| Cry after 409 | `ac1a8522c28235f6fc0645782b935a867227b96d0fbda678070b3694a5fd5a51` |
| Level 14 | `81c3ecbdb0dbd879ed8083e6b042682034ee04b18f6a11df896bfdabb9b6eaa6` |
| Offer after fix | `df522975e469846099e8537663d43c88af04152e98d537e8dfb93f0f55439e8e` |
| Choice | `53b953c32e15c5e77d240fc7fc0e5a4eb193101a246486a03f5c43e90f39e97f` |
| Cold login | `9bebc7d54330e1ebf8fad7fe3fd40b8b749ef584297f6ba4712081fae6b81f91` |

## Morty Labs after a cold login

On Android 2.41.0 (602) against isolated Node, continue from the level 14
Swing replacement above. Enter Morty Labs in Plumbubo Prime 51b at (14,65)
and select the lead. With all four slots occupied, selecting Cry prompts
the player to forget an attack first.

1. Select Swing and confirm without filling its slot. MariaDB kept positions
   0, 2 and 3 with 7, 5 and 12 AP. The saved balances for Cry and Swing
   were 7 and 8 respectively.
2. Restart the app, log into Multiplayer and inspect MortyPad > Your Mortys >
   Morty > Stats. Slot two stayed empty. Flail and Belch stayed in slots three
   and four.
3. Return to the lab, choose Cry and confirm. The editor displays maximum AP
   (18 for Cry). Stats and MariaDB showed Outburst 7/12, Cry 7/18, Flail 5/10
   and Belch 12/18. Only Swing remained in morty_attack_ap with 8 AP. The
   wallet stayed at 33,000 coins and 144 coupons.

Run `node --test --test-name-pattern="Morty Labs restores" test/growth.test.js`
from the server directory. The regression also checks that the previous
session cannot edit the slots. This verifies replacement-server behavior.

| Check | Local PNG SHA-256 |
| --- | --- |
| Initial offer | `8a55530851263a190854f6ac53ac50d54183f86f672e986f7b25b6b09600df25` |
| Empty slot | `eae0f43b994063d9929e92c00d3357560ee653fd98b76656b3b26c286b06e3c1` |
| Cold login | `132d9a89fa17dca5ebe12b6496f3e08d5b83d11d2601cfdd877c919f88b65d46` |
| Cry selected | `c81cbe7f4b0c75c39d3a021a2e02b7dc71630c9facc4a663a4b64bb005c96c7b` |
| Restored AP | `8f86fbbb4e7e423f0b75c43042582df7faf845d5e162109ad0abeb7be6a81704` |
