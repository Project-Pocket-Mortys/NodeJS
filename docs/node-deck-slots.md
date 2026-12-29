# Deck slot purchases

The existing Node configuration at `POST /decks/slots/config` supplies three starting decks, nine maximum and a price of ten coupons per additional slot. Registration, configuration and purchase now use the same values. No existing save is rewritten.

`POST /session/decks/slots/buy` takes a JSON object containing `session_id`. A successful purchase returns absolute values such as `{"deck_slots":4,"coupons":0}`. Buying adds capacity only. The existing `/session/deck/edit` route can populate and activate the new zero-based deck. On reload, `/session/player-details` returns the new capacity as `decks_owned`.

The account lock serializes the debit with shop purchases, storage and deck edits. The transaction changes only the coupon balance, deck limit and any enabled challenge progress. Under the [peer coupon spending rule](https://github.com/molnarnoah/Pocket-Mortys-RE-Online/blob/f7b2a96aaaa134555790ff053660d2599c624de4/src/routes/pm.ts#L3024), ten coupons count toward SpendPremium. Item purchase progress stays unchanged. The client supplies no purchase identifier. Each accepted request buys one slot, so a retry can buy another if both capacity and funds remain.

Errors use the nested `error.code` shape. Insufficient coupons and a full account return HTTP 400 with `NOT_ENOUGH_COUPONS` or `MAX_DECK_SLOTS`. Invalid sessions return HTTP 401 with `FAILED`. The HTTP statuses and cap-first check are local choices. The [PHP handler](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/session/decks/slots/buy/index.php) uses `MAX_DECKS_BOUGHT` for the cap. The Node route uses the Android enum spelling. The error UI still needs verification.

## Android 2.41.0 evidence

ARM64 libil2cpp.so SHA-256 `ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`. From the prepared PHP research checkout in default WSL, use REA 6.8.0 and the targeted Ghidra export.

```bash
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json
bash tools/research/ghidra-targeted.sh /tmp/node-deck-slots.json '.*PurchaseDeckSlot.*|PlayerPurchaseDeckResponse.*'
```

* NetworkPlayerAPI.PurchaseDeckSlot at RVA `0x17a2ae8` sets the request path to `/session/decks/slots/buy` and constructs AnonymousType0. Dumper type 1 names its only field `session_id`.
* The callback at RVA `0x17a7ce8` checks parse result 6, calls the coupon setter with response offset 0x14 and copies offset 0x10 to ownedDeckSlots at 0xbc. PlayerPurchaseDeckResponse, type 669, names those Int32 fields coupons and deck_slots. The ePurchaseDeckError enum, type 607, maps 6 to NONE and lists the error names above.

## Checks

From `pocket_mortys_nodejs`, run `node --test test/deck-slots.test.js test/challenges.test.js` with Docker available. The isolated tests cover the last slot, competing wallet spending, rollback, private challenge completion, editing the fourth deck and a fresh login. The combined `node tools/android-server.js --check --events --shop-preview --trading` rehearsal uses earned raid coupons to expand the deck limit before the final login. A Unity UI check should verify the new tab and coupon display after reconnecting.
