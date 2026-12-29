# Multiplayer coupon packs

Node main at 3c3709c advertises three packs through POST /session/gacha-info.
The catalog in lib/gacha-catalog.js retains those values, the existing promo
and the seven-day display window. The ordinary server now answers POST
/session/gacha with HTTP 409 and error.code FAILED for an authenticated
account. It never charges for a disabled draw.

## Android contract

The Android 2.41.0 ARM64 library inspected with REA 6.8.0 has SHA-256
`ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`.
Targeted Ghidra 12.1.4 output and the metadata 31 type map establish the
following client behavior.

| Evidence | Meaning |
| --- | --- |
| NetworkGeneralAPI.PurchaseMultiplayerGacha at RVA 0x179a060 | Constructs /session/gacha with anonymous type 25. TypeDef 26 names session_id and gacha_id. |
| Callback at 0x179c820 | Parses the HTTP response. On success it passes the result array to MPRewardData.GetRewardDatasForDictArray with source 7, applies the rewards and sets the returned coupon balance. |
| PlayerUseGachaResponse, TypeDef 680 | Int32 coupons at offset 0x10 and dictionary array result at 0x18. |
| ePullMultiplayerGachaError, TypeDef 569 | UNKOWN 0, INSUFFICIENT_COUPONS 1, FAILED 2 and NONE 3. |

From the PHP reference checkout with the existing extraction in default WSL, run

```sh
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json
bash tools/research/ghidra-targeted.sh /tmp/node-gacha.json '.*(PurchaseMultiplayerGacha|LoadMultiplayerGachaInfo).*'
bash tools/research/ghidra-targeted.sh /tmp/node-pack.json '^(RewardData..[.]ctor|MPRewardData..(Cast|GetRewardDatasForDictArray)|MPPlayerData..ApplyRewardData|MPRewardUI..CreateRewardContent|Reward(Morty)?ScrollElement..SetUp).*'
```

### Applying a pack in order

At 0x165ef50 the client creates one reward per result dictionary in array
order. The constructor at 0x1582714 initializes both amount fields to the
supplied zero. Cast at 0x165e340 reads `amount` and `amount_received`.
The fixture supplies one of each for a single stored Morty. This describes
the grant and does not establish the original server's response.
MPRewardUI.CreateRewardContent (0x15db818) calls the Morty element setup
(0x14e0300), which delegates to RewardScrollElement.SetUp (0x14e0808).
That method formats the offered amount when a quantity label exists.
Whether the shipped prefab shows that label still needs a Unity check.

ApplyRewardDatas at 0x15923a4 applies each entry in turn. The item path
at 0x1592594 assigns the returned `quantity`. For example, starting with
one Serum, four more draws return totals 2, 3, 4 and 5. Adding those
totals together would give the wrong inventory.

The emulator check starts with 60 synthetic coupons. Packs 1 and 2 leave
40 coupons and add five Pure Serums. Pack 3 then fails because ten more
would overflow the stack. The check reloads the earlier grants, stages
one-HP injuries on the disposable lead and uses each Serum through
`/session/use-item`. Retrying the purchase now grants all ten items and
ten Mortys. The resulting zero balance blocks another purchase.

The driver tracks all 20 awarded Mortys by owned ID across reloads. It
puts one of pack 3's four Agents in the active deck and absorbs the other
three. It checks the new Spy, retained XP, removal of the old IDs, deck
replacement and rejection of a replay, then restores the original deck.
The database test also compares the selected Agent's IVs and EVs before
and after evolution.

The weekly spend test attempts the third pack at each remaining Serum
count from five down to one. It verifies two purchase receipts and 20
points after each rejection. Only a successful retry creates receipt
three and reaches the 40-point cap. One claim grants two Great Serums.

The [PHP reference](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/session/gacha/index.php)
returns items first and may append Mortys to a deck. The [peer server](https://github.com/molnarnoah/Pocket-Mortys-RE-Online/blob/f7b2a96aaaa134555790ff053660d2599c624de4/src/routes/pm.ts#L1203-L1246)
uses storage and a different pool. Neither establishes the original allocation policy.

## Synthetic verification

Only the automated launcher accepts --gacha-fixture. It supplies fixed
draws and 60 synthetic coupons after the ordinary login checks. No real
purchase service is involved. The HTTP tests exercise all three packs.

| Product | Coupon cost | Items | Mortys |
| --- | ---: | ---: | ---: |
| GachaMPProduct1 | 5 | 1 | 3 |
| GachaMPProduct2 | 15 | 4 | 7 |
| GachaMPProduct3 | 40 | 10 | 10 |

The fixture selects Pure Serum and level-32 Normal Mortys. Guaranteed
division 2 uses Birding Man in packs 1 and 2 and Agent in pack 3.
Divisions 3 and 4 use Chick and Robot Chicken respectively.
Unrestricted slots use Drone. Each stored fighter gets an independent
identity, campaign stats, zero EVs, learned attacks and dex ownership.
A purchase leaves the deck unchanged. The transaction locks the account, rejects battles,
checks storage, debits coupons, grants every slot and advances SpendPremium.
Full stacks or a failed write roll everything back. The HTTP status choices
and fixed results are test policies. Random selection, promo odds, eligibility,
duplicate item presentation and the Unity reward screen remain unverified.

Apply optional migration 026 after 023 to add gacha to collection_receipts.
A lost acknowledgement can then be reconciled by transaction UUID before
publishing rewards. The Android request has no purchase nonce. A separate
request can spend again. Reload the profile before deciding to retry.

Run from pocket_mortys_nodejs with the [integration prerequisites](node-integration.md).

```sh
node --test test/gacha.test.js test/disabled-events.test.js
node tools/android-server.js --check --gacha-fixture --emulator "$adb" emulator-5616
node tools/check-gacha.js /path/to/Android/mpdata.assetbundle /path/to/Pocket-Mortys-RE-Online
```

The comparison pins the Android 1011 mpdata digest and reads only JSON
literals from the peer revision. Its 563 species match Android divisions
except for the excluded starter. All 51 Android ItemInfo rows have in_gacha
set, including the four dimension quest items. All 12 unavailable
[recipe parts](node-crafting.md#crafting-from-room-pickups) have reward
bounds 1000 through 1000. None occur among Node's ten advertised item IDs.
The flag alone cannot establish drop eligibility. No pool expansion is enabled.
