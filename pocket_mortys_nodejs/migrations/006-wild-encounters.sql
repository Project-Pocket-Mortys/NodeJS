CREATE TABLE IF NOT EXISTS wild_encounters (
    battle_id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
    player_id VARCHAR(64) NOT NULL,
    room_id VARCHAR(64) NOT NULL,
    spawn_id VARCHAR(192) NOT NULL,
    opponent_json JSON NOT NULL,
    growth_json JSON NOT NULL,
    current_json JSON NOT NULL,
    next_roll TINYINT UNSIGNED NOT NULL CHECK (next_roll < 255),
    turn_number INT UNSIGNED NOT NULL DEFAULT 0,
    outcome VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    captured_row_id INT UNIQUE,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;
