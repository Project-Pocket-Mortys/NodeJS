# Storage Rick tutorial

The Android route is `POST /session/morty/slots/ftue` with only `session_id`. The isolated test profile returns a single integer field, `morty_slots`. The response cannot communicate battery stock. A subsequent player-details request returns the persisted item count and capacity.

The route is disabled by default and in the Android launcher. Only the disposable tutorial tests select `PM_NODE_GROWTH=campaign-v1` and `PM_NODE_STORAGE_TUTORIAL=peer-fixture`. Apply migration 015 after the other migrations to create the per-account receipt. Existing accounts and storage limits are unchanged.

## Evidence

Run `bash tools/research/ghidra-morty-storage.sh` from the PHP research checkout in default WSL. REA 6.8.0, Ghidra and independent ARM64 disassembly checked 23 targeted methods and 24 native ranges for Android 2.41.0. The [storage contract](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/morty-storage-contract.md) records the build hashes and callback layouts.

* Storage Rick interaction checks ItemBattery against ten at RVA `0x163fb28`. The request at `0x17a28e8` supplies no count, cost or completion flag.
* The callback at `0x17a7b9c` parses PlayeMortySlotsFTUEResponse. The code at `0x17a7c50` loads 750 regardless of the response. Player details at `0x1590428` and paid purchase at `0x17a7b04` also load 750.
* Android records completion locally. UI refresh, original battery consumption and behavior for existing paid upgrades are unresolved. A successful database test cannot demonstrate visible expansion on this build.

## Isolated rule and verification

The [peer implementation](https://github.com/molnarnoah/Pocket-Mortys-RE-Online/blob/f7b2a96aaaa134555790ff053660d2599c624de4/src/routes/pm.ts#L3029-L3055) supplies the ten-battery debit hypothesis. This test profile requires WORLD state outside combat, one unambiguous stack with at least ten batteries and room below the 750 cap. It deducts ten once, adds up to 100 slots on top of existing capacity and records the old and new limits. The server checks the receipt before the battery count on replay. Full storage, an active battle or invalid inventory cannot consume stock. Paid storage retains its five-coupon cost.

With migration 018 installed, the same transaction writes a unique MORTY_SLOTS_FTUE shop receipt with zero coins and zero coupons spent. The storage_tutorials row records the actual battery cost and prevents repeat grants. After a lost commit reply, only a confirmed receipt for this attempt returns the new slot count. An unavailable check returns HTTP 500 FAILED. Reload player details to check the slot count and battery balance. A replay after a saved exchange returns ALREADY_COMPLETED_FTUE. Installations with migration 015 but no shop receipts still support the one-time exchange without commit confirmation.

From `pocket_mortys_nodejs` run `node --test test/storage-tutorial.test.js` with Docker available. The fixtures exercise concurrent claims, separate accounts, rollback after a forced receipt failure, contention with crafting and paid upgrades, and a new account collecting batteries through HTTP pickups and SSE replacements. The last scenario sets the test trainer's position at each pickup and verifies the upgrade and inventory after a fresh login.

## Emulator network check

From `pocket_mortys_nodejs` with the emulator running and the [Android bridge](node-android-bootstrap.md) configured, run the following in PowerShell.

```powershell
$adb = '../../pocket-mortys-php-server/.research/emulator/sdk/platform-tools/adb.exe'
node tools/android-server.js --check --emulator $adb emulator-5616 --craft-journey --storage-tutorial-fixture
```

The disposable check starts with the [Serum crafting journey](node-crafting.md). If crates fill the Serum stack before crafting, the fixture stages an injury and uses one Serum through the normal item route to free a slot. The full-stack regression starts with ten Serums. It keeps the same account, spends the batteries required for crafting first, then collects generated pickups until the account has ten batteries. Each collection requires movement, an HTTP response and removal and replacement events. The test checks insufficient stock, the first exchange, replay rejection, reloaded capacity, all tracked stacks and both wallet balances. It allows up to 500 additional collections. The flag requires both `--check` and `--craft-journey`. It leaves the interactive server unchanged. This checks the emulator network path, with Unity display and tutorial completion still unverified.
