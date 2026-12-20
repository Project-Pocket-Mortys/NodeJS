<p align="center">
  <h1 align="center">Project Pocket Mortys</h1>
  <p align="center">
    Community-maintained backend server for Pocket Mortys
  </p>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/node.js-red?style=for-the-badge&amp;logo=nodedotjs" />
  <img src="https://img.shields.io/badge/license-GPLv3-blue?style=for-the-badge&amp;logo=github" />
</p>

---

## Overview

**Project Pocket Mortys** is an independent, community-maintained backend server implementation for **Pocket Mortys**.

The project aims to preserve and restore online functionality by providing an alternative backend infrastructure capable of handling the services required by the game client.

The project is continuously being developed, with additional gameplay systems and features being restored or implemented over time.

## Requirements

The server requires the following software:

* **Node.js**
* **MySQL or MariaDB**
* **Apache or Nginx**

Depending on your deployment environment, additional system configuration may be required for networking, reverse proxying, HTTPS, databases, or other server infrastructure.

## Installation

Clone or download the repository to a directory of your choice.

If you are installing the server manually, make sure `package.json` and `server.js` are present in the same directory.

From the project directory, run:

```bash
npm install
```

This will install the currently required Node.js dependencies.

Once the dependencies have been installed, configure the server and database connection according to your environment before starting the server.

## To Do
* Add verified IV/EV and Morty base-stat data and use it consistently in battle calculations.
* Replace placeholder wild-battle/PvP damage with verified attack effects, accuracy, status, and stat calculations.
* Tune and verify wild-Morty catch rates against the original game.
* Finish and verify battle-friend invitations and PvP outcomes; persist results and implement XP/rewards.
* Implement battle items beyond Morty Chips and verify item consumption/effects.
* Implement raid and other event battles; the current boss route is only a stub.
* Implement Fight Pit battles, scoring, and rewards.
* Implement Morty release and Morty blending flows.
* Verify Morty-slot purchases and send room updates for any remaining party-position changes.
* Complete challenge progress tracking for all supported actions and verify player-specific cooldown/reward flows.
* Restore the Swap Shop.
* Populate current Gacha rotation data and scheduled Arena events; persist Arena scores and implement its battle/reward flow.

## Event setup

Event and player-specific challenge routes require the additional tables in
`migrations/20261220_moving_mortys_fyre.sql`. Run that migration against an existing database
before deploying this version; fresh installs can use the matching definitions in
`pocket_mortys.sql`.

### Moving Mortys

The server treats the event as a UTC daily schedule: it opens at 00:00 UTC, enters its grace
period at 21:00 UTC, and ends at the next midnight. A location cycle lasts 10 minutes.
These schedule values and the default entry prices are implementation assumptions, not confirmed
live-game values. Entry prices can be overridden with `MOVING_MORTYS_EASY_COST` (default 1000
coins) and `MOVING_MORTYS_HARD_COST` (default 5 coupons). The event's Morty comes from the
`asset_id` on the active `moving-mortys` row in `events`. A pass can be purchased once per player
per daily event; winning or catching its Morty grants the reward once.

### Summer's Van (Fyre)

Summer's Van has no verified live catalog or prices. Configure each event and offer in the
database. The event's `response_json` supplies the top-level client payload. If it contains an
empty `offers` array, the server fills it from `fyre_offers`, including each offer's configured
`display_json` fields and purchase/reward data. This is a best-effort listing shape; the original
client's exact Fyre offer schema has not been recovered. Add any client-specific card fields to
`display_json`. The offers table remains authoritative for purchase validation and rewards.
Offer rewards currently support `ITEM`, `COIN`, and `COUPON`.

For example, after running the migration:

```sql
INSERT INTO fyre_events (event_id, starts_at, ends_at, response_json)
VALUES (
  'summer-van-example',
  '2099-12-20 00:00:00',
  '2099-12-27 00:00:00',
  '{"event_id":"summer-van-example","offers":[]}'
);

INSERT INTO fyre_offers
  (event_id, offer_id, offer_type, item_id, currency, price, rewards_json, max_purchases)
VALUES
  ('summer-van-example', 'battery-single', 'ITEM', 'ItemBattery', 'COIN', 100, '[{"type":"ITEM","item_id":"ItemBattery","amount":1}]', NULL),
  ('summer-van-example', 'starter-pack', 'PACK', NULL, 'COUPON', 2, '[{"type":"ITEM","item_id":"ItemBattery","amount":2},{"type":"COIN","amount":100}]', 1);
```

Replace the example dates, prices, rewards, and listing JSON with the intended event catalog.
Purchases are rejected outside the configured event window and use the database offer ID and
price, not client-submitted prices.

Gacha promotion information is built from the active `gacha_promos` schedule and its related
Morty, attack, and drop-rate tables. Set future promotion periods and populate those tables to
rotate content; when no promotion is active, the endpoint reports no active promo.

Arena event listings are read from `arena_events`. Add a row with UTC `starts_at`, `ends_at`,
and `phase_ends_at` values; only active events within their schedule window are returned.

## Contributing

Contributions are welcome.

- Submit a pull request (Code MUST be tested and confirmed working)
- Improve server stability and performance
- Enhance documentation
- Assist with protocol analysis and reverse engineering

## Legal Disclaimer

This project is **unofficial** and is **not affiliated with or endorsed by** Adult Swim, Turner Broadcasting, or the original Pocket Mortys developers.

All trademarks, service marks, and copyrighted assets belong to their respective owners. This repository does not distribute proprietary game assets.

This project is intended for educational, research, and preservation purposes.

## License & Attribution

This project is licensed under the **GNU General Public License v3.0 (GPLv3)**.

You are free to use, fork, clone, modify, and redistribute this project, provided that all applicable terms of the GPLv3 are followed.

Any modified, forked, or derivative version of this project that is distributed or made available to others must remain **open source** and must comply with the corresponding source-code and licensing requirements of the GPLv3. Source code for such versions must be made available in accordance with the GPLv3.

**Credit to the Project Pocket Mortys Team must remain clearly and visibly displayed to users. Attribution must not be removed, hidden, obscured, or altered in a way that prevents users from readily identifying the original project.**

The required attribution is:

**Project Pocket Mortys Team**
https://github.com/Project-Pocket-Mortys

This attribution should remain prominently visible in the software, documentation, website, application, or other user-facing interface where the project or a derivative work is used, as reasonably applicable.

Nothing in this notice limits the rights granted by the GPLv3. The complete terms governing the use, modification, and redistribution of this project are provided by the **GNU General Public License v3.0**.

---

<p align="center">
  <strong>Project Pocket Mortys</strong><br>
  Community-maintained server preservation project
</p>