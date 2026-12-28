CREATE TABLE IF NOT EXISTS trainer_growth (
    user_id INT UNSIGNED PRIMARY KEY,
    player_id VARCHAR(64) NOT NULL,
    CONSTRAINT trainer_account FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
