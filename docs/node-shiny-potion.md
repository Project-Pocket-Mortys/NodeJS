# Shiny Potion in isolated campaign fixtures

The shop sells ItemShinyPotion for five coupons. The new activation handler stays in maintenance by default. With `PM_NODE_GROWTH=campaign-v1` and `PM_NODE_SHINY_POTION=fixtures-v1`, test accounts can use a potion on deliberately marked wild spawns. Apply migration 014 after migrations 001 through 013. It adds one expiry per account and leaves existing accounts unchanged.

The normal generator has a 1 in 5,000 base Shiny roll. It does not yet mark extra potion-eligible spawns. The original boost probability is unknown. Keep the fixture switch off for ordinary gameplay until a replacement rate is selected.

## Contract and evidence

From the PHP research checkout in default WSL run `bash tools/research/ghidra-shiny-potion.sh` with the extracted Android split and UnityPy environment. REA 6.8.0, the targeted Ghidra export and the Android bundle checks are described in the [native study](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/shiny-potion-contract.md). The 2.41.0 ARM64 library SHA-256 is `ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`.

* NetworkPlayerAPI.UseShinyPotion at RVA `0x17a423c` posts only session_id to `/session/use-shiny-potion`. The callback at `0x17a9240` reads quantity, shiny_potion_active, end_usage_time and shiny_potion_item_id. Quantity is the remaining stock. The typed UTC timestamp ends in Z.
* Player details return play_shiny_potion as null when inactive or a one-element array containing end_usage_time as UTC wall time without Z. The [Android time parser](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/shiny-potion-datetime.md) compares unnormalized ticks. An empty array is unsafe for the startup parser.
* The account lock covers stock, the two-hour database UTC deadline and one UseItemNumber increment on enabled boards. Battle use and stacking are rejected. There is no background expiry job.
* The variant getter at `0x158e478` supports conditional eligibility. Node snapshots Shiny for a Normal wild spawn only when shiny_if_potion is true and the trainer has an unexpired activation. The shared spawn stays unchanged. The test policy retains the selected variant through expiry and capture. Original capture behavior and overworld appearance remain unverified.

## Reproduce

From pocket_mortys_nodejs with Docker, run the following.

```powershell
node --test --test-name-pattern="Shiny Potion" test/challenges.test.js test/wild.test.js
node tools/android-server.js --check --events --shop-preview --trading
```

The second command buys and activates one potion using raid coupons and marks one temporary spawn as eligible. It checks that the same UTC deadline and Shiny opponent survive a fresh login. The interactive launcher leaves fixture activation disabled. Neither command verifies Unity UI.
