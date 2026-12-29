CREATE TABLE IF NOT EXISTS storage_tutorials (
    user_id INT UNSIGNED NOT NULL PRIMARY KEY,
    completed_at DATETIME(6) NOT NULL,
    slots_before INT UNSIGNED NOT NULL,
    slots_after INT UNSIGNED NOT NULL,
    batteries_spent TINYINT UNSIGNED NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    CHECK (slots_after > slots_before)
) ENGINE=InnoDB;
