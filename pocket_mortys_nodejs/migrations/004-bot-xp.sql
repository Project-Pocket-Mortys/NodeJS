CREATE TABLE IF NOT EXISTS bot_xp_awards (
    battle_id VARCHAR(64) PRIMARY KEY,
    owned_row_id INT NOT NULL,
    xp_earned INT NOT NULL,
    trainer_xp INT NOT NULL,
    awarded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;
