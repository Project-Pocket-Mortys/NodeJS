-- phpMyAdmin SQL Dump
-- version 5.2.3deb1
-- https://www.phpmyadmin.net/
--
-- Host: localhost:3306
-- Generation Time: Jan 02, 2027 at 12:54 PM
-- Server version: 8.4.13-0ubuntu0.26.04.1
-- PHP Version: 8.5.4

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;

--
-- Database: `pocket_mortys`
--

-- --------------------------------------------------------

--
-- Table structure for table `arena_events`
--

CREATE TABLE `arena_events` (
  `event_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `starts_at` datetime NOT NULL,
  `ends_at` datetime NOT NULL,
  `phase` varchar(32) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'active',
  `phase_ends_at` datetime NOT NULL,
  `starting_energy` int UNSIGNED NOT NULL DEFAULT '100',
  `energy_refill_time_minutes` int UNSIGNED NOT NULL DEFAULT '10',
  `battle_energy_cost` int UNSIGNED NOT NULL DEFAULT '0',
  `battle_premium_energy_cost` int UNSIGNED NOT NULL DEFAULT '0',
  `max_regen_energy` int UNSIGNED NOT NULL DEFAULT '100',
  `maintenance` tinyint(1) NOT NULL DEFAULT '0',
  `active` tinyint(1) NOT NULL DEFAULT '1'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `arena_leaderboard`
--

CREATE TABLE `arena_leaderboard` (
  `event_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `player_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `username` varchar(64) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Player',
  `avatar` varchar(64) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'AvatarDefaultRick',
  `level` int NOT NULL DEFAULT '1',
  `shard_id` int NOT NULL DEFAULT '3',
  `score` int NOT NULL DEFAULT '1000',
  `arena_energy` int NOT NULL DEFAULT '100',
  `streak` int NOT NULL DEFAULT '0',
  `team_json` json NOT NULL,
  `last_battle_time` datetime(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `challenges`
--

CREATE TABLE `challenges` (
  `id` int NOT NULL,
  `challenge_id` varchar(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `target` int DEFAULT '0',
  `reward_type` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `reward_amount` int DEFAULT '0',
  `reward_id` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `reward_parameters` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `cooldown` int DEFAULT '0',
  `is_daily` tinyint(1) DEFAULT '1',
  `tag` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `tag_id` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `challange_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `progress` int DEFAULT '0',
  `cooldown_expires` timestamp NULL DEFAULT NULL,
  `in_cooldown` tinyint(1) DEFAULT '0',
  `end_time` timestamp NULL DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `challenges`
--

INSERT INTO `challenges` (`id`, `challenge_id`, `target`, `reward_type`, `reward_amount`, `reward_id`, `reward_parameters`, `cooldown`, `is_daily`, `tag`, `tag_id`, `challange_name`, `progress`, `cooldown_expires`, `in_cooldown`, `end_time`) VALUES
(1, '9e5d1da5-e8d1-46a0-bb66-3ffc6b9c21ee', 3, 'COUPON', 1, NULL, NULL, 0, 1, 'BattleWinPvWM', NULL, NULL, 0, NULL, 0, '2027-01-03 04:59:59'),
(2, '98d200db-fb67-46df-94ea-d73667b52ec0', 1, 'ITEM', 1, 'ItemGreatSerum', NULL, 0, 1, 'PurchaseItemName', 'ItemPoisonCure', NULL, 0, NULL, 0, '2027-01-03 04:59:59'),
(3, '7c812c30-29d4-47d1-bd83-31c25ce921ff', 1, 'COIN', 200, NULL, NULL, 0, 1, 'PurchaseItemName', 'ItemGreatSerum', NULL, 0, NULL, 0, '2027-01-03 04:59:59'),
(4, 'a0d87751-c5d3-46a7-b9c6-d12607ec514b', 1, 'COIN', 500, NULL, NULL, 0, 1, 'UseItemName', 'ItemMegaSeedLevelUp', NULL, 0, NULL, 0, '2027-01-03 04:59:59'),
(5, '5433a483-b571-448d-a096-19d097f55447', 4, 'COIN', 100, NULL, NULL, 0, 1, 'BattleCompleteArena', NULL, NULL, 0, NULL, 0, '2027-01-03 04:59:59'),
(6, '783a59bc-7694-4124-8ca3-baca6f7e9b47', 2, 'COIN', 200, NULL, NULL, 0, 1, 'EvolveMorty', NULL, NULL, 0, NULL, 0, '2027-01-03 04:59:59'),
(7, 'b2cd638c-ef0c-4c47-bf3f-6b08ef6c07f1', 5, 'COIN', 100, NULL, NULL, 0, 1, 'WildMorty', NULL, NULL, 0, NULL, 0, '2027-01-03 04:59:59'),
(8, '715473f3-bf86-4310-b5b7-163e324feaa2', 4, 'COIN', 100, NULL, NULL, 0, 1, 'BattleCompleteArena', NULL, NULL, 0, NULL, 0, '2027-01-03 04:59:59'),
(9, '5c27e488-3a08-43cd-b40e-323168e772eb', 5, 'ITEM', 1, 'ItemCable', NULL, 0, 1, 'BattleCatchPvWMElement', 'Rock', NULL, 0, NULL, 0, '2027-01-03 04:59:59'),
(10, '9b99c800-b69f-44e3-b7e1-651644e94b83', 1, 'ITEM', 1, 'ItemParalysisCure', NULL, 0, 1, 'UseItemName', 'ItemPoisonCure', NULL, 0, NULL, 0, '2027-01-03 04:59:59');

-- --------------------------------------------------------

--
-- Table structure for table `completed_trades`
--

CREATE TABLE `completed_trades` (
  `id` int NOT NULL,
  `completed_trade_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `request_player_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `offer_player_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `morty_request_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `morty_offer_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `trade_offer_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `trade_request_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `is_free_trade` tinyint(1) DEFAULT '1',
  `fulfilled_at` datetime DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `decks`
--

CREATE TABLE `decks` (
  `id` int NOT NULL,
  `player_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `deck_id` int DEFAULT NULL,
  `owned_morty_ids` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `deck_config`
--

CREATE TABLE `deck_config` (
  `id` int NOT NULL,
  `config_id` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'MP',
  `starting_deck_slots` int NOT NULL DEFAULT '3',
  `max_deck_slots` int NOT NULL DEFAULT '9',
  `cost_additional_slot` int NOT NULL DEFAULT '10'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `deck_config`
--

INSERT INTO `deck_config` (`id`, `config_id`, `starting_deck_slots`, `max_deck_slots`, `cost_additional_slot`) VALUES
(1, 'MP', 3, 9, 10);

-- --------------------------------------------------------

--
-- Table structure for table `events`
--

CREATE TABLE `events` (
  `id` int NOT NULL,
  `is_raid` int NOT NULL DEFAULT '0',
  `event_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `shard_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `current_state` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `world_id` int DEFAULT NULL,
  `spawn_location` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `boss_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `asset_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `threat_lvl` int DEFAULT NULL,
  `total_damage` bigint DEFAULT NULL,
  `initial_health` bigint DEFAULT NULL,
  `max_health_bars` bigint DEFAULT NULL,
  `event_state_next_timestamp` timestamp NULL DEFAULT NULL,
  `has_ran` tinyint(1) DEFAULT '0',
  `permit_start` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `permit_buy_in` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `ticket_buy_in` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `events`
--

INSERT INTO `events` (`id`, `is_raid`, `event_id`, `shard_id`, `current_state`, `world_id`, `spawn_location`, `boss_id`, `asset_id`, `threat_lvl`, `total_damage`, `initial_health`, `max_health_bars`, `event_state_next_timestamp`, `has_ran`, `permit_start`, `permit_buy_in`, `ticket_buy_in`) VALUES
(1, 1, 'RaidBossKillerAsteroid_2025', '78496e72-fb88-11f0-b2fd-8b24d97da62f', 'build_up', 1, '37,58', 'killer_asteroid', 'RaidBossKillerAsteroid', 10, 0, 30860800, 60275, '2028-01-01 00:00:00', 0, '50', '1', '0'),
(5, 0, 'moving-mortys-test1', NULL, 'active', NULL, NULL, NULL, 'MortyMiami', NULL, NULL, NULL, NULL, '2026-12-31 19:39:29', 0, NULL, NULL, NULL);

-- --------------------------------------------------------

--
-- Table structure for table `friend_list`
--

CREATE TABLE `friend_list` (
  `id` int NOT NULL,
  `player_id_a` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `player_id_b` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `pending` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `direction` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `created` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `modified` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `fyre_events`
--

CREATE TABLE `fyre_events` (
  `event_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `starts_at` datetime NOT NULL,
  `ends_at` datetime NOT NULL,
  `response_json` longtext COLLATE utf8mb4_general_ci NOT NULL,
  `active` tinyint(1) NOT NULL DEFAULT '1'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `fyre_events`
--

INSERT INTO `fyre_events` (`event_id`, `starts_at`, `ends_at`, `response_json`, `active`) VALUES
('summer-van-test', '2026-12-18 00:00:00', '2026-12-26 00:00:00', '{\"phase\": \"ACTIVE\", \"reward\": [\"MortyArtCritic\", \"MortyTrover\", \"MortyShogun\", \"MortyRollerDisco\", \"MortyForty\"], \"van_id\": 1, \"event_id\": \"summer-van-test\", \"purchases\": 0, \"parameters\": {\"coord\": [9, 86]}, \"battles_won\": 0, \"dimension_id\": 1, \"summer_mortys\": [\"MortyAncient\", \"MortyEvilRabbit\", \"MortyThreeEye\", \"MortyHipster\", \"MortyRainbowShirt\"], \"battles_available\": 0}', 2);

-- --------------------------------------------------------

--
-- Table structure for table `fyre_offers`
--

CREATE TABLE `fyre_offers` (
  `event_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `offer_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `offer_type` enum('ITEM','PACK') COLLATE utf8mb4_general_ci NOT NULL,
  `item_id` varchar(64) COLLATE utf8mb4_general_ci DEFAULT NULL,
  `currency` enum('COIN','COUPON') COLLATE utf8mb4_general_ci NOT NULL,
  `price` int UNSIGNED NOT NULL,
  `rewards_json` longtext COLLATE utf8mb4_general_ci NOT NULL,
  `max_purchases` int UNSIGNED DEFAULT NULL,
  `display_json` longtext COLLATE utf8mb4_general_ci
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `fyre_offers`
--

INSERT INTO `fyre_offers` (`event_id`, `offer_id`, `offer_type`, `item_id`, `currency`, `price`, `rewards_json`, `max_purchases`, `display_json`) VALUES
('summer-van-test', 'item_0', 'ITEM', 'ItemMegaSeedLevelUp', 'COUPON', 5, '[{\"type\":\"ITEM\",\"item_id\":\"ItemMegaSeedLevelUp\",\"amount\":1}]', NULL, NULL),
('summer-van-test', 'item_1', 'ITEM', 'ItemPureHalzinger', 'COUPON', 3, '[{\"type\":\"ITEM\",\"item_id\":\"ItemPureHalzinger\",\"amount\":1}]', NULL, NULL),
('summer-van-test', 'item_2', 'ITEM', 'ItemSuperchargedBattery', 'COUPON', 2, '[{\"type\":\"ITEM\",\"item_id\":\"ItemSuperchargedBattery\",\"amount\":1}]', NULL, NULL),
('summer-van-test', 'item_3', 'ITEM', 'ItemDarkEnergyBall', 'COUPON', 1, '[{\"type\":\"ITEM\",\"item_id\":\"ItemDarkEnergyBall\",\"amount\":1}]', NULL, NULL),
('summer-van-test', 'item_4', 'ITEM', 'ItemPureFleeb', 'COUPON', 1, '[{\"type\":\"ITEM\",\"item_id\":\"ItemPureFleeb\",\"amount\":1}]', NULL, NULL),
('summer-van-test', 'pack', 'PACK', NULL, 'COUPON', 15, '[{\"type\":\"ITEM\",\"item_id\":\"ItemFullRecover\",\"amount\":1},{\"type\":\"ITEM\",\"item_id\":\"ItemHalzinger\",\"amount\":1}]', 1, '[   {\"id\":\"pack_0\",\"sortorder\":0,\"type\":\"ITEM\",\"item_id\":\"ItemFullRecover\",\"quantity\":1},\n      {\"id\":\"pack_1\",\"sortorder\":1,\"type\":\"ITEM\",\"item_id\":\"ItemHalzinger\",\"quantity\":1},\n      {\"id\":\"pack_2\",\"sortorder\":2,\"type\":\"AVATAR\",\"player_avatar_id\":\"AvatarMrNimbus\"},\n      {\"id\":\"pack_3\",\"sortorder\":3,\"type\":\"MORTY\",\"morty_id\":\"MortyWineBoy\"},\n      {\"id\":\"pack_4\",\"sortorder\":4,\"type\":\"MORTY\",\"morty_id\":\"MortyGardener\"}\n    ]');

-- --------------------------------------------------------

--
-- Table structure for table `fyre_purchases`
--

CREATE TABLE `fyre_purchases` (
  `player_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `event_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `offer_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `purchases` int UNSIGNED NOT NULL DEFAULT '0',
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `gachas`
--

CREATE TABLE `gachas` (
  `id` int NOT NULL,
  `gacha_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `cost` int NOT NULL DEFAULT '0',
  `lvl_min` int NOT NULL,
  `lvl_max` int NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `gachas`
--

INSERT INTO `gachas` (`id`, `gacha_id`, `cost`, `lvl_min`, `lvl_max`) VALUES
(1, 'GachaMPProduct1', 5, 32, 34),
(2, 'GachaMPProduct2', 10, 32, 34),
(3, 'GachaMPProduct3', 30, 32, 34);

-- --------------------------------------------------------

--
-- Table structure for table `gacha_contents`
--

CREATE TABLE `gacha_contents` (
  `id` int NOT NULL,
  `gacha_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `reward` enum('ITEM','MORTY') CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `quantity` int NOT NULL DEFAULT '1',
  `division_guarantee` int DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `gacha_contents`
--

INSERT INTO `gacha_contents` (`id`, `gacha_id`, `reward`, `quantity`, `division_guarantee`) VALUES
(1, 'GachaMPProduct1', 'ITEM', 1, NULL),
(2, 'GachaMPProduct1', 'MORTY', 1, NULL),
(3, 'GachaMPProduct1', 'MORTY', 2, 2),
(4, 'GachaMPProduct2', 'MORTY', 1, 3),
(5, 'GachaMPProduct2', 'MORTY', 3, 2),
(6, 'GachaMPProduct2', 'ITEM', 4, NULL),
(7, 'GachaMPProduct2', 'MORTY', 3, NULL),
(8, 'GachaMPProduct3', 'MORTY', 4, 2),
(9, 'GachaMPProduct3', 'MORTY', 3, NULL),
(10, 'GachaMPProduct3', 'MORTY', 1, 4),
(11, 'GachaMPProduct3', 'MORTY', 2, 3),
(12, 'GachaMPProduct3', 'ITEM', 10, NULL);

-- --------------------------------------------------------

--
-- Table structure for table `gacha_content_items`
--

CREATE TABLE `gacha_content_items` (
  `id` int NOT NULL,
  `gacha_content_id` int NOT NULL,
  `item_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `gacha_content_items`
--

INSERT INTO `gacha_content_items` (`id`, `gacha_content_id`, `item_id`) VALUES
(1, 1, 'ItemMortyChip'),
(2, 1, 'ItemPureSerum'),
(3, 1, 'ItemHalzinger'),
(4, 1, 'ItemPureHalzinger'),
(5, 1, 'ItemFullRecover'),
(6, 1, 'ItemMrMeeseek'),
(7, 1, 'ItemMegaSeedAttack'),
(8, 1, 'ItemMegaSeedDefence'),
(9, 1, 'ItemMegaSeedSpeed'),
(10, 1, 'ItemMegaSeedLevelUp'),
(11, 6, 'ItemMortyChip'),
(12, 6, 'ItemPureSerum'),
(13, 6, 'ItemHalzinger'),
(14, 6, 'ItemPureHalzinger'),
(15, 6, 'ItemFullRecover'),
(16, 6, 'ItemMrMeeseek'),
(17, 6, 'ItemMegaSeedAttack'),
(18, 6, 'ItemMegaSeedDefence'),
(19, 6, 'ItemMegaSeedSpeed'),
(20, 6, 'ItemMegaSeedLevelUp'),
(21, 12, 'ItemMortyChip'),
(22, 12, 'ItemPureSerum'),
(23, 12, 'ItemHalzinger'),
(24, 12, 'ItemPureHalzinger'),
(25, 12, 'ItemFullRecover'),
(26, 12, 'ItemMrMeeseek'),
(27, 12, 'ItemMegaSeedAttack'),
(28, 12, 'ItemMegaSeedDefence'),
(29, 12, 'ItemMegaSeedSpeed'),
(30, 12, 'ItemMegaSeedLevelUp');

-- --------------------------------------------------------

--
-- Table structure for table `gacha_drop_rates`
--

CREATE TABLE `gacha_drop_rates` (
  `id` int NOT NULL,
  `gacha_promo_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `division` int NOT NULL,
  `chance` int NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `gacha_drop_rates`
--

INSERT INTO `gacha_drop_rates` (`id`, `gacha_promo_id`, `division`, `chance`) VALUES
(1, 'GachaMPPromo20230207_2026', 1, 80),
(2, 'GachaMPPromo20230207_2026', 2, 12),
(3, 'GachaMPPromo20230207_2026', 3, 6),
(4, 'GachaMPPromo20230207_2026', 4, 2);

-- --------------------------------------------------------

--
-- Table structure for table `gacha_promos`
--

CREATE TABLE `gacha_promos` (
  `id` int NOT NULL,
  `gacha_promo_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `period_start` int NOT NULL,
  `period_end` int NOT NULL,
  `image_url` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `drop_chance` decimal(8,6) NOT NULL DEFAULT '0.000000',
  `gacha_promo_chance` decimal(8,6) NOT NULL DEFAULT '0.000000',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `gacha_promos`
--

INSERT INTO `gacha_promos` (`id`, `gacha_promo_id`, `period_start`, `period_end`, `image_url`, `drop_chance`, `gacha_promo_chance`, `created_at`) VALUES
(1, 'GachaMPPromo20230207_2026', 1769438400, 1780042600, 'https://assets.bps-pmnet.com/Media/Promos/GachaBackgrounds/Cust1605801458922.png', 0.060000, 0.060000, '2026-02-05 21:09:03');

-- --------------------------------------------------------

--
-- Table structure for table `gacha_promo_attack_effects`
--

CREATE TABLE `gacha_promo_attack_effects` (
  `id` int NOT NULL,
  `promo_attack_id` int NOT NULL,
  `effect_type` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `stat` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `power` int DEFAULT NULL,
  `accuracy` decimal(6,4) DEFAULT NULL,
  `to_self` tinyint(1) DEFAULT NULL,
  `continue_on_miss` tinyint(1) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `gacha_promo_attack_effects`
--

INSERT INTO `gacha_promo_attack_effects` (`id`, `promo_attack_id`, `effect_type`, `stat`, `power`, `accuracy`, `to_self`, `continue_on_miss`) VALUES
(1, 1, 'Stat', 'Accuracy', 3, 0.9500, 1, NULL),
(2, 2, 'Hit', NULL, 85, 0.9500, NULL, 0),
(3, 2, 'Poison', NULL, NULL, 1.0000, NULL, NULL),
(4, 3, 'Stat', 'Speed', -2, 0.9500, NULL, NULL),
(5, 4, 'Hit', NULL, 90, 0.7500, NULL, 0),
(6, 4, 'Stat', 'Speed', 1, 0.7500, 1, NULL),
(7, 4, 'Stat', 'Attack', 1, 0.7500, 1, NULL),
(8, 5, 'Hit', NULL, 95, 0.9000, NULL, NULL),
(9, 6, 'Stat', 'Defence', 2, 0.9500, 1, NULL),
(10, 7, 'Hit', NULL, 15, 0.9500, NULL, NULL),
(11, 7, 'Hit', NULL, 20, NULL, NULL, NULL),
(12, 7, 'Hit', NULL, 30, 0.8000, NULL, NULL),
(13, 7, 'Hit', NULL, 35, 0.5000, NULL, NULL),
(14, 8, 'Stat', 'Attack', 2, 0.9500, 1, NULL),
(15, 9, 'Stat', 'Accuracy', 2, 0.8000, 1, NULL),
(16, 9, 'Stat', 'Attack', 2, 0.8000, 1, NULL),
(17, 10, 'Hit', NULL, 120, 0.9500, NULL, NULL),
(18, 11, 'Hit', NULL, 100, 0.9500, NULL, NULL),
(19, 12, 'Stat', 'Accuracy', 2, 0.9500, 1, NULL),
(20, 13, 'Stat', 'Defence', 2, NULL, 1, NULL),
(21, 13, 'Paralyse', NULL, NULL, 0.5000, NULL, 0),
(22, 13, 'Paralyse', NULL, NULL, NULL, 1, NULL),
(23, 14, 'Hit', NULL, 90, 0.9500, NULL, NULL),
(24, 15, 'Stat', 'Defence', 3, 0.9500, 1, NULL),
(25, 16, 'Paralyse', NULL, NULL, 0.6000, NULL, 0),
(26, 16, 'Stat', 'Attack', -1, NULL, NULL, NULL),
(27, 17, 'Hit', NULL, 50, 0.9000, NULL, NULL),
(28, 17, 'Hit', NULL, 50, 0.9000, NULL, 0),
(29, 17, 'Stat', 'Defence', -1, 0.9500, NULL, NULL),
(30, 18, 'Hit', NULL, 100, 0.8000, NULL, NULL),
(31, 19, 'Stat', 'Attack', 3, 0.9500, 1, NULL),
(32, 20, 'Stat', 'Defence', 3, 0.9500, 1, NULL);

-- --------------------------------------------------------

--
-- Table structure for table `gacha_promo_mortys`
--

CREATE TABLE `gacha_promo_mortys` (
  `id` int NOT NULL,
  `gacha_promo_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `morty_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `variant` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Normal',
  `lvl_min` int NOT NULL,
  `lvl_max` int NOT NULL,
  `hp_min` int NOT NULL,
  `hp_max` int NOT NULL,
  `atk_min` int NOT NULL,
  `atk_max` int NOT NULL,
  `def_min` int NOT NULL,
  `def_max` int NOT NULL,
  `spd_min` int NOT NULL,
  `spd_max` int NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `gacha_promo_mortys`
--

INSERT INTO `gacha_promo_mortys` (`id`, `gacha_promo_id`, `morty_id`, `variant`, `lvl_min`, `lvl_max`, `hp_min`, `hp_max`, `atk_min`, `atk_max`, `def_min`, `def_max`, `spd_min`, `spd_max`) VALUES
(1, 'GachaMPPromo20230207_2026', 'MortyBirdingMan', 'Normal', 32, 34, 86, 101, 50, 63, 60, 73, 46, 59),
(2, 'GachaMPPromo20230207_2026', 'MortyChick', 'Normal', 32, 34, 103, 119, 60, 73, 66, 80, 69, 83),
(3, 'GachaMPPromo20230207_2026', 'MortyRobotChicken', 'Normal', 32, 34, 103, 119, 50, 63, 66, 80, 76, 90),
(4, 'GachaMPPromo20230207_2026', 'MortyDrone', 'Normal', 32, 34, 106, 122, 69, 83, 69, 83, 69, 83),
(5, 'GachaMPPromo20230207_2026', 'MortyTurkerSoldier', 'Normal', 32, 34, 98, 114, 50, 63, 49, 62, 50, 63);

-- --------------------------------------------------------

--
-- Table structure for table `gacha_promo_morty_attacks`
--

CREATE TABLE `gacha_promo_morty_attacks` (
  `id` int NOT NULL,
  `gacha_promo_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `morty_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `position` int NOT NULL,
  `attack_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `pp` int NOT NULL,
  `pp_stat` int NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `gacha_promo_morty_attacks`
--

INSERT INTO `gacha_promo_morty_attacks` (`id`, `gacha_promo_id`, `morty_id`, `position`, `attack_id`, `pp`, `pp_stat`) VALUES
(1, 'GachaMPPromo20230207_2026', 'MortyBirdingMan', 0, 'AttackSparkle', 10, 10),
(2, 'GachaMPPromo20230207_2026', 'MortyBirdingMan', 1, 'AttackArtsyFartsy', 5, 5),
(3, 'GachaMPPromo20230207_2026', 'MortyBirdingMan', 2, 'AttackStarGaze', 15, 15),
(4, 'GachaMPPromo20230207_2026', 'MortyBirdingMan', 3, 'AttackUpbeat', 10, 10),
(5, 'GachaMPPromo20230207_2026', 'MortyChick', 0, 'AttackServingUp', 8, 8),
(6, 'GachaMPPromo20230207_2026', 'MortyChick', 1, 'AttackHarden', 15, 15),
(7, 'GachaMPPromo20230207_2026', 'MortyChick', 2, 'AttackWetTongue', 5, 5),
(8, 'GachaMPPromo20230207_2026', 'MortyChick', 3, 'AttackSalivate', 15, 15),
(9, 'GachaMPPromo20230207_2026', 'MortyRobotChicken', 0, 'AttackLaserStare', 8, 8),
(10, 'GachaMPPromo20230207_2026', 'MortyRobotChicken', 1, 'AttackDinnerTime', 5, 5),
(11, 'GachaMPPromo20230207_2026', 'MortyRobotChicken', 2, 'AttackFlutter', 8, 8),
(12, 'GachaMPPromo20230207_2026', 'MortyRobotChicken', 3, 'AttackBlink', 12, 12),
(13, 'GachaMPPromo20230207_2026', 'MortyDrone', 0, 'AttackStaticShock', 5, 5),
(14, 'GachaMPPromo20230207_2026', 'MortyDrone', 1, 'AttackCrush', 8, 8),
(15, 'GachaMPPromo20230207_2026', 'MortyDrone', 2, 'AttackWall', 10, 10),
(16, 'GachaMPPromo20230207_2026', 'MortyDrone', 3, 'AttackGrab', 5, 5),
(17, 'GachaMPPromo20230207_2026', 'MortyTurkerSoldier', 0, 'AttackPerchAndPoop', 10, 10),
(18, 'GachaMPPromo20230207_2026', 'MortyTurkerSoldier', 1, 'AttackGobbleTango', 5, 5),
(19, 'GachaMPPromo20230207_2026', 'MortyTurkerSoldier', 2, 'AttackPray', 10, 10),
(20, 'GachaMPPromo20230207_2026', 'MortyTurkerSoldier', 3, 'AttackDefend', 10, 10);

-- --------------------------------------------------------

--
-- Table structure for table `iap_transactions`
--

CREATE TABLE `iap_transactions` (
  `transaction_id` varchar(64) NOT NULL,
  `player_id` varchar(64) NOT NULL,
  `product_id` varchar(128) NOT NULL,
  `price` int NOT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `mortydex`
--

CREATE TABLE `mortydex` (
  `id` int NOT NULL,
  `player_id` varchar(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `morty_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `caught` tinytext CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `moving_passes`
--

CREATE TABLE `moving_passes` (
  `shard_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `event_id` varchar(128) COLLATE utf8mb4_general_ci NOT NULL,
  `player_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `mode_id` varchar(32) COLLATE utf8mb4_general_ci NOT NULL,
  `currency` varchar(16) COLLATE utf8mb4_general_ci NOT NULL,
  `cost` int NOT NULL,
  `reward_morty_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `variant` varchar(16) COLLATE utf8mb4_general_ci NOT NULL,
  `purchased_at` bigint NOT NULL,
  `enemy_json` longtext COLLATE utf8mb4_general_ci,
  `remaining_hp` int DEFAULT NULL,
  `reward_json` longtext COLLATE utf8mb4_general_ci
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `owned_avatars`
--

CREATE TABLE `owned_avatars` (
  `id` int NOT NULL,
  `player_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `player_avatar_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `owned_items`
--

CREATE TABLE `owned_items` (
  `id` int NOT NULL,
  `player_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `item_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `quantity` int DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `owned_morties`
--

CREATE TABLE `owned_morties` (
  `id` int NOT NULL,
  `player_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `owned_morty_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `morty_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `level` bigint DEFAULT NULL,
  `xp` bigint DEFAULT NULL,
  `hp` bigint DEFAULT NULL,
  `hp_stat` bigint DEFAULT NULL,
  `attack_stat` bigint DEFAULT NULL,
  `defence_stat` bigint DEFAULT NULL,
  `variant` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `speed_stat` bigint DEFAULT NULL,
  `is_locked` tinyint(1) DEFAULT '0',
  `is_trading_locked` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `fight_pit_id` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `evolution_points` bigint DEFAULT NULL,
  `xp_lower` bigint DEFAULT NULL,
  `xp_upper` bigint DEFAULT NULL,
  `attacks_array` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `hp_ev` int UNSIGNED NOT NULL DEFAULT '0',
  `attack_ev` int UNSIGNED NOT NULL DEFAULT '0',
  `defence_ev` int UNSIGNED NOT NULL DEFAULT '0',
  `speed_ev` int UNSIGNED NOT NULL DEFAULT '0'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `player_challenges`
--

CREATE TABLE `player_challenges` (
  `player_id` varchar(64) COLLATE utf8mb4_general_ci NOT NULL,
  `challenge_id` varchar(36) COLLATE utf8mb4_general_ci NOT NULL,
  `progress` int UNSIGNED NOT NULL DEFAULT '0',
  `cooldown_expires` datetime DEFAULT NULL,
  `claimed_at` datetime DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `registered_users`
--

CREATE TABLE `registered_users` (
  `id` int UNSIGNED NOT NULL,
  `discord_id` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `discord_email` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `discord_username` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `discord_avatar` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `discord_linked_at` datetime DEFAULT NULL,
  `recovery_code_hash` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `recovery_code_created_at` timestamp NULL DEFAULT NULL,
  `last_login` timestamp NULL DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `room_ids`
--

CREATE TABLE `room_ids` (
  `id` int NOT NULL,
  `room_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `room_udp_host` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `room_udp_port` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `world_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `zone_id` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `room_ids`
--

INSERT INTO `room_ids` (`id`, `room_id`, `room_udp_host`, `room_udp_port`, `world_id`, `zone_id`) VALUES
(1, '56092cc3-d968-4d2d-8c54-98ed0817hu97', '74.208.31.208', '13001', '1', '[1-1]'),
(4, '2277623b-2c1f-4baf-9b6c-1900e3f09f83', '74.208.31.208', '13001', '2', '[1-1]');

-- --------------------------------------------------------

--
-- Table structure for table `trades`
--

CREATE TABLE `trades` (
  `id` int NOT NULL,
  `trade_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `player_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `morty_trade_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `requested_morty_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `request_variant` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT 'Normal',
  `is_free_trade` tinyint(1) DEFAULT '1',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `trade_offers`
--

CREATE TABLE `trade_offers` (
  `id` int NOT NULL,
  `trade_offer_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `trade_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `player_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `morty_offer_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `users`
--

CREATE TABLE `users` (
  `id` int UNSIGNED NOT NULL,
  `banned` int NOT NULL DEFAULT '0',
  `recovery_code_hash` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `secret` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `room_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `world_id` int NOT NULL DEFAULT '1',
  `session_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `player_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `username` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `player_avatar_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `level` int DEFAULT '1',
  `xp` bigint DEFAULT '0',
  `streak` int DEFAULT '0',
  `coins` bigint DEFAULT '0',
  `coupons` bigint DEFAULT '0',
  `permits` bigint DEFAULT '0',
  `wins` bigint NOT NULL DEFAULT '0',
  `losses` bigint NOT NULL DEFAULT '0',
  `active_deck_id` int DEFAULT NULL,
  `decks_owned` int DEFAULT '1',
  `morty_slots` int NOT NULL DEFAULT '350',
  `tags` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `xp_lower` bigint DEFAULT NULL,
  `xp_upper` bigint DEFAULT NULL,
  `donation_request` text CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci,
  `state` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `zone_id` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `expiry_trade` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `last_event_id` bigint DEFAULT '0',
  `last_seen` timestamp NULL DEFAULT NULL,
  `last_seen_ip` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `created` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `created_with_ip` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `raid_score` int DEFAULT '0'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- --------------------------------------------------------

--
-- Table structure for table `user_sessions`
--

CREATE TABLE `user_sessions` (
  `id` bigint UNSIGNED NOT NULL,
  `user_id` int UNSIGNED NOT NULL,
  `token_hash` char(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `expires_at` timestamp NULL DEFAULT NULL,
  `ip` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL,
  `user_agent` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Indexes for dumped tables
--

--
-- Indexes for table `arena_events`
--
ALTER TABLE `arena_events`
  ADD PRIMARY KEY (`event_id`),
  ADD KEY `idx_arena_events_schedule` (`active`,`starts_at`,`ends_at`);

--
-- Indexes for table `arena_leaderboard`
--
ALTER TABLE `arena_leaderboard`
  ADD PRIMARY KEY (`event_id`,`player_id`),
  ADD KEY `idx_event_score` (`event_id`,`score` DESC),
  ADD KEY `idx_pm_arena_shard_score` (`event_id`,`shard_id`,`score`);

--
-- Indexes for table `challenges`
--
ALTER TABLE `challenges`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `uk_challenge_id` (`challenge_id`);

--
-- Indexes for table `completed_trades`
--
ALTER TABLE `completed_trades`
  ADD PRIMARY KEY (`id`),
  ADD KEY `request_player_id` (`request_player_id`),
  ADD KEY `offer_player_id` (`offer_player_id`);

--
-- Indexes for table `decks`
--
ALTER TABLE `decks`
  ADD PRIMARY KEY (`id`),
  ADD KEY `idx_pm_decks_player` (`player_id`(64),`deck_id`);

--
-- Indexes for table `deck_config`
--
ALTER TABLE `deck_config`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `events`
--
ALTER TABLE `events`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `friend_list`
--
ALTER TABLE `friend_list`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `fyre_events`
--
ALTER TABLE `fyre_events`
  ADD PRIMARY KEY (`event_id`);

--
-- Indexes for table `fyre_offers`
--
ALTER TABLE `fyre_offers`
  ADD PRIMARY KEY (`event_id`,`offer_id`),
  ADD KEY `idx_fyre_offers_event_type_item` (`event_id`,`offer_type`,`item_id`);

--
-- Indexes for table `fyre_purchases`
--
ALTER TABLE `fyre_purchases`
  ADD PRIMARY KEY (`player_id`,`event_id`,`offer_id`);

--
-- Indexes for table `iap_transactions`
--
ALTER TABLE `iap_transactions`
  ADD PRIMARY KEY (`transaction_id`);

--
-- Indexes for table `mortydex`
--
ALTER TABLE `mortydex`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `unique_player_morty` (`player_id`,`morty_id`);

--
-- Indexes for table `moving_passes`
--
ALTER TABLE `moving_passes`
  ADD PRIMARY KEY (`shard_id`),
  ADD UNIQUE KEY `uq_moving_event_player` (`event_id`,`player_id`);

--
-- Indexes for table `owned_avatars`
--
ALTER TABLE `owned_avatars`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `owned_items`
--
ALTER TABLE `owned_items`
  ADD PRIMARY KEY (`id`),
  ADD KEY `idx_pm_owned_items_player` (`player_id`(64),`item_id`(64));

--
-- Indexes for table `owned_morties`
--
ALTER TABLE `owned_morties`
  ADD PRIMARY KEY (`id`),
  ADD KEY `idx_pm_owned_morties_player` (`player_id`(64),`owned_morty_id`(64));

--
-- Indexes for table `player_challenges`
--
ALTER TABLE `player_challenges`
  ADD PRIMARY KEY (`player_id`,`challenge_id`),
  ADD KEY `idx_player_challenges_claimed` (`player_id`,`claimed_at`),
  ADD KEY `idx_pm_player_challenges_player` (`player_id`);

--
-- Indexes for table `registered_users`
--
ALTER TABLE `registered_users`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `discord_id` (`discord_id`);

--
-- Indexes for table `room_ids`
--
ALTER TABLE `room_ids`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `trades`
--
ALTER TABLE `trades`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `trade_offers`
--
ALTER TABLE `trade_offers`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `users`
--
ALTER TABLE `users`
  ADD PRIMARY KEY (`id`),
  ADD KEY `idx_player_id` (`player_id`),
  ADD KEY `idx_username` (`username`),
  ADD KEY `idx_pm_users_session` (`session_id`);

--
-- Indexes for table `user_sessions`
--
ALTER TABLE `user_sessions`
  ADD PRIMARY KEY (`id`);

--
-- AUTO_INCREMENT for dumped tables
--

--
-- AUTO_INCREMENT for table `challenges`
--
ALTER TABLE `challenges`
  MODIFY `id` int NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=11;

--
-- AUTO_INCREMENT for table `completed_trades`
--
ALTER TABLE `completed_trades`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `decks`
--
ALTER TABLE `decks`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `deck_config`
--
ALTER TABLE `deck_config`
  MODIFY `id` int NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=2;

--
-- AUTO_INCREMENT for table `events`
--
ALTER TABLE `events`
  MODIFY `id` int NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=6;

--
-- AUTO_INCREMENT for table `friend_list`
--
ALTER TABLE `friend_list`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `mortydex`
--
ALTER TABLE `mortydex`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `owned_avatars`
--
ALTER TABLE `owned_avatars`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `owned_items`
--
ALTER TABLE `owned_items`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `owned_morties`
--
ALTER TABLE `owned_morties`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `registered_users`
--
ALTER TABLE `registered_users`
  MODIFY `id` int UNSIGNED NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `room_ids`
--
ALTER TABLE `room_ids`
  MODIFY `id` int NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=5;

--
-- AUTO_INCREMENT for table `trades`
--
ALTER TABLE `trades`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `trade_offers`
--
ALTER TABLE `trade_offers`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `users`
--
ALTER TABLE `users`
  MODIFY `id` int UNSIGNED NOT NULL AUTO_INCREMENT;

--
-- AUTO_INCREMENT for table `user_sessions`
--
ALTER TABLE `user_sessions`
  MODIFY `id` bigint UNSIGNED NOT NULL AUTO_INCREMENT;
COMMIT;

/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
