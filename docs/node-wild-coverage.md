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
remain reachable in the comparison. All 405 peer entries generate at level 5.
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
