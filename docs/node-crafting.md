# Multiplayer crafting on Node

The existing Node recipes agree with all 22 entries in the Android 1011 multiplayer RecipeInfo export. Both profiles now read lib/recipes.json. The default handler retains its existing ingredient-only response and string ITEM type. The isolated PM_NODE_GROWTH=campaign-v1 handler follows the [Android callback](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/crafting-contract.md) and [Quick Craft capture on the PHP replacement](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/crafting-capture.json). The capture verifies one Serum craft against PHP. See the Android Quick Craft check below for the Node campaign profile.

POST /session/recipe/use takes session_id and a case-sensitive recipe_id. The server resolves the ingredients and result. One accepted request crafts one item. There is no request identifier. Repeating the request can craft again if ingredients and capacity remain.

* Return absolute counts in owned_items for every ingredient, including exhausted stacks, followed by the result. result.type is 3 and result.quantity is the final stack size. Both amount and amount_received are 1.
* With Battery 1, Fleeb 1 and Serum 1, RecipeSerum returns Battery 0, Fleeb 0 and Serum 2. test/quick-craft.json contains the sanitized exchange used by the HTTP regression.
* Unknown recipes return RECIPE_ID_INVALID. Insufficient ingredients return RECIPE_ITEM_NOT_OWNED. Results above ten return RECIPE_ITEM_RESULT_LIMIT. Invalid state, malformed input and ambiguous stacks return FAILED. These enum names come from Android. Campaign crafting accepts WORLD and OCCUPIED outside active battles. The status codes follow the [PHP policy](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/crafting-implementation.md).
* The account lock serializes purchases and crafting. Lock touched inventory rows, reject duplicate or out-of-range counts and commit both changes with any Craft challenge progress. Only the owner receives challenge:complete on crossing the target. No challenge assignment is required to craft.

## Default server inventory consistency

The default and campaign routes now share the account lock and inventory transaction. Previously the default route looked up one session row before opening its transaction and updated every stack matching a player and item ID. The baseline schema permits duplicate rows. A single Serum craft could consume two Battery stacks or update multiple Serum stacks. Both routes now validate the locked rows before spending and update by row ID.

The default route retains its ingredient-only owned_items array and separate ITEM result. Missing ingredients and full results still return HTTP 400 RECIPE_ITEM_NOT_OWNED and ITEM_LIMIT_REACHED. Duplicate or malformed inventory returns HTTP 409 FAILED. Ambiguous sessions return HTTP 401 INVALID_SESSION. The route requires string identifiers and checks the exact session ID. No migration is needed.

Run `node --test --test-name-pattern="default.*crafting" test/shop.test.js` for the baseline checks. With nine Serums, a Battery and a Fleeb, simultaneous purchase and crafting must yield ten Serums. Either the wallet drops by 250 coins or both ingredients drop by one. A separate trigger failure checks rollback after spending both ingredients. The expected SQL error is ER_SIGNAL_EXCEPTION.

When migrations 022 and 023 are present, both profiles write a unique craft receipt in the inventory transaction. A lost commit reply returns the original success only if the server confirms that specific receipt on a new connection. An older receipt for the same player cannot confirm a new attempt. If verification fails, reload inventory before crafting again. Repeating the request can spend another set of ingredients. The default profile retains HTTP 500 RECIPE_USE_FAILED for an unconfirmed result and works without the optional tables.

## Reproduce

From pocket_mortys_nodejs with Docker available, use the sibling PHP checkout for the catalog and capture check. The runtime has no PHP dependency. See [data provenance](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/crafting-data.md) for the UnityPy extraction.

```sh
node tools/check-recipes.js ../../pocket-mortys-php-server
node --test test/crafting.test.js test/shop.test.js
node tools/android-server.js --check --trading --events --shop-preview
```

The launcher uses a disposable trainer, injects one of each chip ingredient after capture, crafts a replacement chip and checks an exhausted retry and profile reload. The fixtures also exercise concurrent use of the last ingredients, a shop race for the tenth Serum and rollback on a failed challenge update.

## Interrupted inventory changes

Apply migration 023 after 022 to extend the private collection receipt enum with craft and use-item. Existing absorb and release receipts keep their values. With only 022 installed, crafting and item use continue without receipt verification. The isolated database applies each migration twice.

