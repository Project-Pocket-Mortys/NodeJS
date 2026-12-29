CREATE TABLE IF NOT EXISTS asteroid_events (
    event_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    shard_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    visible_at BIGINT NOT NULL,
    starts_at BIGINT NOT NULL,
    closes_at BIGINT NOT NULL,
    cleanup_at BIGINT NOT NULL,
    rewards_at BIGINT NOT NULL,
    ends_at BIGINT NOT NULL,
    total_damage INT UNSIGNED NOT NULL DEFAULT 0,
    CHECK (event_id='RaidBossKillerAsteroid_2025' AND total_damage<=30860800),
    CHECK (visible_at<=starts_at AND starts_at<closes_at AND closes_at<=cleanup_at
        AND cleanup_at<=rewards_at AND rewards_at<ends_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS asteroid_players (
    event_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    permits TINYINT UNSIGNED NOT NULL DEFAULT 50,
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    grants JSON,
    final_rank INT UNSIGNED,
    PRIMARY KEY(event_id,user_id),
    FOREIGN KEY(event_id) REFERENCES asteroid_events(event_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    CHECK (permits<=50)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS asteroid_matches (
    battle_id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
    event_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    currency ENUM('permits','coupons') NOT NULL,
    start_hash CHAR(64) CHARACTER SET ascii NOT NULL,
    KEY owner(user_id),
    FOREIGN KEY(event_id,user_id) REFERENCES asteroid_players(event_id,user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS asteroid_hits (
    battle_id CHAR(36) CHARACTER SET ascii NOT NULL,
    turn_number INT UNSIGNED NOT NULL,
    credited INT UNSIGNED NOT NULL,
    recorded_at DATETIME(6) NOT NULL,
    PRIMARY KEY(battle_id,turn_number),
    FOREIGN KEY(battle_id) REFERENCES asteroid_matches(battle_id) ON DELETE CASCADE
) ENGINE=InnoDB;
