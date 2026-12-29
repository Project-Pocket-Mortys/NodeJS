# Wild encounters and evolution availability

Run from `pocket_mortys_nodejs` using the [integration test prerequisites](node-integration.md).

```sh
node tools/wild-coverage.js
node --test test/wild-families.test.js
node tools/compare-wild.js /path/to/Pocket-Mortys-RE-Online
```

The optional comparison reads [RE Online's pinned dimension data](https://github.com/molnarnoah/Pocket-Mortys-RE-Online/blob/f7b2a96aaaa134555790ff053660d2599c624de4/src/mpDimensions.ts)
from a local Git checkout. It requires that revision and runs no peer code.

| Source | Direct species | Including evolution | Reachable transformations |
| --- | ---: | ---: | ---: |
| Node shared wild pool at 49691e2 | 23 | 52 | 29 |
| Peer dimension lists combined | 405 | 486 | 170 |
| Node catalog | | 564 | 191 |

These counts assume unlimited matching Normal copies and access to all listed worlds.
They exclude shops, events, trades and other grant sources. All 52 current species
remain reachable in the comparison. All 405 peer entries generate at levels 1 through 100.
The peer cites community dimension tables and video observations, with its own
60/28/9/3 rarity weights. Neither the lists nor rates establish original server behavior.
The comparison leaves the eight wild slots, bot choices and spawn weights unchanged.

Each stage needs a target plus the threshold in same-species donors. Multiply
those costs through the chain when starting with zero points and only the root.
For example, The One True Morty costs 11 Eggs and Rainbow Shirt costs 2,160
Blue Shirts under this assumption. These are copy counts, not encounter odds.

The HTTP test starts each family with a level-5 generated target and creates
matching donors directly in MariaDB for each step. It follows the new public
ID through every transformation and checks the retained row, XP, growth inputs,
removed IDs and final donor cleanup. This verifies all 191 transformations with
growth enabled. Android capture, world access and the time to collect donors
remain separate checks. Before enabling dimension pools, verify world selection
on initial spawn, replacement, reconnect and restart, plus bot independence.

## Wild division on Android 1011

The Android multiplayer MortyInfo table supplies an integer division per species.
With UnityPy 1.25.2, regenerate the lookup from the PHP checkout's Android bundle.

```sh
python3 tools/export-divisions.py /path/to/PHP/AssetBundles/AssetBundle-android_1011-ios_1011__7b175320/Android/mpdata.assetbundle
git diff --exit-code -- lib/divisions.json
```

The exporter checks the [MortyInfo hash](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/capture-rules-research.md)
and matches all 564 species against the growth catalog. Using this field for
wild room division is inferred from species metadata. The peer comparison
independently checks each dimension list's grouping against it. All seven agree.
The lists do not establish relative encounter odds.

Previously a seeded room join reported division 4 for MortySpooky, whose table
value is 1. Newly generated spawns use the table value for join, room-details
and replacement SSE. The tests exercise these paths with a real capture in
the isolated server. Visual confirmation of the Android icon is outstanding.

## Joining during startup

The HTTP listener can serve a join while the startup room query is pending.
Startup now fills only missing pickup, wild and bot collections. Replacing
a populated collection invalidated IDs already sent to players and could
remove a reserved opponent from an active battle.

Run `node --test test/room-startup.test.js` to delay the MariaDB room result
until after an HTTP join and an SSE battle start. The test releases the
query, checks an untouched room initializes, then forces a successful chip
roll. It checks a single captured Morty, a CAUGHT record, one replacement
announcement, seven unchanged wild IDs and unchanged bots and pickups on
refresh. The guarantee applies within a running worker. A process restart
still builds fresh in-memory rooms.

## Resuming SSE during capture

An authenticated stream for a player already in a room joins that room's
broadcast list before sending `session:start`. Previously the private battle
result could arrive while a second SQL read delayed room subscription. That
left the captured opponent visible and its replacement missing. A successful
join, leave or idle eviction during authentication invalidates the pending
room snapshot. Players without a room still wait for entry.

Run `node --test test/wild.test.js`. The resumed-stream test delays the old
room poll and finishes a capture after session start. It checks the private
turn result, persisted CAUGHT outcome and ordered removal and replacement
IDs. The transfer test delays the authentication read across a world change
and checks that only the destination has the new stream. This covers live
delivery in one worker. It does not replay events sent while offline.

## Dimension rosters in isolated tests

The ordinary server and Android launcher retain the 23-species pool.
Only the test injects a dimension picker. It reads the world from the
room table for startup, joins, refreshes and a fresh stream with an empty
cache. Each replacement inherits the original spawn's world. Bot teams
still use the shared pool. Placement, encounter count and Shiny behavior
are unchanged.

Run from the server directory. The first run uses disjoint synthetic lists.
The optional second run loads the pinned peer snapshot from a local checkout.
No game data from the peer checkout is committed or executed.

```powershell
node --test test/wild-rosters.test.js
$env:PM_TEST_PEER_REPO = 'C:/path/to/Pocket-Mortys-RE-Online'
try { node --test test/wild-rosters.test.js }
finally { Remove-Item Env:PM_TEST_PEER_REPO }
```

The comparison exercises a proposed 60/28/9/3 division draw followed by
a uniform species draw. All seven worlds must have four nonempty pools,
unique IDs within a world and matching Android divisions. Tests use
unrelated room and world IDs, all seven joins, cache misses, a successful
Froopyland chip, one replacement and a fresh SSE reconnect. These checks
establish server compatibility. Production rates and Unity playback
remain unverified. Enabling this roster is a separate policy decision.

## Encounters with no direct damage moves

The peer comparison executes an opening move for each of 40,500
species and level combinations against a same-level MortyDefault with a
fixed zero draw. Each spends one AP. In 190 cases the target retains full
HP. These span Gene, SOS, Space Suit, Dragon Rider, Egg, Washboard, Wasp
and Rick Pet. This measures direct HP loss before any poison tick.

Run `node --test test/effects.test.js test/wild.test.js`. Across the full
564-species catalog, 209 combinations on 16 species lack a direct damage
attack. The resolver test spends every slot with a fixed draw and checks
the transition to Struggle, including recoil. The longest of those
loadouts takes 61 actions to exhaust.

The HTTP fixture captures a level-5 Egg, equips it alone and fights another
Egg. A loopback SSE stream verifies both sides spend all 15 Harden AP,
reject premature Struggle and reject Harden after exhaustion. The battle
continues through recoil to a terminal result. The test checks persisted
HP, the outcome, conditional XP, stale move rejection and healing. The
[Android Struggle request](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/wild-self-wire.md)
uses AttackStruggle without an equipped slot. Device menu playback remains open.