Campaign crafting and world item use now save a unique receipt in the same transaction as inventory, Morty changes and challenge credit. If MariaDB loses the commit acknowledgement, Node checks that exact receipt, operation and owner on a fresh connection before returning the staged counts or sending a private challenge completion. An unconfirmed commit still returns HTTP 500. Legacy crafting and battle turns keep their existing handling.

A new request can spend again. After losing a response, read session/player-details and reconcile stacks, target HP and pending rewards before deciding whether to repeat the action. A worker restart requires a fresh login and room entry. Receipts are internal and retained until account deletion.

Run `node --test test/challenges.test.js test/collection-restart.test.js` from pocket_mortys_nodejs. The fault tests start with two sets of ingredients and two Serums and check both balances and challenge claims. The restart scenario evolves a Morty, crafts one Serum, then uses it on that Morty. Each commit is followed by process exit before the HTTP response.

## Crafting from room pickups

Run from the Node server directory. The first command reads local game
tables only. The others use the disposable MariaDB setup.

```sh
node tools/craft-coverage.js RecipeFullRecover RecipeSensationalSerum
node --test test/crafting.test.js
node tools/android-server.js --check --craft-journey
node tools/android-server.js --check --craft-journey --shop-preview --emulator "$adb" emulator-5616
```

The shared room and crate pool in `lib/pickup-pool.js` contains 17 item IDs
with positive drop weights. With repeat collection, 18 of 22 Android recipes
can be made from those drops. The planner prefers a direct drop when one
exists. It prints an ordered sequence and the required stock. The HTTP
test seeds each sequence with just its pickup ingredients, crafts all the
intermediate parts and checks the sole remaining stack in MariaDB.

| Recipe | Ingredients absent from room drops and recipe outputs |
| --- | --- |
| Breakfast Medley | Chicken Biscuit, Iced Coffee, Breakfast Burger |
| Spicy BBQ Pizza | Pizza Slice, BBQ Sauce, Jalapeno |
| Toxic Bundle | Benzene, Acetaldehyde, Formaldehyde |
| Vape Incinerating Rocket | Big Tube, Traffic Cone, Rocket Fuel |

These four recipes still accept existing stock. The coverage calculation
excludes previous saves, shop purchases and event rewards. No new distribution
rules are inferred from the recipe list.

The optional launcher journey uses UDP movement and collects generated
pickups until it has gained two Batteries, a Fleeb and a Turbulent Juice
Tube. The check stops with a diagnostic after 200 collections. Each pickup
must disappear and be replaced on the room stream. The trainer crafts a
Supercharged Battery and a Serum, then combines them into Sensational Serum.
The sale remains disabled pending Android price verification. Using it at
full health must fail without charge. The fixture then stages an injury at
one HP, uses the crafted item and checks saved HP, inventory and both
balances. Coins found in crates count toward the final balance.

## Android Quick Craft at the table

On Android 2.41.0 (602) with the isolated campaign server, stage one Battery,
one Fleeb and zero Serum before login. In dimension 2 face north at (23,21),
press A at the crafting table and select recipe 2, Serum. Choose Quick Craft.

Before the change, the trainer switched from WORLD to OCCUPIED when opening
the table. POST /session/recipe/use returned 409 FAILED. Unity displayed
?Failed to craft recipe.? Both ingredients remained and no receipt appeared.

With the same disposable save and ingredients on the updated server, the
request returned 200 while OCCUPIED. Unity showed one Serum. MariaDB had
zero Battery, zero Fleeb, one Serum and one craft receipt. The wallet stayed
at 33,000 coins and 144 coupons. Continue returned to the recipe with both
ingredients greyed out and Quick Craft disabled.

Run `node --test test/crafting.test.js` in the server directory. The menu
regression checks a missing state, an active battle while OCCUPIED, success
after the battle clears and an exhausted retry. The campaign handler keeps
the existing event encounter guard. The default crafting route is unchanged.

| Check | Local PNG SHA-256 |
| --- | --- |
| Menu | `04314a01047651cded32f9b1c00e13cd6ec8479db6332f7c7198b827d9abdf60` |
| Before fix | `b48eee23c5da8dbf487340cbf62fa685185f4f0327e4b19b777e18e26aeace6b` |
| Grant | `570e0b2d55ec84ffd56ea85ba1663badba775124211892099bb61fdcf4062c44` |
| Exhausted ingredients | `9712017ebd9aa19e648439a04f2ddf9664ecb569fd481e77450788797153bc47` |
