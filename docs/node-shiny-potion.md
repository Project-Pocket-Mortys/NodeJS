# Shiny Potion in isolated campaign fixtures

The shop sells ItemShinyPotion for five coupons. The new activation handler stays in maintenance by default. With `PM_NODE_GROWTH=campaign-v1` and `PM_NODE_SHINY_POTION=fixtures-v1`, test accounts can use a potion on deliberately marked wild spawns. Apply migration 014 after migrations 001 through 013. It adds one expiry per account and leaves existing accounts unchanged.

The generator keeps the 1 in 5,000 base Shiny roll. Only the disposable event check, explicit interactive potion fixture and targeted tests inject a fixture that marks the first Normal spawn when the room has no eligible spawn. The flag is assigned at creation, before join, room details and room events. The fixture does not change ordinary rooms. The original boost probability is unknown. Keep the fixture switch off for ordinary gameplay until a replacement rate is selected.

## Contract and evidence

From the PHP research checkout in default WSL run `bash tools/research/ghidra-shiny-potion.sh` with the extracted Android split and UnityPy environment. REA 6.8.0, the targeted Ghidra export and the Android bundle checks are described in the [native study](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/shiny-potion-contract.md). The 2.41.0 ARM64 library SHA-256 is `ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`.

* NetworkPlayerAPI.UseShinyPotion at RVA `0x17a423c` posts only session_id to `/session/use-shiny-potion`. The callback at `0x17a9240` reads quantity, shiny_potion_active, end_usage_time and shiny_potion_item_id. Quantity is the remaining stock. The typed UTC timestamp ends in Z.
* Player details return play_shiny_potion as null when inactive or a one-element array containing end_usage_time as UTC wall time without Z. The [Android time parser](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/shiny-potion-datetime.md) compares unnormalized ticks. An empty array is unsafe for the startup parser.
* The account lock covers stock, the two-hour database UTC deadline and one UseItemNumber increment on enabled boards. Battle use and stacking are rejected. The database deadline controls eligibility even without a connected client. With collection receipt migrations 022 and 023, a lost commit reply is checked against a unique use-item receipt. A verified commit returns the original quantity and deadline. An unavailable receipt check returns an error without emitting a completion event. Reload player details before retrying. An active deadline prevents a second debit.
* The variant getter at `0x158e478` supports conditional eligibility. Node snapshots Shiny for a Normal wild spawn only when shiny_if_potion is true and the trainer has an unexpired activation. The shared spawn stays unchanged. The test policy retains the selected variant through expiry and capture. Original capture behavior and overworld appearance remain unverified.

## Reproduce

From pocket_mortys_nodejs with Docker, run the following.

```powershell
node --test --test-name-pattern="Shiny Potion" test/challenges.test.js test/wild.test.js
node tools/android-server.js --check --events --shop-preview --trading
```

The second command buys and activates one potion using raid coupons and selects an eligible spawn from the join response. It checks that the shared Normal variant, eligibility, UTC deadline and private Shiny opponent survive a fresh login. The two-account test also checks that the next trainer without a potion fights the same spawn as Normal. The interactive launcher requires --events and --potion-fixture to enable activation. Neither command verifies Unity UI.


## Private expiry notification

The Android 2.41.0 ARM64 [transport trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/native-transport.json)
references `shiny-potion:shiny-potion-expired` in NetworkPlayerAPI.Connected
at 0x17a16cc and Disconnected at 0x17a1d48. In the Ghidra output described
above, ShinyPotionExpired at 0x17a6774 calls OnShinyPotionExpiry at
0x1772198 without reading fields from the event body. Node sends an empty
JSON object. The payload shape, timing and reconnect policy are replacement
choices. No original-server expiry capture is available.

In the enabled fixture, opening a stream checks for an active potion.
A successful use arms the current session's stream. While active it checks
the MariaDB UTC deadline once per second. The transition to inactive sends
one private event and stops polling. Stream replacement, close or a later
activation invalidates stale reads. No room broadcast or expired-row replay
is needed. After a disconnect the profile's null value indicates expiry.
The ordinary maintenance profile starts no watcher.

The emulator shell check with `--check --events` expires the disposable
trainer's potion in MariaDB after the second battle starts. It waits for
the private expiry event and stages a successful capture roll. The turn
and profile must retain the original Shiny opponent, spend one chip and
grant one Morty. Retrying the old move must fail. This verifies the Node
battle snapshot policy independently of the Android rendering code.

## Interactive Android inventory

Use the [Android inventory launch command](node-mega-seeds.md#interactive-android-inventory)
with two ItemShinyPotion in the isolated account. The seed switches are
optional. Open Items and use one potion. On emulator-5620, Android 2.41.0
(602) sent use-shiny-potion before leaving OCCUPIED. The server returned
200, deducted one potion and set a two-hour UTC expiry. Unity returned
to the world, showed the tutorial and displayed 1h 59m. Selecting Use
again showed the already-active warning with one potion remaining.
No second activation request appeared in the route log. The HTTP race
test independently verifies server rejection of overlapping activations.

To check the private expiry path, return to the world and set only the
disposable trainer's shiny_potions.expires_at to UTC_TIMESTAMP(6) minus
one second. The icon and timer disappeared within six seconds while
the displayed time had still been 1h 58m. No reconnect was needed.
This checks the UI response to early expiry, not natural elapsed time.

Local PNG evidence (SHA-256)

* potion-active `7b5eabc37c84c9b3cc7ebbba7232ab987b661d4893b4377a42e32fcb1a0d1388`
* potion-second `997896b7fe73dc2de4b187a5cc3f15eae4ff0c9e6003692c0aea95078bf1459e`
* potion-expired `6ca74c81c7a0ce2df32a9b6fb4275f29fa8b77ba5690cc3354ff64e1d3b40a2e`
