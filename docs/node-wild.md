# Wild capture and combat in the isolated Node profile

Use a disposable Node database with migrations 001 through 006 in order and PM_NODE_GROWTH=campaign-v1. Keep the default service separate. This work uses the existing Node spawn pool. Encounter generation and the capture rule are multiplayer replacement policies.

## Evidence

* The [Android capture trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-capture-native.md) identifies the campaign chip routine at 0x166a0d0 and multiplayer opponent classification at 0x158cb1c. A private integer from 0 through 254 succeeds at or below floor(1020 times maximum HP divided by 12 times current HP), with binary32 rounding. No tutorial override is applied.
* [Generation and ownership](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-capture.md) use the first living active deck member's level, campaign IV generation, zero EVs, species bases and up to four latest eligible moves with full AP. The Node room spawn determines the variant. The Android opponent has ID 00000000-0000-0000-0000-000000000002. Its room spawn ID and eventual owned UUID are separate.
* [Damage arithmetic](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-hit-damage.md) and [recoil](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-self-hits.md) inform 222 direct attacks and 77 additional chains. Speed decides initiative with player priority on ties. Wild selection scores reachable power and effectiveness. A move spends one AP when executed, including misses. Struggle requires exhausted slots and can cause recoil after a knockout.

## Lifecycle

1. POST /session/battle-wild-morty reserves a world spawn for a session and writes the opponent, hidden inputs and initial roll in wild_encounters. Only the owner receives battle:start.
2. POST /session/battle/ready opens one 30-second window and emits battle:move-timer-started. POST /session/battle/move consumes that window on a resolved ATTACK, ITEM or SWITCH. RUN can exit without ready. A forced switch gets no retaliation. After expiry the battle ends as ABANDONED.
3. ITEM with move_id ItemMortyChip checks the actor, spawn, opponent snapshot, inventory, storage capacity and available retaliation before resolving. Either roll costs one chip. Rejecting a full collection before charging is a local safeguard. A failed attempt gives the opponent one action. A capture retains current HP, AP and growth inputs in storage. The active deck stays unchanged. The database transaction includes stock, owned row, growth, dex and encounter result. An error rolls it back.
4. Private battle:turn-result carries the ITEM success flag, changed stack and any MORTY reward. Room listeners receive spawn and player state updates. A terminal capture or victory replaces the spawn. A timeout, retreat, defeat or owner disconnect releases it. Closing a superseded SSE connection leaves the current connection and battle intact.

## Reproduce

From the clone root with Node 24, Docker and the pinned PHP clone available locally, run

```powershell
node pocket_mortys_nodejs/tools/export-hits.js ../pocket-mortys-php-server
git diff --exit-code -- pocket_mortys_nodejs/lib/single-hits.json pocket_mortys_nodejs/lib/hit-chains.json
Set-Location pocket_mortys_nodejs
npm ci --ignore-scripts
node --test test/shop.test.js test/evolution.test.js test/growth.test.js test/wild.test.js
```

Fixtures use local HTTP, disposable MariaDB and two loopback SSE clients. Tests exercise all 1,530 reference rolls, nine damage examples, concurrent capture, forced rollback, storage and stock rejection, retry, real stream replacement, privacy and timeout. Roll overrides are SQL fixture writes only.

## Remaining verification

* Extend stat stages, status conditions and mixed effect chains. 53,659 of 56,400 species and level combinations currently have at least one supported move in a fresh loadout. This unweighted count excludes Struggle. Unsupported attacks and chip attempts without a supported counter return 409 without spending resources.
* Live party state, spawn reservation and timers still require a single Node process. The SQL ledger survives restart but does not restore active battles or replay undelivered SSE. A retry after a later ready is indistinguishable from a new move. Completed battle IDs return 404 once removed from memory.
* Test on the Android emulator using an isolated Node route after user review of the terms. Check sentinel rendering, attack order, failed roll, success animation, storage and AP after reconnect. Verify the second account sees only public room changes.
