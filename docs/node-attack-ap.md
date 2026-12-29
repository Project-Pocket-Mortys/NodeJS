# Android attack slots and AP on Node

## Evidence

The [Android 2.41.0 slot trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/learn-attack-slots-contract.md) establishes four nullable slots and explicit response positions. [AP inspection](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/learn-attack-ap-bounds.md) identifies the static maximum lookup at ARM64 RVA 0x1765538 and current pp parsing at 0x1583dd4. The exporter pins 690 AttackInfo values including the negative Struggle sentinel. The [wild attack trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-self-hits.md) describes the exhausted-slot case. These references do not establish the original multiplayer refill policy.

## Operations

* POST /session/owned_morties/learn-attacks takes session_id and owned_morties entries containing owned_morty_id and attack_ids. Retain the first four slots. Null holes keep their positions. All-null entries leave the instance untouched. Response owned_morties contains updated instances. No lab fee is charged. Missing inputs give 400 BAD_REQUEST and unknown sessions give 401 NOT_AUTHENTICATED. Rejected batches return 409 FAILED and roll back together.
* For the [growth profile](node-growth.md), verified instances require WORLD state and distinct eligible moves from the current species and level. New moves start full. Equipped moves use attacks_array. Migration 005 stores unequipped balances against the numeric growth row. Re-equipping preserves spent AP including zero. Evolution retains this row and consuming a donor deletes its balances through cascading foreign keys.
* POST /session/battle/move on verified wild and bot attacks checks the active identity and compares live slots with the locked database row. One AP is spent per executed attack. On victory the debit, XP and EVs commit together. The private battle:turn-result attacker_morty_datas carries the remaining pp. AttackStruggle requires all slots at zero and returns no slot change. This covers AP handling only. See [wild combat](node-wild.md) for damage, recoil and enemy AP. PvP and other modes still need verification.
* POST /session/heal restores equipped AP and HP for the active deck only. It leaves unequipped balances intact. Active battles block healing and attack edits.
* Legacy edits keep Node's two starting AP capped at the Android maximum and now preserve sparse slots. Legacy saves without verified growth retain their earlier combat AP behavior. No old attack rows are rewritten on startup.

## Reproduction and gaps

Apply migrations 001 through 007 only to an isolated schema. From the Node repository root run

```powershell
node pocket_mortys_nodejs/tools/export-attack-ap.js ../pocket-mortys-php-server
git diff --exit-code -- pocket_mortys_nodejs/lib/attack-ap.json
Set-Location pocket_mortys_nodejs
npm ci --ignore-scripts
node --test test/shop.test.js test/evolution.test.js test/growth.test.js
```

The disposable fixtures exercise database rollback, sparse edits, a three-turn wild victory, bot victory, foreign ownership, stale AP, exhaustion, healing and reload. They inspect private SSE callbacks. Android UI playback and network reconnection remain open. A repeated nonterminal request after the first commit is indistinguishable from a new attack without a verified turn identifier. The live battle is still process-local.

On an isolated Android client, start at level 5, win enough XP to unlock AttackCry, then place it in slot two and AttackOutburst in slot four. Check the gaps and AP after a reload, swap Outburst out and back, then heal. Confirm an exhausted attack stays at zero until restored and a second account receives no private turn result.

## Evolution and inherited slots

Run `node tools/check-evolutions.js ../../pocket-mortys-php-server` from pocket_mortys_nodejs. Comparing all 191 transitions with the shipped level tables finds 72 affected source species. Of the source species and attack pairs, 150 unlock later at the destination and 20 disappear from its learnset entirely.

The HTTP tests in test/growth.test.js evolve level-8 Scruffy with 3 Flail AP into Unkempt, who unlocks Flail at 9. They also evolve level-20 Beth with exhausted Denial into Rick, who lacks Denial. Both retain the slot on evolution. The target's unequipped move returns with 2 AP, the donor's 5 AP history is deleted and the replaced slot keeps its spent balance. The current strict eligibility rule also rejects keeping an out-of-list move during an unrelated edit. The original multiplayer policy for these edits is unknown.
