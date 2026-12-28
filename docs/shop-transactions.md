# Node shop transactions

[Baseline comparison](node-comparison.md) and [restoration goal](restoration-goal.md).

POST /session/buy-item takes session_id and item_id. The server sets quantity
and price. Success returns absolute coins and coupons and a result containing
type ITEM, item_id, final quantity, amount_received 1 and amount 1. No SSE
event is required. There is no request nonce. Repeated eligible requests
purchase one unit each. A stack holds up to ten.

The seven existing Node offers retain their prices. Great Serum requires
level 4. Pure Plutonic Rock costs 800 coins starting at level 7.
Sensational Serum remains unavailable pending a verified matching display.
The client cannot override balances, price or target player.

Invalid bodies use 400 BAD_REQUEST. Invalid sessions use 401 NOT_AUTHENTICATED.
Conflicts use 409 with ITEM_NOT_AVAILABLE, PLAYER_LEVEL, ITEM_LIMIT, NO_COIN,
NO_COUPON or FAILED for ambiguous or malformed stock and balances. SQL
errors use 500 SERVER_ERROR. Storage retains its original text error shape
and charges five coupons for up to 100 additional slots, capped at 750.

A pooled connection holds the account row lock through both writes. The
pickup transaction also reacquires that lock and checks the original room
before granting resources. Existing pickup position and SSE logic remain
in place. No schema changes or save conversion. Other writers, including
recipes and trades, still need integration checks.

## Isolated tests

Use Node 24 and Docker. From pocket_mortys_nodejs run

~~~sh
npm ci --ignore-scripts --no-audit --no-fund
node --test test/shop.test.js
~~~

The suite boots the real game entry point on loopback with the public IP
lookup, timers, UDP and dotenv disabled. It loads only the CREATE and ALTER
statements from pocket_mortys.sql into a disposable MariaDB 10.11 container.
It never connects to an existing game database. The deliberate failed insert
produces ER_SIGNAL_EXCEPTION. The cleanup removes the container.

On 2026-12-28 the original isolated handlers allowed 14 successful purchases
against a ten-unit cap and two successful charges against five coupons.
A failed insert left 750 of 1,000 coins and no item. All ten tests passed
after the repair on Node 24.20.0. Android UI, live pickup movement and
competing non-shop inventory writers remain unverified.
