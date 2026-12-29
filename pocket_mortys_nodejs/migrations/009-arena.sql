CREATE TABLE IF NOT EXISTS pit_events (
    event_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    visible_at BIGINT NOT NULL,
    starts_at BIGINT NOT NULL,
    closes_at BIGINT NOT NULL,
    kickout_at BIGINT NOT NULL,
    rewards_at BIGINT NOT NULL,
    ends_at BIGINT NOT NULL,
    maintenance BOOLEAN NOT NULL DEFAULT FALSE,
    settled_rewards JSON,
    CHECK (visible_at<=starts_at AND starts_at<closes_at AND closes_at<=kickout_at
        AND kickout_at<=rewards_at AND rewards_at<ends_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS pit_players (
    event_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    energy TINYINT UNSIGNED NOT NULL DEFAULT 5,
    due BIGINT,
    score INT UNSIGNED NOT NULL DEFAULT 0,
    achieved_at BIGINT,
    last_battle_at BIGINT,
    streak INT UNSIGNED NOT NULL DEFAULT 0,
    team JSON,
    final_rank INT UNSIGNED,
    grants JSON,
    PRIMARY KEY (event_id,user_id),
    FOREIGN KEY (event_id) REFERENCES pit_events(event_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CHECK ((energy=5 AND due IS NULL) OR (energy<5 AND due IS NOT NULL))
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS pit_matches (
    battle_id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
    event_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    tutorial BOOLEAN NOT NULL,
    payment ENUM('TUTORIAL','ENERGY','COUPONS') NOT NULL,
    start_hash CHAR(64) CHARACTER SET ascii NOT NULL,
    score_after INT UNSIGNED,
    FOREIGN KEY (event_id,user_id) REFERENCES pit_players(event_id,user_id) ON DELETE CASCADE,
    KEY tutorial_history(user_id,tutorial)
) ENGINE=InnoDB;
