CREATE TABLE IF NOT EXISTS moving_events (
    event_id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    reward_morty_id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    active_start BIGINT NOT NULL,
    grace_start BIGINT NOT NULL,
    event_end BIGINT NOT NULL,
    maintenance BOOLEAN NOT NULL DEFAULT FALSE,
    CHECK (active_start<grace_start AND grace_start<=event_end)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS moving_passes (
    event_id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    shard_id CHAR(36) CHARACTER SET ascii UNIQUE NOT NULL,
    mode_id ENUM('moving-mortys-easy','moving-mortys-hard') NOT NULL,
    currency ENUM('coins','coupons') NOT NULL,
    cost INT UNSIGNED NOT NULL,
    reward_morty_id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    variant ENUM('Normal','Shiny','Pulsing') NOT NULL,
    enemy_json JSON,
    remaining_hp INT UNSIGNED,
    reward_json JSON,
    PRIMARY KEY(event_id,user_id),
    FOREIGN KEY(event_id) REFERENCES moving_events(event_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS moving_matches (
    battle_id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
    event_id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    teleport_at BIGINT NOT NULL,
    start_hash CHAR(64) CHARACTER SET ascii NOT NULL,
    KEY owner(user_id),
    FOREIGN KEY(event_id,user_id) REFERENCES moving_passes(event_id,user_id) ON DELETE CASCADE
) ENGINE=InnoDB;
