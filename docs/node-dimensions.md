# Dimension quest checkpoints

Apply migration 012 after the other Node migrations in an isolated database and enable PM_NODE_DIMENSIONS=quests-v1. The migration adds an empty per-user progress table. With the switch off, requests still reach the original handlers. Existing items and avatars are never bulk converted.

The [Android callback analysis](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/dimension-progress-native.md) and [quest data](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/dimension-progress-data.md) establish the request shapes and shipped objectives. The [isolated PHP implementation](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/dimension-progress.md) supplies the inferred avatar mapping and replacement eligibility rules.

| World | Trainer level | Item callbacks in order | First completion |
| --- | --- | --- | --- |
| 5 Anime | 5 | ItemDragonsTear, ItemDragonsSweat | AvatarFrank |
| 6 Anatomy Park | 10 | None | AvatarDrXenonBloom |
| 7 Froopyland | 15 | ItemSentientSwitchblade, ItemWristMountedMatterScanner | AvatarBethTheDestroyer |

Use JSON POST with a string session_id. Dimension numbers must be integers.

* /session/dimensions/query returns seven ownership flags. /session/dimensions/buy accepts dimension_to_buy_id and returns PLAYER_ALREADY_OWNS_DIMENSION without charging.
* /session/dimensions/check-if-dimension-ftue-rewards-dispensed accepts dimension_id and returns the Boolean hasFTUERewardsBeenDispensed. Worlds 1 through 4 return false.
* /session/dispense-item accepts and echoes item_id. This profile recognizes the four documented quest items only. Previously owned items can restore consecutive steps. Replays never increase an existing stack or replace a consumed grant.
* /session/dimensions/dispense-dimension-ftue-rewards accepts dimension_id. Only this request records completion. Check the room, WORLD state, trainer level, absence of active battles and ordered progress under the account lock. The rewards array contains one AVATAR grant or is empty on replay or prior ownership. The selected avatar stays unchanged. No SSE event is required.
* /session/player-details exposes the resulting items and avatars. Malformed or ambiguous ownership records reject the mutation. A completion failure rolls back the avatar write.

Run `node --test test/dimensions.test.js` from pocket_mortys_nodejs with Docker running. The isolated MariaDB fixtures exercise all worlds, duplicate requests, wrong levels and rooms, saves, concurrent completion, foreign accounts and rollback. Device verification still needs the three quest dialogues, reload and avatar selection. The server has no independent evidence of Android-only dialogue or navigation steps, particularly in world 6.
