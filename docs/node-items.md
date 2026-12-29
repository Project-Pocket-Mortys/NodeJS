# Party items and wild battle items

The Node world route uses the existing tables. Isolated wild item tests use the [campaign profile](node-wild.md) with migrations 001 through 007. This work leaves the bot, PvP and event resolvers unchanged.

## Android interfaces

* [World item contract](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/use-item-contract.md). POST /session/use-item accepts session_id, owned_morty_id and item_id. Success supplies both IDs, is_success, effect_value, one full updated instance in owned_morties, the absolute stack in owned_items and an empty attacks_to_learn array. The last use returns quantity zero. The caller must be in WORLD and outside any live battle. This route has no battle event.
* [Battle item contract](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/battle-item-contract.md). POST /session/battle/move takes type ITEM, move_id for the item and owned_morty_id for a party target. A living active actor can treat a reserve. The private turn result includes the target snapshot immediately after use and the remaining stack. Retaliation hits the active instance. An immediate repeat requires a new ready window. ItemMrMeeseek targets the opponent through the active actor and grants wild victory progression. ItemMortyChip follows the separate [capture path](node-wild.md).

## Replacement rules

Only an applicable effect can spend stock. Target and inventory changes share the same transaction. Unknown IDs, insufficient or duplicate stacks, stale battles and invalid targets reject without a charge. World errors use FAILED with HTTP 400 for unsupported or missing inputs, 401 for an invalid session, 404 for a missing owned target and 409 for state conflicts or no effect.

| Items | Effect |
| --- | --- |
| Serum, Great Serum, Sensational Serum, Pure Serum | Restore 20, 50, 200 or all missing HP |
| Easter Egg, Pumpkin, Spicy BBQ Pizza, Breakfast Medley | Restore 30, 30, 200 or 200 HP |
| Halzinger, Pure Halzinger | Revive a fainted instance at half maximum HP rounded down with minimum one, or full HP |
| Plutonic Rock, Pure Plutonic Rock | Add half each equipped move's maximum rounded down, or restore to full AP |
| Poison Cure, Paralysis Cure | Clear only the selected condition |
| Full Recover | Restore living HP and clear both conditions, leaving AP unchanged |

The [percentage policy](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/percentage-restoration-items.md) is an explicit replacement choice. AP comes from Android's static maxima. An outdated maximum alone cannot authorize consumption. The Node schema has no saved world ailments. Temporary conditions remain confined to battle, so world cures with no condition are rejected. Supporting an item effect does not enable selling the item.

## Verification

From pocket_mortys_nodejs with Node 24, Docker and dependencies installed, run

```powershell
node --test test/shop.test.js test/evolution.test.js test/growth.test.js test/wild.test.js test/effects.test.js test/items.test.js
```

The tests cover rollback, concurrent final stock, sparse attacks, malformed AP, half rounding, no-effect rejection, cure before retaliation, damage-item victory and reserve revival followed by a switch. On Android, verify the last-item inventory merge, AP display after a partial refill, switch selection after revival and the order of cure and retaliation animations. Original multiplayer item rounding and rejection policies remain unverified.

See [Mega Seed evidence and reward tests](node-mega-seeds.md) for the remaining stat and level items.
