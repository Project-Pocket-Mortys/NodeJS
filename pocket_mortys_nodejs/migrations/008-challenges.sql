CREATE TABLE IF NOT EXISTS challenge_assignments (
    challenge_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    is_daily TINYINT NOT NULL,
    ends_at BIGINT UNSIGNED NOT NULL,
    template_id VARCHAR(64) CHARACTER SET ascii NOT NULL,
    tag VARCHAR(64) CHARACTER SET ascii NOT NULL,
    target INT UNSIGNED NOT NULL,
    progress INT UNSIGNED NOT NULL DEFAULT 0,
    reward_type ENUM('COIN','COUPON','ITEM') NOT NULL,
    reward_id VARCHAR(128) CHARACTER SET ascii,
    reward_amount INT UNSIGNED NOT NULL,
    claimed_at BIGINT UNSIGNED,
    UNIQUE KEY board_tag (user_id,is_daily,ends_at,tag),
    KEY current_board (user_id,ends_at),
    CONSTRAINT challenge_owner FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CHECK (is_daily IN (0,1) AND target > 0 AND progress <= target AND reward_amount > 0)
) ENGINE=InnoDB;
