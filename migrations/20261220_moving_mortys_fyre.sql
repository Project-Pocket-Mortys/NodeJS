CREATE TABLE IF NOT EXISTS `moving_morty_passes` (
  `player_id` varchar(64) NOT NULL,
  `event_id` varchar(64) NOT NULL,
  `mode_id` varchar(64) NOT NULL,
  `shard_id` varchar(128) NOT NULL,
  `claimed` tinyint(1) NOT NULL DEFAULT '0',
  `last_cycle` int NOT NULL DEFAULT '0',
  `wild_morty_id` varchar(64) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`player_id`, `event_id`),
  UNIQUE KEY `uk_moving_morty_wild_id` (`wild_morty_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `fyre_events` (
  `event_id` varchar(64) NOT NULL,
  `starts_at` datetime NOT NULL,
  `ends_at` datetime NOT NULL,
  `response_json` longtext NOT NULL,
  `active` tinyint(1) NOT NULL DEFAULT '1',
  PRIMARY KEY (`event_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `fyre_offers` (
  `event_id` varchar(64) NOT NULL,
  `offer_id` varchar(64) NOT NULL,
  `offer_type` enum('ITEM','PACK') NOT NULL,
  `item_id` varchar(64) DEFAULT NULL,
  `currency` enum('COIN','COUPON') NOT NULL,
  `price` int unsigned NOT NULL,
  `rewards_json` longtext NOT NULL,
  `max_purchases` int unsigned DEFAULT NULL,
  `display_json` longtext DEFAULT NULL,
  PRIMARY KEY (`event_id`, `offer_id`),
  KEY `idx_fyre_offers_event_type_item` (`event_id`, `offer_type`, `item_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `fyre_purchases` (
  `player_id` varchar(64) NOT NULL,
  `event_id` varchar(64) NOT NULL,
  `offer_id` varchar(64) NOT NULL,
  `purchases` int unsigned NOT NULL DEFAULT '0',
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`player_id`, `event_id`, `offer_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `player_challenges` (
  `player_id` varchar(64) NOT NULL,
  `challenge_id` varchar(36) NOT NULL,
  `progress` int unsigned NOT NULL DEFAULT '0',
  `cooldown_expires` datetime DEFAULT NULL,
  `claimed_at` datetime DEFAULT NULL,
  PRIMARY KEY (`player_id`, `challenge_id`),
  KEY `idx_player_challenges_claimed` (`player_id`, `claimed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `arena_events` (
  `event_id` varchar(64) NOT NULL,
  `starts_at` datetime NOT NULL,
  `ends_at` datetime NOT NULL,
  `phase` varchar(32) NOT NULL DEFAULT 'active',
  `phase_ends_at` datetime NOT NULL,
  `starting_energy` int unsigned NOT NULL DEFAULT '100',
  `energy_refill_time_minutes` int unsigned NOT NULL DEFAULT '10',
  `battle_energy_cost` int unsigned NOT NULL DEFAULT '0',
  `battle_premium_energy_cost` int unsigned NOT NULL DEFAULT '0',
  `max_regen_energy` int unsigned NOT NULL DEFAULT '100',
  `maintenance` tinyint(1) NOT NULL DEFAULT '0',
  `active` tinyint(1) NOT NULL DEFAULT '1',
  PRIMARY KEY (`event_id`),
  KEY `idx_arena_events_schedule` (`active`, `starts_at`, `ends_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
