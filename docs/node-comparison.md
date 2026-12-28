# Node and PHP baseline comparison

[Node main](https://github.com/Project-Pocket-Mortys/NodeJS/blob/3c3709ccc1097bc4bf8d1301d201a07e59c11bb9/pocket_mortys_nodejs/official_game_server.js)
at 3c3709c is the implementation target. Compare it with
[PHP main](https://github.com/Project-Pocket-Mortys/PHP/tree/9ff1a116e41e809172e63d983558cee9c662dc75)
and [PHP draft work through PR 135](https://github.com/Project-Pocket-Mortys/PHP/tree/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251).
The drafts include isolated research profiles. Their presence does not
establish deployed functionality or original game rules.

Node declares 66 literal paths in official_game_server.js. Of those, 51
match PHP main directory routes and 60 match PHP draft routes. Count
top-level app.get/post/all/put/delete string literals and compare exact
paths to directories containing index.php, excluding tools and tests.
This excludes the PHP root and other Node entry points. Path matches alone
say nothing about compatible behavior.

| Area | Node at baseline, line numbers in the pinned server | PHP comparison and Node acceptance gate |
| --- | --- | --- |
| Shop | 1404 and 6415 return persisted balances. Seven offers. Stock and wallet writes can commit separately. | PHP main returns constants. PHP drafts lock purchases. Test rollback, eligibility, competing debits and reload. |
| Evolution | No absorb handler. Attacks live in owned_morties.attacks_array in the SQL dump. | PHP has an absorb path and drafts transform species. Preserve Node attack JSON, donor locks and deck order. Verify created and modified results. |
| Growth | 808-919 has XP helpers. 5260-5269 uses bot-specific input and fixed stat increments. | Compare generated IV/EV fixtures, level bounds, attacks and post-evolution XP against PHP drafts. Preserve existing Node saves. |
| Wild | 3388 and 4075 start and advance battles. 3641 uses fixed stats. 4527-4562 projects chip use without a matching debit. | Persist a single capture, item cost and turn receipt. Exercise interrupted turns, duplicate requests and reconnects. |
| Bots and challenges | 6879 validates positions and starts PvB, beyond PHP main's success stub. 6157-6282 lacks durable player claim state. | Preserve position checks. Test private progress, reset boundaries and one atomic reward per claim. |
| Fight Pit and raids | 7257 returns success for boss entry. 7723-8512 includes static schedules and queries for energy and pending rewards tables absent from the dump. | Reconcile schema before enabling entries. Verify scoring, rankings, costs, simultaneous damage and cooldown claims. |
| Moving and dimensions | 8513-8682 lists events and responds to pass requests without a durable purchase. No hunt battle route. 5696-5861 uses fixed completion results. | Verify private passes, retries, and persisted quest steps. Check hasFTUERewardsBeenDispensed and reward arrays against Android. |

The Node service uses in-process maps for rooms, streams and fights. Keep
working transport intact. Test restart and replay before promising durable
delivery. Reference the [seven milestones](restoration-goal.md) for scope.
No PHP code or migrations should be copied without checking Node storage.

## Shop evidence

The Android mpdata.assetbundle in both trees has Git blob
87c73334aaeef61ea20e107c52fb2398f07ec5c4. The
[PHP Android shop analysis](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/shop-transactions.md)
documents pricing and eligibility. Keep Sensational Serum unavailable until
the actual served client displays the approved 1,000 coins. No real purchase
flow is involved.
