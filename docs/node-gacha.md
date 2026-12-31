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

The isolated launcher accepts --gacha-fixture with --check or --route-app.
Both use fixed draws. Only --check supplies 60 synthetic coupons after
the ordinary login checks. No real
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
and fixed results are test policies. Random selection, promo odds and eligibility remain unverified.
See the Android checks below for duplicate items and Day Care.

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


## Win Mortys on the Android emulator

On emulator-5620, Android 2.41.0 (602) requested /session/gacha-info and
Cust1605801458922.png successfully. Unity then exited before a draw.
The ARM32 crash stack included libil2cpp.so PCs 0xeea9cc and 0xec05b0.
The matching dumper-arm32/script.json places them in
NetworkHTTPResponse.get_texture (+0xc4) and the LoadGenericImageAndCache
callback (+0x444). The ARM32 library SHA-256 was
`d51c2884f6a3045febfa1434ffdc83e4775ebaa8790fe4153fa1a1660b3742e7`.
This identifies a failure in the texture path on the emulator. It does
not establish a corrupt image or a crash on physical devices.

To review the corresponding ARM64 control flow, use the prepared PHP
checkout in default WSL with the REA and Ghidra versions above.

```sh
bash tools/research/ghidra-targeted.sh /tmp/win-menu.json '^(MPGachaState.*NetPromotionGachaInfoLoadedHandler.*|MPGachaUI..SetPromotionBar|GachaData..Cast|GachaHeroBar..SetUp)$'
```

GachaData.Cast (0x1580890) parses the supplied keys. The loaded handler
(0x15ade60) installs the products and skips the image request when there
is no promotion. GachaHeroBar.SetUp (0x14b9840) selects the default
banner when both the promotion and texture are absent. The interactive
--route-app fixture omits gacha_promo and sets gacha_promo_chance to
the string zero. The normal catalog and --check retain the promo.

For interactive testing run the following from pocket_mortys_nodejs with
a disposable campaign profile and the Android routing prerequisites.

```sh
node tools/android-server.js --route-app --gacha-fixture --shop-preview --events --hunt-swap-stop --hunt-text-preview --trading --park-peer-fixture --emulator "$adb" emulator-5620
```

Open Win Mortys from the MortyPad. Unity enters OCCUPIED. The fixture
accepts that state or WORLD, subject to battle and event checks.
All three overview buttons showed Free. The confirmation screens showed
5, 15 and 40 coupons. To inspect the two labels in the PHP checkout run

```sh
bash tools/research/ghidra-targeted.sh /tmp/win-price.json '^(GachaProductData..Cast|GachaPullBtn..SetUp|GachaProductPopupBuyButton..SetUp|MPGachaProductPopupUI..SetUp)$'
```

GachaPullBtn.SetUp (0x14ba354) uses SALESMAN_RICK_CUSTOMIZE_FREE.
MPGachaProductPopupUI.SetUp (0x15af140) reads product cost at +0x18
and GachaProductPopupBuyButton.SetUp (0x14bde58) converts the integer
to text. Treat the overview as misleading. Keep draws isolated until
pricing communication and a real reward policy are resolved.

The test account started with 144 coupons, 33,000 coins, four Mortys
and four Pure Serums. Check the following in order.

| Confirmed cost | Android result | Coupons | Pure Serums | Owned Mortys | Receipts |
| --- | --- | ---: | ---: | ---: | ---: |
| 5 | Three level-32 Mortys sent to Day Care | 139 | 5 | 7 | 1 |
| 40 | Club Rick unavailable, HTTP 409, ten items would exceed capacity | 139 | 5 | 7 | 1 |
| 15 | Separate Pure Serum x1 slots and seven level-32 Mortys | 124 | 9 | 14 | 2 |

After force-stopping Unity during the final reward sequence and reconnecting
to multiplayer, /session/player-details returned 33,000 coins, 124 coupons,
nine Pure Serums and all 14 Mortys. These are deterministic test results.
Local screenshot SHA-256 values follow. Raw screenshots stay outside Git.

| Screen | SHA-256 |
| --- | --- |
| Overview | `e6a3437abf52cba6ea9cb914139122502e41f87594ba704c2936e69cf1c35668` |
| Five coupons | `59846b1f790f45136413baf275d5543bd258e5b9d21e930c8e13a7d5c5ac8dab` |
| Day Care | `37e6af64955212a2fb42e5742a04e6bb932c7637e51032a78aad763d1039b0ea` |
| Forty coupons | `e32604e6debadd6c01f906d2064015179e809fad6216b03b23f50b6ef6d9a5ed` |
| Overflow | `5178cba06ffa1f7086ba6627b7c056af2ecc171570b5647e3fd9489c818c8d4c` |
| Fifteen coupons | `1418aece78f417de8782a04e5439d401e6b9887e302c136c8e218b40aba66d96` |
| Duplicate items | `0c397477d42a14ed320f953b238aebb82394e6a3a0346d733128939cef9f0208` |
| Drone Morty | `f00586be9f0f46226027e51cc85e7ce7cc0c5f6623c23d455c4916ccac25245d` |

## Delayed pack responses

Run `node --test --test-name-pattern="delayed pack" test/gacha.test.js`
from pocket_mortys_nodejs. The tests use two real HTTP purchases against
the disposable database. They hold the first reply until the second
purchase commits. The second draw is intentional. A lost client response
still needs a profile reload before deciding whether to buy again.

With 40 coupons, two 15-coupon packs leave ten. The delayed reply used to
report 25. The purchase now reads coupons and the awarded item stacks in
one query after commit or receipt recovery, using the same refresh as
ranked payouts. For alternating Pure Serum and Halzinger awards, the
first pack's four quantities change from 1, 1, 2, 2 to 1, 1, 4, 4.
Android applies each item separately in order. Only its final occurrence
sets the lasting total. The original amounts, item order and Morty IDs
stay intact. Both purchases store 14 distinct Mortys in total, two
receipts and 30 points toward the weekly spend challenge.

Consuming the last Pure Serum before a reply returns quantity zero and
amount_received one. A changed session, ambiguous inventory or read
failure leaves the committed response intact. The refresh cannot correct
a response delayed in transit after the last database read. The normal
server still has no draw provider.

The --check --gacha-fixture command above passed on emulator-5616 after
the change, including 155 bundles, all three packs, a full-stack retry,
20 stored grants, Agent evolution and the restored deck. This runs
through emulator sockets. The delayed replies are HTTP and MariaDB
tests, separate from the earlier interactive Unity menu observations.
