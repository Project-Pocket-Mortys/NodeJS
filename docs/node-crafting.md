# Multiplayer crafting on Node

The existing Node recipes agree with all 22 entries in the Android 1011 multiplayer RecipeInfo export. Both profiles now read lib/recipes.json. The default handler retains its existing ingredient-only response and string ITEM type. The isolated PM_NODE_GROWTH=campaign-v1 handler follows the [Android callback](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/crafting-contract.md) and [Quick Craft capture on the PHP replacement](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/crafting-capture.json). The capture verifies one Serum craft against PHP. Android UI acceptance against Node remains open.

POST /session/recipe/use takes session_id and a case-sensitive recipe_id. The server resolves the ingredients and result. One accepted request crafts one item. There is no request identifier. Repeating the request can craft again if ingredients and capacity remain.

* Return absolute counts in owned_items for every ingredient, including exhausted stacks, followed by the result. result.type is 3 and result.quantity is the final stack size. Both amount and amount_received are 1.
* With Battery 1, Fleeb 1 and Serum 1, RecipeSerum returns Battery 0, Fleeb 0 and Serum 2. test/quick-craft.json contains the sanitized exchange used by the HTTP regression.
* Unknown recipes return RECIPE_ID_INVALID. Insufficient ingredients return RECIPE_ITEM_NOT_OWNED. Results above ten return RECIPE_ITEM_RESULT_LIMIT. Invalid state, malformed input and ambiguous stacks return FAILED. These enum names come from Android. Status codes and WORLD-only eligibility follow the [PHP policy](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/crafting-implementation.md).
* The account lock serializes purchases and crafting. Lock touched inventory rows, reject duplicate or out-of-range counts and commit both changes with any Craft challenge progress. Only the owner receives challenge:complete on crossing the target. No challenge assignment is required to craft.

## Reproduce

From pocket_mortys_nodejs with Docker available, use the sibling PHP checkout for the catalog and capture check. The runtime has no PHP dependency. See [data provenance](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/crafting-data.md) for the UnityPy extraction.

```sh
node tools/check-recipes.js ../../pocket-mortys-php-server
node --test test/crafting.test.js test/shop.test.js
node tools/android-server.js --check --trading --events --shop-preview
```

The launcher uses a disposable trainer, injects one of each chip ingredient after capture, crafts a replacement chip and checks an exhausted retry and profile reload. The fixtures also exercise concurrent use of the last ingredients, a shop race for the tenth Serum and rollback on a failed challenge update.
